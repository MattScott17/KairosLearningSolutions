'use strict';

// Students moved from public Firestore reads/writes to callables (see the
// students section at the end of functions/index.js). These tests pin down
// who can do what, that only safe fields come back, and that the old
// client-side rules (slug scheme, no duplicate active names, never
// overwriting an archived record) still hold now that they run server-side.

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const { EMULATOR, db, clearDatabase } = require('./helpers');

if (!EMULATOR) {
  test('students callable tests (skipped: Firestore emulator not running)', { skip: 'run via npm run test:integration' }, () => {});
} else {
  process.env.GCLOUD_PROJECT = 'demo-kairos';
  process.env.QUICKBOOKS_TOKEN_ENCRYPTION_KEY = 'test-secret-key';
  const fns = require('../../index.js');

  const OWNER_PIN = '4321';
  const EMPLOYEE_PIN = '1234';
  let ipCounter = 0;
  const call = (name, data) => {
    ipCounter += 1;
    return fns[name].run({ data, rawRequest: { ip: `10.77.${Math.floor(ipCounter / 250)}.${ipCounter % 250}`, headers: {} } });
  };
  const expectCode = async (promise, code) => {
    await assert.rejects(promise, (error) => {
      assert.equal(error.code, code, `expected ${code}, got ${error.code}: ${error.message}`);
      return true;
    });
  };

  // A non-owner is refused either way: with no owner session the server
  // falls back to asking for the admin PIN.
  const expectRefused = async (promise) => {
    await assert.rejects(promise, (error) => {
      assert.ok(['permission-denied', 'invalid-argument'].includes(error.code), `expected a refusal, got ${error.code}: ${error.message}`);
      return true;
    });
  };

  const seed = async () => {
    await clearDatabase();
    await db.collection('pins').doc(OWNER_PIN).set({ userId: 'owner1' });
    await db.collection('users').doc('owner1').set({ role: 'owner', isActive: true, name: 'Jackie Owner' });
    await db.collection('pins').doc(EMPLOYEE_PIN).set({ userId: 'sam_tutor' });
    await db.collection('users').doc('sam_tutor').set({ role: 'employee', isActive: true, name: 'Sam Tutor' });
    await db.collection('settings').doc('appSettings').set({ timezone: 'America/New_York' });
    await db.collection('students').doc('ava-lee').set({
      name: 'Ava Lee', firstName: 'Ava', lastName: 'Lee', isActive: true, hasSignedWaiver: true,
      dob: '2016-04-01', addedBy: 'owner1', createdAt: '2026-01-01T00:00:00.000Z'
    });
    await db.collection('students').doc('ben-cruz').set({ name: 'Ben Cruz', firstName: 'Ben', lastName: 'Cruz', isActive: false });
  };

  // A signed-in employee, the way the kiosk calls (session, no PIN).
  const employeeSession = async () => {
    const deviceId = crypto.randomUUID();
    await call('loginWithPin', { pin: EMPLOYEE_PIN, deviceId });
    return { ownerUserId: 'sam_tutor', deviceId };
  };
  const ownerSession = async () => {
    const deviceId = crypto.randomUUID();
    await call('loginWithPin', { pin: OWNER_PIN, deviceId });
    return { ownerUserId: 'owner1', deviceId };
  };

  test('staff see active students with only the fields the app shows', async () => {
    await seed();
    const { students } = await call('listStudents', await employeeSession());
    assert.deepEqual(students.map((s) => s.id), ['ava-lee']);
    assert.deepEqual(Object.keys(students[0]).sort(), ['createdAt', 'firstName', 'hasSignedWaiver', 'id', 'isActive', 'lastName', 'name']);
    assert.equal(students[0].hasSignedWaiver, true);
  });

  test('anonymous or forged callers get nothing', async () => {
    await seed();
    await expectCode(call('listStudents', {}), 'invalid-argument');
    await expectCode(call('listStudents', { ownerUserId: 'sam_tutor', deviceId: 'guessed' }), 'invalid-argument');
    await expectCode(call('listStudents', { pin: '0000' }), 'permission-denied');
    await expectCode(call('addStudent', { firstName: 'Zed', lastName: 'Zee' }), 'invalid-argument');
  });

  test('archived students and the admin actions are owner only', async () => {
    await seed();
    const employee = await employeeSession();
    await expectRefused(call('listStudents', { includeArchived: true, ...employee }));
    await expectRefused(call('renameStudent', { studentId: 'ava-lee', firstName: 'X', lastName: 'Y', ...employee }));
    await expectRefused(call('archiveStudent', { studentId: 'ava-lee', ...employee }));
    await expectRefused(call('reactivateStudent', { studentId: 'ben-cruz', ...employee }));
    assert.equal((await db.doc('students/ava-lee').get()).data().name, 'Ava Lee');

    const owner = await ownerSession();
    const { students } = await call('listStudents', { includeArchived: true, ...owner });
    assert.deepEqual(students.map((s) => s.id), ['ava-lee', 'ben-cruz']);
    // The admin PIN path still works too.
    const viaPin = await call('listStudents', { includeArchived: true, adminPin: OWNER_PIN });
    assert.equal(viaPin.students.length, 2);
  });

  test('owner can rename, archive and reactivate; rename keeps the id and the other fields', async () => {
    await seed();
    const owner = await ownerSession();
    const renamed = await call('renameStudent', { studentId: 'ava-lee', firstName: ' Ava ', lastName: ' Lee-Park ', ...owner });
    assert.equal(renamed.name, 'Ava Lee-Park');
    const stored = (await db.doc('students/ava-lee').get()).data();
    assert.equal(stored.dob, '2016-04-01');
    assert.equal(stored.hasSignedWaiver, true);
    await call('archiveStudent', { studentId: 'ava-lee', ...owner });
    assert.equal((await db.doc('students/ava-lee').get()).data().isActive, false);
    await call('reactivateStudent', { studentId: 'ava-lee', ...owner });
    assert.equal((await db.doc('students/ava-lee').get()).data().isActive, true);
    await expectCode(call('archiveStudent', { studentId: 'nobody', ...owner }), 'not-found');
    await expectCode(call('archiveStudent', { studentId: '../users/owner1', ...owner }), 'invalid-argument');
  });

  test('staff can add a student; addedBy comes from the session, not the client', async () => {
    await seed();
    const employee = await employeeSession();
    const created = await call('addStudent', { firstName: '  Cara ', lastName: 'Diaz', addedBy: 'someone-else', ...employee });
    assert.equal(created.id, 'cara-diaz');
    assert.equal(created.name, 'Cara Diaz');
    const stored = (await db.doc('students/cara-diaz').get()).data();
    assert.equal(stored.addedBy, 'sam_tutor');
    assert.equal(stored.isActive, true);
  });

  test('a duplicate active name is refused, case and spacing ignored', async () => {
    await seed();
    await expectCode(call('addStudent', { firstName: 'ava', lastName: '  LEE', ...(await employeeSession()) }), 'already-exists');
  });

  test('two active students can never end up with one name: after a rename, by a rename, or by reactivating', async () => {
    await seed();
    const owner = await ownerSession();
    // Ava becomes Cara, so no student is filed under "cara-diaz".
    await call('renameStudent', { studentId: 'ava-lee', firstName: 'Cara', lastName: 'Diaz', ...owner });
    await expectCode(call('addStudent', { firstName: 'Cara', lastName: 'Diaz', ...owner }), 'already-exists');
    await call('addStudent', { firstName: 'Dee', lastName: 'Ng', ...owner });
    await expectCode(call('renameStudent', { studentId: 'dee-ng', firstName: 'cara', lastName: 'DIAZ', ...owner }), 'already-exists');
    await call('renameStudent', { studentId: 'dee-ng', firstName: 'DEE', lastName: 'Ng', ...owner });
    // Archived Ben, and a new Ben since.
    await call('addStudent', { firstName: 'Ben', lastName: 'Cruz', ...owner });
    await expectCode(call('reactivateStudent', { studentId: 'ben-cruz', ...owner }), 'already-exists');
    await call('renameStudent', { studentId: 'ben-cruz', firstName: 'Ben', lastName: 'Cruz Senior', ...owner });
    await call('reactivateStudent', { studentId: 'ben-cruz', ...owner });
  });

  test('an archived student with the same name is never overwritten; the new one gets a suffix', async () => {
    await seed();
    const created = await call('addStudent', { firstName: 'Ben', lastName: 'Cruz', ...(await employeeSession()) });
    assert.equal(created.id, 'ben-cruz-2');
    assert.equal((await db.doc('students/ben-cruz').get()).data().isActive, false);
  });

  test('names are bounded and cleaned before they can reach an invoice', async () => {
    await seed();
    const employee = await employeeSession();
    await expectCode(call('addStudent', { firstName: 'A'.repeat(61), lastName: 'Lee', ...employee }), 'invalid-argument');
    await expectCode(call('addStudent', { firstName: 'Ava\nPay now', lastName: 'Lee', ...employee }), 'invalid-argument');
    await expectCode(call('addStudent', { firstName: 'Ava', lastName: 'Lee/x', ...employee }), 'invalid-argument');
    await expectCode(call('addStudent', { firstName: ['Ava'], lastName: 'Lee', ...employee }), 'invalid-argument');
    await expectCode(call('addStudent', { firstName: ' ', lastName: 'Lee', ...employee }), 'invalid-argument');
    const owner = await ownerSession();
    await expectCode(call('renameStudent', { studentId: 'ava-lee', firstName: 'B'.repeat(200000), lastName: 'Lee', ...owner }), 'invalid-argument');
  });

  test('two people adding the same new student at once create one record', async () => {
    await seed();
    const a = await employeeSession();
    const owner = await ownerSession();
    const results = await Promise.allSettled([
      call('addStudent', { firstName: 'Dee', lastName: 'Ng', ...a }),
      call('addStudent', { firstName: 'Dee', lastName: 'Ng', ...owner })
    ]);
    assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1);
    const snap = await db.collection('students').where('name', '==', 'Dee Ng').get();
    assert.equal(snap.size, 1);
  });
}
