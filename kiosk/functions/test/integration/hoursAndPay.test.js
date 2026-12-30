'use strict';

// Checks the hours, pay periods and pay rates the server saves, against the
// hand-worked answers in kiosk/test/hours-answer-sheet.json (the same sheet the
// screen-side tests use).
//
// A `todo` test is a known bug: it fails today and is listed in
// docs/regression-catalog.md. When it is fixed, remove the `todo`.
//
// EMULATOR ONLY (npm run test:integration).

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const { EMULATOR, db, clearDatabase } = require('./helpers');
const sheet = require('../../../test/hours-answer-sheet.json');

if (!EMULATOR) {
  test('hours and pay tests (skipped: Firestore emulator not running)', { skip: 'run via npm run test:integration' }, () => {});
} else {
  process.env.GCLOUD_PROJECT = 'demo-kairos';
  process.env.QUICKBOOKS_TOKEN_ENCRYPTION_KEY = 'test-secret-key';
  const fns = require('../../index.js');

  const SALINAS = 'America/Los_Angeles';
  const OWNER = { adminPin: '4321' };
  const SAM = { employeeId: 'sam_tutor', employeeName: 'Sam Tutor' };

  let ipCounter = 0;
  const call = (name, data) => {
    ipCounter += 1;
    return fns[name].run({ data, rawRequest: { ip: `10.8.${Math.floor(ipCounter / 250)}.${ipCounter % 250}`, headers: {} } });
  };
  const expectCode = (promise, code) => assert.rejects(promise, (error) => {
    assert.equal(error.code, code, error.message);
    return true;
  });

  const seed = async (settings = { timezone: SALINAS }) => {
    await clearDatabase();
    await db.collection('pins').doc('4321').set({ userId: 'owner1' });
    await db.collection('users').doc('owner1').set({ role: 'owner', isActive: true, name: 'Test Owner' });
    await db.collection('pins').doc('1234').set({ userId: 'sam_tutor' });
    await db.collection('users').doc('sam_tutor').set({ role: 'employee', isActive: true, name: 'Sam Tutor' });
    await db.collection('settings').doc('appSettings').set({ payPeriodStartDate: '2025-01-26', payPeriodLengthDays: 14, ...settings });
  };
  const login = async () => {
    const deviceId = crypto.randomUUID();
    await call('loginWithPin', { pin: '1234', deviceId });
    return deviceId;
  };
  const clearEntries = async () => {
    const snap = await db.collection('timeEntries').get();
    await Promise.all(snap.docs.map((d) => d.ref.delete()));
  };
  const read = async (id) => (await db.collection('timeEntries').doc(id).get()).data();
  const manual = (shift) => call('createManualEntry', { ...SAM, ...OWNER, type: shift.type, clockIn: shift.in, clockOut: shift.out });
  const edit = (entryId, updates) => call('editTimeEntry', { entryId, updates, comment: 'test', ...OWNER });
  const openEntry = async (clockIn, type = 'teaching') => {
    const ref = await db.collection('timeEntries').add({
      ...SAM, type, clockIn, clockOut: null, totalHours: 0, isAutoClockOut: false, edits: [], createdAt: clockIn
    });
    await db.collection('sessions').doc('sam_tutor').set({ activeEntryId: ref.id }, { merge: true });
    return ref;
  };
  const minutesAgo = (minutes) => new Date(Date.now() - minutes * 60000).toISOString();

  // --- hours --------------------------------------------------------------------

  test('hours: a manual entry saves the right hours for every shift on the answer sheet', async () => {
    await seed();
    for (const shift of sheet.shifts) {
      await clearEntries();
      if (shift.hours === 0) {
        await expectCode(manual(shift), 'invalid-argument');
      } else {
        const created = await manual(shift);
        assert.equal((await read(created.id)).totalHours, shift.hours, shift.why);
      }
    }
  });

  test('hours: editing the times recalculates the right hours and records the old ones', async () => {
    await seed();
    for (const shift of sheet.shifts.filter((s) => s.hours > 0)) {
      await clearEntries();
      const ref = await db.collection('timeEntries').add({
        ...SAM, type: shift.type, clockIn: '2026-01-05T17:00:00.000Z', clockOut: '2026-01-05T19:00:00.000Z', totalHours: 2, edits: []
      });
      await edit(ref.id, { clockIn: shift.in, clockOut: shift.out });
      const saved = await read(ref.id);
      assert.equal(saved.totalHours, shift.hours, shift.why);
      assert.equal(saved.edits[0].previous.totalHours, 2);
    }
  });

  test('hours: a live clock out saves the hours between the two saved times', async () => {
    await seed();
    const deviceId = await login();
    // Each length sits well clear of a rounding edge, so test speed cannot matter.
    for (const [type, minutes, hours] of [['tutoring', 50, 0.75], ['tutoring', 5, 0], ['teaching', 90, 1.5], ['admin', 126, 2.1]]) {
      const ref = await openEntry(minutesAgo(minutes), type);
      await call('clockOut', { entryId: ref.id, deviceId });
      assert.equal((await ref.get()).data().totalHours, hours, `${type} ${minutes} min`);
    }
  });

  test('hours: approving an auto clock out without changing times keeps its hours', async () => {
    await seed();
    const ref = await openEntry('2026-12-02T23:00:00.000Z');
    await fns.autoClockOutTimeEntries.run({});
    assert.equal((await ref.get()).data().totalHours, 8.98);
    await edit(ref.id, { isAutoClockOut: false });
    const saved = (await ref.get()).data();
    assert.equal(saved.totalHours, 8.98);
    assert.equal(saved.isAutoClockOut, false);
  });

  test('hours: every auto clock out on the answer sheet ends at the right time with the right hours', async () => {
    await seed();
    const refs = [];
    for (const c of sheet.autoClockOuts) refs.push(await openEntry(c.in, c.type));
    await fns.autoClockOutTimeEntries.run({});
    for (const [i, c] of sheet.autoClockOuts.entries()) {
      const saved = (await refs[i].get()).data();
      assert.equal(saved.clockOut, c.out, c.why);
      assert.equal(saved.totalHours, c.hours, c.why);
      assert.equal(saved.autoClockOutReason, c.reason, c.why);
    }
  });

  // --- pay periods ----------------------------------------------------------------

  test('pay periods: an entry lands in the period on the answer sheet', async () => {
    for (const c of sheet.payPeriods) {
      await seed({ timezone: c.zone });
      const created = await manual({ type: 'teaching', in: c.at, out: new Date(Date.parse(c.at) + 3600000).toISOString() });
      assert.equal(created.payPeriodId, c.start, c.why);
    }
  });

  // --- rates ----------------------------------------------------------------------

  test('rates: whole cents are saved exactly, and bad rates are refused', async () => {
    await seed();
    const set = (rate) => call('updateEmployeeRate', { employeeId: 'sam_tutor', tutoringRate: rate, teachingRate: '24.70', adminRate: 0, ...OWNER });
    await set('22.50');
    const saved = (await db.collection('rates').doc('sam_tutor').get()).data();
    assert.deepEqual([saved.tutoringRate, saved.teachingRate, saved.adminRate], [22.5, 24.7, 0]);
    for (const bad of [-1, 'abc', 2000.01, 'Infinity']) await expectCode(set(bad), 'invalid-argument');
    assert.equal((await db.collection('rates').doc('sam_tutor').get()).data().tutoringRate, 22.5);
  });

  // --- known bugs -------------------------------------------------------------------

  test('bug: with no timezone saved, the day should end at 11:59 PM in Salinas', { todo: 'defaults to New York, so shifts are cut off at 8:59 PM' }, async () => {
    await seed({});
    const ref = await openEntry('2026-12-02T23:00:00.000Z');
    await fns.autoClockOutTimeEntries.run({});
    assert.equal((await ref.get()).data().clockOut, '2026-12-03T07:59:00.000Z');
  });

  test('bug: an owner edit that crosses a live clock out should not wipe the hours', { todo: 'hours are saved as 0 for the whole shift' }, async () => {
    await seed();
    const deviceId = await login();
    // Signed in rather than PIN, so the edit's only transaction is its save.
    const ownerDevice = crypto.randomUUID();
    await call('loginWithPin', { pin: '4321', deviceId: ownerDevice });
    const ref = await openEntry(minutesAgo(120));
    const runTransaction = db.runTransaction;
    // Sam clocks out after the edit has read the entry and before it saves.
    db.runTransaction = async (...args) => {
      db.runTransaction = runTransaction;
      await call('clockOut', { entryId: ref.id, deviceId });
      return runTransaction.apply(db, args);
    };
    try {
      await call('editTimeEntry', {
        entryId: ref.id, updates: { clockIn: minutesAgo(180) }, comment: 'test', ownerUserId: 'owner1', deviceId: ownerDevice
      });
    } finally {
      db.runTransaction = runTransaction;
    }
    const saved = (await ref.get()).data();
    assert.ok(saved.clockOut, 'the clock out went through');
    const real = (Date.parse(saved.clockOut) - Date.parse(saved.clockIn)) / 3600000;
    assert.ok(Math.abs(saved.totalHours - real) < 0.02, `worked ${real.toFixed(2)} h, saved ${saved.totalHours} h`);
  });

  test('bug: moving an open clock in back over a finished shift should be refused', { todo: 'the overlap is not checked, so the same time is paid twice' }, async () => {
    await seed();
    await manual({ type: 'teaching', in: minutesAgo(240), out: minutesAgo(120) });
    const ref = await openEntry(minutesAgo(60));
    await expectCode(edit(ref.id, { clockIn: minutesAgo(180) }), 'already-exists');
  });

  test('bug: clocking in during time already on the timesheet should be refused', { todo: 'both entries are paid' }, async () => {
    await seed();
    const deviceId = await login();
    await manual({ type: 'teaching', in: minutesAgo(60), out: minutesAgo(-60) });
    await expectCode(call('clockIn', { ...SAM, type: 'admin', deviceId }), 'already-exists');
  });

  test('bug: an edit that rounds to 0 hours should be refused, like a new entry is', { todo: 'saves a 0 hour shift with no warning' }, async () => {
    await seed();
    const created = await manual(sheet.shifts[0]);
    await expectCode(edit(created.id, { clockOut: '2026-12-02T23:10:00.000Z' }), 'invalid-argument');
  });

  test('bug: moving an entry to another pay period should update its period', { todo: 'payPeriodId keeps the old period' }, async () => {
    await seed();
    const created = await manual({ type: 'teaching', in: '2026-12-14T18:00:00.000Z', out: '2026-12-14T20:00:00.000Z' });
    assert.equal(created.payPeriodId, '2026-12-13');
    await edit(created.id, { clockIn: '2026-12-10T18:00:00.000Z', clockOut: '2026-12-10T20:00:00.000Z' });
    assert.equal((await read(created.id)).payPeriodId, '2026-11-29');
  });

  test('bug: a blank or part-cent pay rate should be refused', { todo: 'blank saves as $0 and $20.555 is kept as typed' }, async () => {
    await seed();
    for (const rate of ['', null, '20.555']) {
      await expectCode(call('updateEmployeeRate', { employeeId: 'sam_tutor', tutoringRate: rate, teachingRate: 0, adminRate: 0, ...OWNER }), 'invalid-argument');
    }
  });
}
