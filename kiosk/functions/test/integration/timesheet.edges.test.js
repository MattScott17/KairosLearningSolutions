'use strict';

// The owner's side of the timesheet when something odd happens: two saves at
// the same moment, a date typed wrong, or a request the screens never send.

const test = require('node:test');
const assert = require('node:assert/strict');
const { EMULATOR, db, clearDatabase } = require('./helpers');

if (!EMULATOR) {
  test('timesheet edge tests (skipped: Firestore emulator not running)', { skip: 'run via npm run test:integration' }, () => {});
} else {
  process.env.GCLOUD_PROJECT = 'demo-kairos';
  process.env.QUICKBOOKS_TOKEN_ENCRYPTION_KEY = 'test-secret-key';
  const fns = require('../../index.js');

  let ipCounter = 0;
  const call = (name, data) => {
    ipCounter += 1;
    return fns[name].run({ data, rawRequest: { ip: `10.77.${Math.floor(ipCounter / 250)}.${ipCounter % 250}`, headers: {} } });
  };
  const owner = (data) => call.bind(null, data.fn, { adminPin: '4321', ...data, fn: undefined });
  const refused = (promise, code, words) => assert.rejects(promise, (error) => {
    assert.equal(error.code, code, error.message);
    if (words) assert.match(error.message, words);
    return true;
  });
  const entries = async () => (await db.collection('timeEntries').get()).docs.map((d) => ({ id: d.id, ...d.data() }));
  const manual = (extra = {}) => owner({
    fn: 'createManualEntry', employeeId: 'sam', employeeName: 'Sam', type: 'admin',
    clockIn: '2026-11-03T17:00:00.000Z', clockOut: '2026-11-03T19:00:00.000Z', ...extra
  })();
  const edit = (entryId, updates, extra = {}) => owner({ fn: 'editTimeEntry', entryId, updates, comment: 'fix', ...extra })();

  test.beforeEach(async () => {
    await clearDatabase();
    for (const [id, pin, role] of [['jackie', '4321', 'owner'], ['sam', '1234', 'employee'], ['ana', '5678', 'employee']]) {
      await db.doc(`pins/${pin}`).set({ userId: id });
      await db.doc(`users/${id}`).set({ name: id, role, isActive: true });
    }
    await db.doc('settings/appSettings').set({ timezone: 'America/Los_Angeles' });
  });

  test('the same manual entry saved twice at once is paid once', async () => {
    const results = await Promise.allSettled([manual(), manual(), manual()]);
    assert.equal((await entries()).length, 1, 'the same hours were saved more than once');
    assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1);
  });

  test('a manual entry and a clock in at the same moment do not both count the same time', async () => {
    const deviceId = 'ipad-1';
    await call('loginWithPin', { pin: '1234', deviceId });
    const now = Date.now();
    await Promise.allSettled([
      manual({ clockIn: new Date(now - 3600000).toISOString(), clockOut: new Date(now + 3600000).toISOString() }),
      call('clockIn', { employeeId: 'sam', employeeName: 'Sam', type: 'admin', deviceId })
    ]);
    assert.equal((await entries()).length, 1);
  });

  test('a shift longer than a day is refused, so a wrong date cannot pay hundreds of hours', async () => {
    await refused(manual({ clockOut: '2026-12-03T19:00:00.000Z' }), 'invalid-argument', /24 hours/);
    const { id } = await manual();
    await refused(edit(id, { clockOut: '2027-11-03T19:00:00.000Z' }), 'invalid-argument', /24 hours/);
    await refused(edit(id, { clockIn: '2025-11-03T17:00:00.000Z' }), 'invalid-argument', /24 hours/);
    assert.equal((await entries())[0].totalHours, 2);
    // A whole day exactly is still allowed.
    await edit(id, { clockOut: '2026-11-04T17:00:00.000Z' });
    assert.equal((await entries())[0].totalHours, 24);
  });

  test('someone signing in while their account is turned off does not stay signed in', async () => {
    for (let i = 0; i < 30; i += 1) {
      await db.doc('users/sam').update({ isActive: true });
      await Promise.allSettled([
        owner({ fn: 'deactivateAccount', userId: 'sam' })(),
        new Promise((resolve) => setTimeout(resolve, i)).then(() => call('loginWithPin', { pin: '1234', deviceId: 'd1' }))
      ]);
      assert.equal((await db.doc('sessions/sam').get()).data()?.status, 'signed_out', `try ${i}`);
    }
  });

  test('hours that have not started yet are refused, or working through them would pay twice', async () => {
    const ahead = (minutes) => new Date(Date.now() + minutes * 60000).toISOString();
    await refused(manual({ clockIn: ahead(60), clockOut: ahead(120) }), 'invalid-argument', /hasn't started/);
    // Typing a shift just before it ends is fine.
    const { id } = await manual({ clockIn: ahead(-60), clockOut: ahead(20) });
    await refused(edit(id, { clockIn: ahead(60), clockOut: ahead(120) }), 'invalid-argument', /hasn't started/);
  });

  test('typing an end time for a shift still running clocks the person out', async () => {
    await call('loginWithPin', { pin: '1234', deviceId: 'd1' });
    const entry = await call('clockIn', { employeeId: 'sam', employeeName: 'Sam Tutor', type: 'teaching', deviceId: 'd1' });
    await db.doc(`timeEntries/${entry.id}`).update({ clockIn: new Date(Date.now() - 3600000).toISOString() });
    await edit(entry.id, { clockOut: new Date().toISOString() });
    assert.equal((await db.doc('sessions/sam').get()).data().activeEntryId, null);
  });

  test('an edit can change the times, type, student and notes, and nothing else', async () => {
    const { id } = await manual({ type: 'tutoring', studentId: 'kid', studentName: 'Kid' });
    for (const updates of [{ employeeId: 'ana' }, { billedHours: 99 }, { totalHours: 99 }, { edits: [] }, { payPeriodId: 'x' }, { isManualEntry: false }]) {
      await refused(edit(id, updates), 'invalid-argument');
    }
    await refused(edit(id, { type: 'holiday' }), 'invalid-argument', /type/i);
    const [entry] = await entries();
    assert.deepEqual([entry.employeeId, entry.totalHours, entry.billedHours, entry.type, entry.edits.length], ['sam', 2, 2, 'tutoring', 0]);
  });

  test('an edited time is saved the same way as every other time, so it sorts and filters with them', async () => {
    const { id } = await manual();
    await edit(id, { clockIn: '2026-11-03T08:30:00-08:00' });
    const [entry] = await entries();
    assert.equal(entry.clockIn, '2026-11-03T16:30:00.000Z');
    assert.equal(entry.totalHours, 2.5);
  });

  test('deleting an entry while another owner edits it keeps the edit in the archived copy', async () => {
    for (let i = 0; i < 5; i += 1) {
      const start = new Date(Date.UTC(2026, 10, 5 + i, 17)).toISOString();
      const { id } = await manual({ clockIn: start, clockOut: new Date(Date.parse(start) + 7200000).toISOString() });
      const [edited] = await Promise.allSettled([
        edit(id, { notes: 'late bus' }),
        owner({ fn: 'deleteTimeEntry', entryId: id, reason: 'duplicate' })()
      ]);
      const archived = (await db.doc(`deletedTimeEntries/${id}`).get()).data();
      assert.equal(archived.entry.edits.length, edited.status === 'fulfilled' ? 1 : 0);
    }
  });

  test('deleting the shift someone is on lets them clock in again right away', async () => {
    const deviceId = 'ipad-1';
    await call('loginWithPin', { pin: '1234', deviceId });
    const { id } = await call('clockIn', { employeeId: 'sam', employeeName: 'Sam', type: 'admin', deviceId });
    await owner({ fn: 'deleteTimeEntry', entryId: id, reason: 'wrong person' })();
    assert.equal((await db.doc('sessions/sam').get()).data().activeEntryId ?? null, null, 'the session still points at a shift that is gone');
    await call('clockIn', { employeeId: 'sam', employeeName: 'Sam', type: 'teaching', deviceId });
    assert.equal((await entries()).length, 1);
  });

  test('tutoring needs a student, or the family is never billed', async () => {
    const deviceId = 'ipad-1';
    await call('loginWithPin', { pin: '1234', deviceId });
    await refused(call('clockIn', { employeeId: 'sam', employeeName: 'Sam', type: 'tutoring', deviceId }), 'invalid-argument', /student/i);
    await refused(manual({ type: 'tutoring' }), 'invalid-argument', /student/i);
    assert.equal((await entries()).length, 0);
  });

  test('the whole staff clocking in and out at the same moment: everyone gets exactly one right shift', async () => {
    const people = Array.from({ length: 15 }, (_, i) => `p${i}`);
    for (const [i, id] of people.entries()) {
      await db.doc(`pins/${2000 + i}`).set({ userId: id });
      await db.doc(`users/${id}`).set({ name: id, role: 'employee', isActive: true });
    }
    await Promise.all(people.map((id, i) => call('loginWithPin', { pin: String(2000 + i), deviceId: `d-${id}` })));
    const opened = await Promise.all(people.map((id) => call('clockIn', { employeeId: id, employeeName: id, type: 'admin', deviceId: `d-${id}` })));
    await Promise.all(opened.map((entry) => call('clockOut', { entryId: entry.id, deviceId: `d-${entry.employeeId}` })));
    const saved = await entries();
    assert.deepEqual(saved.map((e) => e.employeeId).sort(), [...people].sort());
    assert.ok(saved.every((e) => e.clockOut));
  });
}
