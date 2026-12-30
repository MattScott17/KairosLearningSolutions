'use strict';

// Regression tests for the time-clock, sign-in and account fixes made before
// the classes feature. Each test names the commit (or commits) whose fix it
// locks in, so a future change that brings a bug back fails here first.
// See docs/regression-catalog.md for the full list.
//
// EMULATOR ONLY (npm run test:integration). Nothing here talks to the real
// Firebase project.

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const { EMULATOR, db, clearDatabase } = require('./helpers');

if (!EMULATOR) {
  test('core regression tests (skipped: Firestore emulator not running)', { skip: 'run via npm run test:integration' }, () => {});
} else {
  process.env.GCLOUD_PROJECT = 'demo-kairos';
  process.env.QUICKBOOKS_TOKEN_ENCRYPTION_KEY = 'test-secret-key';
  const fns = require('../../index.js');
  const { DateTime } = require('luxon');

  const OWNER_PIN = '4321';
  const EMPLOYEE_PIN = '1234';
  const TZ = 'America/New_York';

  let ipCounter = 0;
  const nextIp = () => { ipCounter += 1; return `10.9.${Math.floor(ipCounter / 250)}.${ipCounter % 250}`; };

  const call = (name, data, { ip = nextIp() } = {}) => fns[name].run({ data, rawRequest: { ip, headers: {} } });

  const expectCode = async (promise, code) => {
    await assert.rejects(promise, (error) => {
      assert.equal(error.code, code, `expected ${code}, got ${error.code}: ${error.message}`);
      return true;
    });
  };

  const seed = async ({ timezone = TZ, settings = {} } = {}) => {
    await clearDatabase();
    await db.collection('pins').doc(OWNER_PIN).set({ userId: 'owner1' });
    // A legacy owner under a random id, like the original accounts.
    await db.collection('users').doc('owner1').set({ role: 'owner', isActive: true, name: 'Jackie Owner' });
    await db.collection('pins').doc(EMPLOYEE_PIN).set({ userId: 'sam_tutor' });
    await db.collection('users').doc('sam_tutor').set({ role: 'employee', isActive: true, name: 'Sam Tutor' });
    await db.collection('settings').doc('appSettings').set({ timezone, ...settings });
  };

  const login = async (pin = EMPLOYEE_PIN, deviceId = crypto.randomUUID()) => {
    const user = await call('loginWithPin', { pin, deviceId });
    return { user, deviceId };
  };

  const clockIn = (session, overrides = {}) => call('clockIn', {
    employeeId: session.user.id,
    employeeName: session.user.name,
    type: 'teaching',
    deviceId: session.deviceId,
    ...overrides
  });

  const openEntries = async (employeeId = 'sam_tutor') => {
    const snap = await db.collection('timeEntries').where('employeeId', '==', employeeId).get();
    return snap.docs.map((d) => ({ id: d.id, ...d.data() })).filter((e) => !e.clockOut);
  };

  // Seeds an open entry that started at clockInIso, with the session pointing at it.
  const seedOpenEntry = async (clockInIso, { type = 'teaching', employeeId = 'sam_tutor' } = {}) => {
    const ref = await db.collection('timeEntries').add({
      employeeId, employeeName: 'Sam Tutor', type, clockIn: clockInIso, clockOut: null,
      totalHours: 0, isAutoClockOut: false, edits: [], createdAt: clockInIso
    });
    await db.collection('sessions').doc(employeeId).set({ activeEntryId: ref.id, activeEntryStartedAt: clockInIso }, { merge: true });
    return ref;
  };

  const runAutoClockOut = () => fns.autoClockOutTimeEntries.run({});

  // --- sign-in and sessions ---------------------------------------------------

  test('b23b59c: the session doc stores only a hash of the device id, never the id itself', async () => {
    await seed();
    const { deviceId } = await login();
    const session = (await db.collection('sessions').doc('sam_tutor').get()).data();
    assert.equal(session.status, 'active');
    assert.equal(session.activeDeviceId, undefined);
    assert.equal(session.activeDeviceIdHash, crypto.createHash('sha256').update(deviceId).digest('hex'));
    assert.ok(!JSON.stringify(session).includes(deviceId));
  });

  test('b23b59c: a wrong PIN is refused, and repeated wrong guesses lock that PIN out for that network only', async () => {
    await seed();
    const ip = '10.200.0.1';
    await expectCode(call('loginWithPin', { pin: '9999', deviceId: 'd' }, { ip }), 'permission-denied');
    for (let i = 1; i < 8; i += 1) {
      await call('loginWithPin', { pin: '9999', deviceId: 'd' }, { ip }).catch(() => {});
    }
    await expectCode(call('loginWithPin', { pin: '9999', deviceId: 'd' }, { ip }), 'resource-exhausted');
    // The real employee on another network is unaffected.
    const { user } = await login();
    assert.equal(user.id, 'sam_tutor');
  });

  test('b23b59c: a deactivated account cannot sign in', async () => {
    await seed();
    await db.collection('users').doc('sam_tutor').update({ isActive: false });
    await expectCode(call('loginWithPin', { pin: EMPLOYEE_PIN, deviceId: 'd' }), 'permission-denied');
  });

  test('TT-15: signing in on a second device takes over; the first device can no longer clock in', async () => {
    await seed();
    const first = await login();
    const second = await login(EMPLOYEE_PIN);
    await expectCode(clockIn(first), 'permission-denied');
    const entry = await clockIn(second);
    assert.equal(entry.employeeId, 'sam_tutor');
  });

  test('b23b59c: nobody can clock in as another employee with a made-up device id', async () => {
    await seed();
    await login();
    await expectCode(call('clockIn', { employeeId: 'sam_tutor', employeeName: 'Sam Tutor', type: 'teaching', deviceId: 'guessed' }), 'permission-denied');
    assert.equal((await openEntries()).length, 0);
  });

  // --- clock in / clock out ---------------------------------------------------

  test('TT-07: clocking in twice is refused and leaves one open entry', async () => {
    await seed();
    const session = await login();
    await clockIn(session);
    await expectCode(clockIn(session, { type: 'admin' }), 'failed-precondition');
    assert.equal((await openEntries()).length, 1);
  });

  test('TT-09 / 88ea25e: a double-tap on clock in creates exactly one open entry', async () => {
    await seed();
    const session = await login();
    const results = await Promise.allSettled([clockIn(session), clockIn(session), clockIn(session)]);
    assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1);
    assert.equal((await openEntries()).length, 1);
  });

  test('TT-08 / TT-25 / c5c2031: clocking out twice closes the entry once and clears the session', async () => {
    await seed();
    const session = await login();
    const entry = await clockIn(session);
    const [first, second] = await Promise.all([
      call('clockOut', { entryId: entry.id, deviceId: session.deviceId }),
      call('clockOut', { entryId: entry.id, deviceId: session.deviceId })
    ]);
    assert.equal(first.clockOut, second.clockOut);
    const stored = (await db.collection('timeEntries').doc(entry.id).get()).data();
    assert.equal(stored.clockOutReason, 'manual_clock_out');
    assert.equal(stored.clockOut, first.clockOut);
    const sessionDoc = (await db.collection('sessions').doc('sam_tutor').get()).data();
    assert.equal(sessionDoc.activeEntryId, null);
    // And a new clock-in works right after.
    await clockIn(session);
  });

  test('clock-out notes are saved, and blank notes do not wipe existing ones (TT-03/TT-04)', async () => {
    await seed();
    const session = await login();
    const a = await clockIn(session, { notes: 'started reading' });
    await call('clockOut', { entryId: a.id, deviceId: session.deviceId, sessionNotes: '   ' });
    assert.equal((await db.collection('timeEntries').doc(a.id).get()).data().notes, 'started reading');
    const b = await clockIn(session);
    await call('clockOut', { entryId: b.id, deviceId: session.deviceId, sessionNotes: ' finished chapter 3 ' });
    assert.equal((await db.collection('timeEntries').doc(b.id).get()).data().notes, 'finished chapter 3');
  });

  test('an unknown entry type is refused', async () => {
    await seed();
    const session = await login();
    await expectCode(clockIn(session, { type: 'overtime' }), 'invalid-argument');
  });

  test('f16d900: the pay period comes from the business settings, not from the client', async () => {
    const today = DateTime.now().setZone(TZ).toFormat('yyyy-MM-dd');
    await seed({ settings: { payPeriodStartDate: today, payPeriodLengthDays: 14 } });
    const session = await login();
    const entry = await clockIn(session, { payPeriodId: '1999-01-01' });
    assert.equal(entry.payPeriodId, today);
    assert.equal((await db.collection('timeEntries').doc(entry.id).get()).data().payPeriodId, today);
  });

  // --- auto clock-out ---------------------------------------------------------

  test('TT-18 / babe3ec: a morning shift is auto-closed at exactly 12 hours', async () => {
    await seed();
    await login();
    // 8:00 AM New York -> 12-hour cutoff (8:00 PM) comes before 11:59 PM.
    const ref = await seedOpenEntry('2026-03-02T13:00:00.000Z');
    await runAutoClockOut();
    const entry = (await ref.get()).data();
    assert.equal(entry.isAutoClockOut, true);
    assert.equal(entry.autoClockOutReason, 'twelve_hour_limit');
    assert.equal(entry.clockOut, '2026-03-03T01:00:00.000Z');
    assert.equal(entry.totalHours, 12);
    assert.equal((await db.collection('sessions').doc('sam_tutor').get()).data().activeEntryId, null);
  });

  test('TT-19 / d873337: an evening shift is auto-closed at 11:59 PM business time', async () => {
    await seed();
    await login();
    // 8:00 PM New York (EST) -> cutoff 11:59 PM local = 04:59 UTC next day.
    const ref = await seedOpenEntry('2026-03-02T01:00:00.000Z');
    await runAutoClockOut();
    const entry = (await ref.get()).data();
    assert.equal(entry.autoClockOutReason, 'end_of_day');
    assert.equal(entry.clockOut, '2026-03-02T04:59:00.000Z');
    assert.equal(entry.totalHours, 3.98);
  });

  test('613d892 / d873337: the 11:59 PM cutoff follows the business timezone setting', async () => {
    await seed({ timezone: 'America/Los_Angeles' });
    await login();
    // 8:00 PM Los Angeles (PST) -> cutoff 11:59 PM PST = 07:59 UTC.
    const ref = await seedOpenEntry('2026-03-02T04:00:00.000Z');
    await runAutoClockOut();
    const entry = (await ref.get()).data();
    assert.equal(entry.autoClockOutReason, 'end_of_day');
    assert.equal(entry.clockOut, '2026-03-02T07:59:00.000Z');
  });

  test('a clock-in in the last minute of the day never gets a clock-out before its clock-in', async () => {
    await seed();
    await login();
    // 11:59:30 PM New York.
    const clockInIso = '2026-03-03T04:59:30.000Z';
    const ref = await seedOpenEntry(clockInIso);
    await runAutoClockOut();
    const entry = (await ref.get()).data();
    assert.ok(entry.clockOut > clockInIso, `clockOut ${entry.clockOut} must be after clockIn`);
    assert.equal(entry.autoClockOutReason, 'twelve_hour_limit');
    assert.ok(entry.totalHours > 0);
  });

  test('tutoring auto clock-out pays the exact time and bills whole quarter hours', async () => {
    await seed();
    await login();
    const ref = await seedOpenEntry('2026-03-02T01:00:00.000Z', { type: 'tutoring' });
    await runAutoClockOut();
    const { totalHours, billedHours } = (await ref.get()).data();
    assert.deepEqual([totalHours, billedHours], [3.98, 3.75]);
  });

  test('TT-22: auto clock-out leaves an already-closed entry alone and runs safely twice', async () => {
    await seed();
    await login();
    const ref = await seedOpenEntry('2026-03-02T13:00:00.000Z');
    await runAutoClockOut();
    const once = (await ref.get()).data();
    await runAutoClockOut();
    assert.deepEqual((await ref.get()).data(), once);
  });

  test('TT-20: after an auto clock-out the employee can clock straight back in', async () => {
    await seed();
    const session = await login();
    await seedOpenEntry('2026-03-02T13:00:00.000Z');
    await runAutoClockOut();
    const entry = await clockIn(session);
    assert.ok(entry.id);
    assert.equal((await openEntries()).length, 1);
  });

  test('TT-21: checkAndAutoClockOut closes an overdue entry at its deadline, and is a no-op for a fresh one', async () => {
    await seed();
    const session = await login();
    const fresh = await clockIn(session);
    assert.equal(await call('checkAndAutoClockOut', { entryId: fresh.id, deviceId: session.deviceId }), null);
    await call('clockOut', { entryId: fresh.id, deviceId: session.deviceId });

    const ref = await seedOpenEntry('2026-03-02T13:00:00.000Z');
    const closed = await call('checkAndAutoClockOut', { entryId: ref.id, deviceId: session.deviceId });
    assert.equal(closed.clockOut, '2026-03-03T01:00:00.000Z');
    assert.equal(closed.closedBy, 'system');
  });

  // --- accounts ---------------------------------------------------------------

  test('8660127: an account cannot be created with an existing name, even an old account under a random id', async () => {
    await seed();
    await expectCode(call('createAccount', { name: '  jackie OWNER ', pin: '8080', deviceId: 'd' }), 'already-exists');
    assert.equal((await db.collection('pins').doc('8080').get()).exists, false);
  });

  test('a deactivated account cannot be re-claimed by signing up again with its name', async () => {
    await seed();
    await db.collection('users').doc('sam_tutor').update({ isActive: false });
    await expectCode(call('createAccount', { name: 'Sam Tutor', pin: '8081', deviceId: 'd' }), 'already-exists');
    assert.equal((await db.collection('users').doc('sam_tutor').get()).data().isActive, false);
  });

  test('a taken PIN gets the same vague answer and creates nothing', async () => {
    await seed();
    await assert.rejects(call('createAccount', { name: 'New Person', pin: EMPLOYEE_PIN, deviceId: 'd' }), (error) => {
      assert.equal(error.code, 'already-exists');
      assert.ok(!/sam/i.test(error.message), 'must not reveal who owns the PIN');
      return true;
    });
    assert.equal((await db.collection('users').doc('new_person').get()).exists, false);
  });

  test('102c06b / b459519: account creation allows 5 per network, and the 6th is refused', async () => {
    await seed();
    const ip = '10.201.0.1';
    for (let i = 0; i < 5; i += 1) {
      await call('createAccount', { name: `Walk In ${i}`, pin: `70${i}0`, deviceId: `d${i}` }, { ip });
    }
    await expectCode(call('createAccount', { name: 'Walk In 5', pin: '7050', deviceId: 'd5' }, { ip }), 'resource-exhausted');
    assert.equal((await db.collection('users').doc('walk_in_5').get()).exists, false);
  });

  test('a new account keeps its email off the public users doc', async () => {
    await seed();
    await call('createAccount', { name: 'Tess Tutor', pin: '6060', deviceId: 'd', email: 'tess@example.com' });
    const user = (await db.collection('users').doc('tess_tutor').get()).data();
    assert.equal(user.role, 'employee');
    assert.ok(!JSON.stringify(user).includes('tess@example.com'));
    assert.equal((await db.collection('userPrivate').doc('tess_tutor').get()).data().email, 'tess@example.com');
  });

  // --- admin time entry tools -------------------------------------------------

  test('a manual entry that overlaps an existing one is refused (no double pay)', async () => {
    await seed();
    const owner = { adminPin: OWNER_PIN };
    const base = { employeeId: 'sam_tutor', employeeName: 'Sam Tutor', type: 'teaching', ...owner };
    await call('createManualEntry', { ...base, clockIn: '2026-03-02T14:00:00.000Z', clockOut: '2026-03-02T16:00:00.000Z' });
    await expectCode(call('createManualEntry', { ...base, clockIn: '2026-03-02T15:00:00.000Z', clockOut: '2026-03-02T17:00:00.000Z' }), 'already-exists');
  });

  test('manual entries need the owner PIN', async () => {
    await seed();
    await expectCode(call('createManualEntry', {
      employeeId: 'sam_tutor', employeeName: 'Sam Tutor', type: 'teaching', adminPin: EMPLOYEE_PIN,
      clockIn: '2026-03-02T14:00:00.000Z', clockOut: '2026-03-02T16:00:00.000Z'
    }), 'permission-denied');
  });

  test('deleting a time entry needs a reason and keeps an archived copy', async () => {
    await seed();
    const created = await call('createManualEntry', {
      employeeId: 'sam_tutor', employeeName: 'Sam Tutor', type: 'teaching', adminPin: OWNER_PIN,
      clockIn: '2026-03-02T14:00:00.000Z', clockOut: '2026-03-02T16:00:00.000Z'
    });
    await expectCode(call('deleteTimeEntry', { entryId: created.id, reason: ' ', adminPin: OWNER_PIN }), 'invalid-argument');
    await call('deleteTimeEntry', { entryId: created.id, reason: 'Duplicate', adminPin: OWNER_PIN });
    assert.equal((await db.collection('timeEntries').doc(created.id).get()).exists, false);
    const archived = (await db.collection('deletedTimeEntries').doc(created.id).get()).data();
    assert.equal(archived.reason, 'Duplicate');
    assert.equal(archived.entry.employeeId, 'sam_tutor');
  });
}
