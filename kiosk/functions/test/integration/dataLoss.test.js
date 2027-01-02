'use strict';

// Nothing somebody saved may disappear without a word: two people saving the
// same record, a delete made by mistake, notes typed as a shift closes.

const test = require('node:test');
const assert = require('node:assert/strict');
const { EMULATOR, db, clearDatabase } = require('./helpers');

if (!EMULATOR) {
  test('data loss tests (skipped: Firestore emulator not running)', { skip: 'run via npm run test:integration' }, () => {});
} else {
  process.env.GCLOUD_PROJECT = 'demo-kairos';
  process.env.QUICKBOOKS_TOKEN_ENCRYPTION_KEY = 'test-secret-key';
  const fns = require('../../index.js');

  let ipCounter = 0;
  const call = (name, data) => {
    ipCounter += 1;
    return fns[name].run({ data, rawRequest: { ip: `10.66.${Math.floor(ipCounter / 250)}.${ipCounter % 250}`, headers: {} } });
  };
  const owner = (name, data = {}) => call(name, { adminPin: '4321', ...data });
  const read = async (path) => (await db.doc(path).get()).data();
  const changedElsewhere = (promise, words = /changed/) => assert.rejects(promise, (error) => {
    assert.equal(error.code, 'aborted', error.stack);
    assert.match(error.message, words);
    return true;
  });
  const manual = (extra = {}) => owner('createManualEntry', {
    employeeId: 'sam', employeeName: 'Sam', type: 'tutoring', studentId: 'ava', studentName: 'Ava Lee', notes: 'Fractions',
    clockIn: '2026-11-03T17:00:00.000Z', clockOut: '2026-11-03T19:00:00.000Z', ...extra
  });

  test.beforeEach(async () => {
    await clearDatabase();
    for (const [id, pin, role] of [['jackie', '4321', 'owner'], ['sam', '1234', 'employee'], ['ana', '5678', 'employee']]) {
      await db.doc(`pins/${pin}`).set({ userId: id });
      await db.doc(`users/${id}`).set({ name: id, role, isActive: true, isTutor: role === 'employee' });
    }
    await db.doc('students/ava').set({ name: 'Ava Lee', isActive: true });
    await db.doc('settings/appSettings').set({ timezone: 'America/Los_Angeles' });
  });

  // ---------------------------------------------------------------- notes ---

  const clockInSam = async () => {
    await call('loginWithPin', { pin: '1234', deviceId: 'ipad' });
    return call('clockIn', { employeeId: 'sam', employeeName: 'Sam', type: 'tutoring', studentId: 'ava', studentName: 'Ava Lee', deviceId: 'ipad' });
  };

  test('notes sent just after the shift closed are kept, and the hours stay as they were', async () => {
    const entry = await clockInSam();
    const closed = await call('clockOut', { entryId: entry.id, deviceId: 'ipad' });
    const answer = await call('clockOut', { entryId: entry.id, deviceId: 'ipad', sessionNotes: 'Read two chapters' });
    const saved = await read(`timeEntries/${entry.id}`);
    assert.equal(saved.notes, 'Read two chapters');
    assert.equal(answer.notes, 'Read two chapters');
    assert.equal(saved.clockOut, closed.clockOut);
    assert.equal(saved.totalHours, closed.totalHours);
  });

  test('late notes go after the notes already there, and the same notes twice are kept once', async () => {
    const entry = await clockInSam();
    await call('clockOut', { entryId: entry.id, deviceId: 'ipad', sessionNotes: 'Spelling' });
    await call('clockOut', { entryId: entry.id, deviceId: 'ipad', sessionNotes: 'Spelling' });
    assert.equal((await read(`timeEntries/${entry.id}`)).notes, 'Spelling');
    await call('clockOut', { entryId: entry.id, deviceId: 'ipad', sessionNotes: 'Left early' });
    assert.equal((await read(`timeEntries/${entry.id}`)).notes, 'Spelling\nLeft early');
  });

  test('clocking in while a clock out is still landing starts where the old shift ended', async () => {
    const first = await clockInSam();
    await call('clockOut', { entryId: first.id, deviceId: 'ipad' });
    const ended = new Date(Date.now() + 5000).toISOString();
    await db.doc(`timeEntries/${first.id}`).update({ clockOut: ended });
    const second = await call('clockIn', { employeeId: 'sam', employeeName: 'Sam', type: 'admin', deviceId: 'ipad' });
    assert.equal(second.clockIn, ended);
    assert.equal((await read(`timeEntries/${second.id}`)).clockIn, ended);
    assert.equal((await read('sessions/sam')).activeEntryStartedAt, ended);
  });

  // ------------------------------------------------------ deleted entries ---

  test('a deleted shift can be put back exactly as it was', async () => {
    const { id } = await manual();
    const before = await read(`timeEntries/${id}`);
    await owner('deleteTimeEntry', { entryId: id, reason: 'wrong person' });
    assert.equal(await read(`timeEntries/${id}`), undefined);
    await owner('restoreTimeEntry', { entryId: id });
    const { edits, ...after } = await read(`timeEntries/${id}`);
    const { edits: editsBefore, ...rest } = before;
    assert.deepEqual(after, rest);
    assert.equal(edits.length, editsBefore.length + 1);
    assert.match(edits.at(-1).comment, /wrong person/);
    assert.equal(await read(`deletedTimeEntries/${id}`), undefined);
  });

  test('a deleted shift is not put back on top of hours added since, and not by staff', async () => {
    const { id } = await manual();
    await owner('deleteTimeEntry', { entryId: id, reason: 'typo' });
    await manual({ clockIn: '2026-11-03T18:00:00.000Z', clockOut: '2026-11-03T20:00:00.000Z' });
    await assert.rejects(owner('restoreTimeEntry', { entryId: id }), { code: 'already-exists' });
    assert.ok(await read(`deletedTimeEntries/${id}`), 'the archived copy is still there');
    await assert.rejects(call('restoreTimeEntry', { entryId: id, adminPin: '1234' }), (e) => /permission|unauth/.test(e.code));
  });

  test('putting a shift back twice at once makes one shift', async () => {
    const { id } = await manual();
    await owner('deleteTimeEntry', { entryId: id, reason: 'typo' });
    const results = await Promise.allSettled([owner('restoreTimeEntry', { entryId: id }), owner('restoreTimeEntry', { entryId: id })]);
    assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1);
    assert.equal((await read(`timeEntries/${id}`)).edits.length, 1);
  });

  test('a shift deleted while it was open comes back closed, and clocks nobody in', async () => {
    const entry = await clockInSam();
    await owner('deleteTimeEntry', { entryId: entry.id, reason: 'mistake' });
    await owner('restoreTimeEntry', { entryId: entry.id });
    const saved = await read(`timeEntries/${entry.id}`);
    assert.ok(saved.clockOut, 'an open shift nobody can close');
    assert.equal(saved.isAutoClockOut, true, 'it has to be flagged for the owner to check');
    assert.equal((await read('sessions/sam')).activeEntryId, null);
  });

  // ------------------------------------- two people saving the same thing ---

  const samRates = { tutoringRate: 20, teachingRate: 25, adminRate: 15 };

  test('pay rates: two owners changing different boxes both keep their change', async () => {
    await owner('updateEmployeeRate', { employeeId: 'sam', ...samRates });
    await owner('updateEmployeeRate', { employeeId: 'sam', ...samRates, tutoringRate: 30, seen: samRates });
    await owner('updateEmployeeRate', { employeeId: 'sam', ...samRates, adminRate: 18, seen: samRates });
    const { tutoringRate, teachingRate, adminRate } = await read('rates/sam');
    assert.deepEqual({ tutoringRate, teachingRate, adminRate }, { tutoringRate: 30, teachingRate: 25, adminRate: 18 });
  });

  test('pay rates: two owners changing the same box, the second is told', async () => {
    await owner('updateEmployeeRate', { employeeId: 'sam', ...samRates });
    const results = await Promise.allSettled([30, 31].map((tutoringRate) => (
      owner('updateEmployeeRate', { employeeId: 'sam', ...samRates, tutoringRate, seen: samRates })
    )));
    assert.deepEqual(results.map((r) => r.status).sort(), ['fulfilled', 'rejected']);
    assert.equal(results.find((r) => r.status === 'rejected').reason.code, 'aborted');
  });

  test('pay rates: a first rate needs nothing seen, and a form that saw $0 can set it', async () => {
    await owner('updateEmployeeRate', { employeeId: 'sam', ...samRates, seen: { tutoringRate: 0, teachingRate: 0, adminRate: 0 } });
    assert.equal((await read('rates/sam')).tutoringRate, 20);
  });

  test('billing rates: fixing a parent email does not put an old price back', async () => {
    const save = (rate, parentEmail, seen) => owner('updateCustomerRate', { studentId: 'ava', studentName: 'Ava Lee', rate, parentEmail, seen });
    await save('70', 'old@b.co');
    const seen = { rate: 70, parentEmail: 'old@b.co' };
    await save('90', 'old@b.co', seen);
    await save('70', 'new@b.co', seen);
    const saved = await read('customerRates/ava');
    assert.deepEqual([saved.rate, saved.parentEmail], [90, 'new@b.co']);
    await changedElsewhere(save('80', 'new@b.co', seen), /rate/);
    assert.equal((await read('customerRates/ava')).rate, 90);
  });

  test('a lead: fixing the grade does not undo a phone number fixed by somebody else', async () => {
    const seen = { contactName: 'Pat Lee', contactPhone: '831-555-0100', contactEmail: 'pat@b.co', studentName: 'Ava Lee', studentDob: '', studentGrade: '3' };
    await db.doc('leads/l1').set({ ...seen, status: 'new', linkedStudentId: 'ava' });
    await owner('updateLead', { leadId: 'l1', ...seen, contactPhone: '831-555-0199', seen });
    await owner('updateLead', { leadId: 'l1', ...seen, studentGrade: '4', seen });
    const lead = await read('leads/l1');
    assert.deepEqual([lead.contactPhone, lead.studentGrade], ['831-555-0199', '4']);
    await changedElsewhere(owner('updateLead', { leadId: 'l1', ...seen, contactPhone: '831-555-0111', seen }), /phone/);
  });

  test('settings: a stale phone script or fee level does not overwrite a newer one', async () => {
    await owner('updateSettings', { settings: { leadPhoneScript: 'one' } });
    await owner('updateSettings', { settings: { leadPhoneScript: 'two' }, seen: { leadPhoneScript: 'one' } });
    await changedElsewhere(owner('updateSettings', { settings: { leadPhoneScript: 'three' }, seen: { leadPhoneScript: 'one' } }), /phone script/);
    assert.equal((await read('settings/appSettings')).leadPhoneScript, 'two');

    const fee = (amount) => [{ id: 'new', label: 'New', amount }];
    const form = (amount, invoiceLeadDays) => ({ registrationFeeTiers: fee(amount), defaultRegistrationFeeTier: 'new', invoiceLeadDays });
    await owner('updateSettings', { settings: form('75', 0) });
    await owner('updateSettings', { settings: form('150.00', 0), seen: form('75.00', 0) });
    await owner('updateSettings', { settings: form('75.00', 3), seen: form('75.00', 0) });
    const saved = await read('settings/appSettings');
    assert.deepEqual([saved.registrationFeeTiers[0].amountCents, saved.invoiceLeadDays], [15000, 3]);
  });

  test('the website: a stale section does not overwrite a newer one, other sections are left alone', async () => {
    const hours = (opens) => ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'].map((day) => ({ day, status: 'open', opens, closes: '18:00' }));
    await owner('updateWebsiteContent', { content: { hours: hours('09:00') } });
    await owner('updateWebsiteContent', { content: { hours: hours('10:00') }, seen: { hours: hours('09:00') } });
    await changedElsewhere(owner('updateWebsiteContent', { content: { hours: hours('08:00') }, seen: { hours: hours('09:00') } }), /hours/);
    const calendar = { label: '2026 to 2027', firstMonth: '2026-08', events: [] };
    await owner('updateWebsiteContent', { content: { calendar }, seen: { calendar: { ...calendar, label: 'built in' } } });
    const saved = await read('settings/website');
    assert.equal(saved.hours[0].opens, '10:00');
    assert.equal(saved.calendar.label, '2026 to 2027');
  });

  test('a class: saving an old form does not reopen a class that was closed meanwhile', async () => {
    const input = {
      name: 'Art', description: '', subject: '', gradeMin: '', gradeMax: '', instructorId: null, roomId: null,
      schedule: { weekdays: [2], startTime: '15:30', endTime: '16:30' }, startDate: '2027-02-02', endDate: '2027-03-30',
      capacity: '8', status: 'open', term: '', registrationFeeTier: null,
      pricing: { model: 'per_session', amount: '40' }, billing: { frequency: 'weekly', timing: 'advance' }
    };
    const { class: seen } = await owner('createClass', { class: input });
    await owner('setClassStatus', { classId: seen.id, status: 'closed' });
    await changedElsewhere(owner('updateClass', { classId: seen.id, class: { ...input, name: 'Art Lab' }, seen }), /status/);
    assert.equal((await read(`classes/${seen.id}`)).status, 'closed');
    // A seat taken or a day called off is not a change to the form.
    const { class: fresh } = await owner('setClassStatus', { classId: seen.id, status: 'open' });
    await db.doc(`classes/${seen.id}`).update({ seatsTaken: 2 });
    await owner('cancelClassSession', { classId: seen.id, date: '2027-02-09' });
    await owner('updateClass', { classId: seen.id, class: { ...input, name: 'Art Lab' }, seen: fresh });
    const saved = await read(`classes/${seen.id}`);
    assert.deepEqual([saved.name, saved.seatsTaken, saved.cancelledDates], ['Art Lab', 2, ['2027-02-09']]);
  });

  // ---------------------------------------------------------------- rooms ---

  test("deleting or moving an event never frees a room that is now somebody else's", async () => {
    const event = { type: 'freeform', title: 'Meeting', start: '2027-06-01T17:00:00.000Z', end: '2027-06-01T18:00:00.000Z', isCanceled: false, roomId: 'room1', roomReservationIds: ['r10'] };
    const theirs = { roomId: 'room1', date: '2027-06-01', startHour: 10, employeeId: 'ana', employeeName: 'Ana' };
    for (const act of [
      (eventId) => owner('deleteCalendarEvent', { eventId, scope: 'occurrence' }),
      (eventId) => owner('updateCalendarEvent', { eventId, scope: 'occurrence', startHour: 14 })
    ]) {
      await db.doc('calendarEvents/e1').set(event);
      await db.doc('roomReservations/r10').set(theirs);
      await act('e1');
      assert.deepEqual(await read('roomReservations/r10'), theirs);
      await db.doc('calendarEvents/e1').set(event);
      await db.doc('roomReservations/r10').set({ ...theirs, calendarEventId: 'e1' });
      await act('e1');
      assert.equal(await read('roomReservations/r10'), undefined, "the event's own room was not freed");
    }
  });

  // -------------------------------------------------------------- waivers ---

  test('signing a second waiver keeps where the first signed papers are, and the phone we had', async () => {
    const storage = require('firebase-admin/storage');
    const bucket = storage.getStorage().bucket('demo-kairos.appspot.com');
    const proto = Object.getPrototypeOf(bucket.file('x'));
    const realSave = proto.save;
    const realBucket = Object.getPrototypeOf(storage.getStorage()).bucket;
    proto.save = async () => {};
    Object.getPrototypeOf(storage.getStorage()).bucket = () => bucket;
    try {
      const sign = async (lead, photoVideoConsent, emergencyPhone) => {
        await db.doc(`leads/${lead}`).set({
          contactName: 'Pat', contactEmail: 'pat@b.co', contactPhone: '831-555-0100', studentName: 'Ava Lee', studentDob: '2015-01-01',
          status: 'waiver_sent', linkedStudentId: 'ava', waiverSignToken: lead, waiverSignTokenExpiresAt: '2099-01-01T00:00:00.000Z'
        });
        await call('signWaiverByToken', {
          token: lead, healthInsuranceCompany: 'Blue', healthInsurancePolicyNumber: '1', emergencyPhone, photoVideoConsent,
          liabilitySignedName: 'Pat', photoConsentSignedName: 'Pat'
        });
      };
      await sign('first', false, '831-555-0100');
      const first = await read('studentWaivers/ava');
      await sign('second', true, '831-555-0177');
      const now = await read('studentWaivers/ava');
      assert.equal(now.photoVideoConsent, true);
      assert.equal(now.previous.length, 1);
      assert.equal(now.previous[0].liabilityWaiverPdfPath, first.liabilityWaiverPdfPath);
      assert.equal(now.previous[0].photoVideoConsent, false);
      const lead = await read('leads/second');
      assert.deepEqual([lead.contactPhone, lead.previousContactPhone], ['831-555-0177', '831-555-0100']);
      assert.equal((await read('leads/first')).previousContactPhone, undefined);
    } finally {
      proto.save = realSave;
      Object.getPrototypeOf(storage.getStorage()).bucket = realBucket;
    }
  });

  // ------------------------------------------------------- a slow second try ---

  test('renaming, archiving and turning off an account leave past hours alone', async () => {
    const { id } = await manual();
    const before = await read(`timeEntries/${id}`);
    await owner('renameStudent', { studentId: 'ava', firstName: 'Avery', lastName: 'Lee' });
    await owner('archiveStudent', { studentId: 'ava' });
    await owner('updateAccountName', { accountId: 'sam', name: 'Samuel Ray' });
    await owner('deactivateAccount', { userId: 'sam' });
    assert.deepEqual(await read(`timeEntries/${id}`), before);
  });
}
