'use strict';

// Blocked room hours and repeating calendar events: two people at once, and
// the nightly job that fills in the days ahead running at a bad moment.

const test = require('node:test');
const assert = require('node:assert/strict');
const { DateTime } = require('luxon');
const { EMULATOR, db, clearDatabase } = require('./helpers');

if (!EMULATOR) {
  test('rooms and repeats tests (skipped: Firestore emulator not running)', { skip: 'run via npm run test:integration' }, () => {});
} else {
  process.env.GCLOUD_PROJECT = 'demo-kairos';
  process.env.QUICKBOOKS_TOKEN_ENCRYPTION_KEY = 'test-secret-key';
  const fns = require('../../index.js');

  const ZONE = 'America/Los_Angeles';
  const OWNER_PIN = '4321';
  const OWNER2_PIN = '8765';
  const SAM_PIN = '1234';
  const owner = (data = {}) => ({ adminPin: OWNER_PIN, ...data });

  let ipCounter = 0;
  const raw = () => {
    ipCounter += 1;
    return { ip: `10.88.${Math.floor(ipCounter / 250)}.${ipCounter % 250}`, headers: {} };
  };
  const call = (name, data) => fns[name].run({ data, rawRequest: raw() });
  const all = async (name) => (await db.collection(name).get()).docs.map((d) => ({ id: d.id, ...d.data() }));

  // One win, and the loser is told why instead of both going through.
  const settle = async (promises) => {
    const results = await Promise.allSettled(promises);
    return { won: results.filter((r) => r.status === 'fulfilled'), lost: results.filter((r) => r.status === 'rejected').map((r) => r.reason.code) };
  };

  const seed = async () => {
    await clearDatabase();
    const people = {
      owner1: [OWNER_PIN, { role: 'owner', name: 'Jackie Owner' }],
      owner2: [OWNER2_PIN, { role: 'owner', name: 'Olive Owner' }],
      sam_tutor: [SAM_PIN, { role: 'employee', name: 'Sam Tutor', isTutor: true }]
    };
    for (const [id, [pin, user]] of Object.entries(people)) {
      await db.doc(`pins/${pin}`).set({ userId: id });
      await db.doc(`users/${id}`).set({ isActive: true, ...user });
    }
    await db.doc('settings/appSettings').set({ timezone: ZONE });
    await db.doc('secureSettings/appSettings').set({ resendApiKey: 're_test' });
  };

  const day = (n) => DateTime.now().setZone(ZONE).plus({ days: n }).toFormat('yyyy-MM-dd');
  const block = (over = {}) => owner({
    roomId: 'big', title: 'Staff meeting', startHour: 10, endHour: 12, recurrenceType: 'daily', startDate: day(1), endDate: day(20), ...over
  });

  test('two owners blocking the same hours at once: one wins, and the hours stay blocked as long as that block exists', async () => {
    await seed();
    const { won, lost } = await settle([
      call('createRoomBlockRule', block()), call('createRoomBlockRule', block({ adminPin: OWNER2_PIN, title: 'Painting', startHour: 11, endHour: 13 }))
    ]);
    assert.equal(won.length, 1);
    assert.deepEqual(lost, ['already-exists']);
    const rules = await all('roomBlockRules');
    assert.equal(rules.length, 1);
    const hours = await all('roomBlockInstances');
    assert.equal(hours.length, 40);
    assert.ok(hours.every((hour) => hour.ruleId === rules[0].id));
  });

  test('a block deleted while the nightly job runs does not come back', async () => {
    for (let i = 0; i < 6; i += 1) {
      await seed();
      const { ruleId } = await call('createRoomBlockRule', block({ endDate: null }));
      // Days the job has to fill in.
      const hours = await db.collection('roomBlockInstances').where('ruleId', '==', ruleId).get();
      await Promise.all(hours.docs.slice(0, 100).map((d) => d.ref.delete()));
      await Promise.all([
        fns.syncRoomBlockInstancesDaily.run({}),
        new Promise((resolve) => setTimeout(resolve, i * 15)).then(() => call('deleteRoomBlockRule', owner({ ruleId })))
      ]);
      assert.equal((await all('roomBlockRules')).length, 0);
      assert.equal((await all('roomBlockInstances')).length, 0, `hours left blocked with nothing to unblock them (try ${i})`);
    }
  });

  test('one broken block does not stop the nightly job filling in the others', async () => {
    await seed();
    await db.doc('roomBlockRules/a-broken').set({ active: true, roomId: 'room5', startHour: 9, endHour: 10, recurrenceType: 'daily', startDate: day(0), endDate: null });
    await db.doc('roomBlockRules/b-good').set({
      active: true, roomId: 'big', title: 'Lunch', startHour: 12, endHour: 13, recurrenceType: 'daily', recurrenceDays: [], startDate: day(0), endDate: null
    });
    await fns.syncRoomBlockInstancesDaily.run({});
    assert.equal((await all('roomBlockInstances')).filter((hour) => hour.ruleId === 'b-good').length, 90);
  });

  test('a repeating event deleted while the nightly job runs does not come back', async () => {
    for (let i = 0; i < 6; i += 1) {
      await seed();
      const start = day(1).replaceAll('-', '');
      const { seriesId } = await call('createCalendarEvent', owner({
        title: 'Chess club', startDate: day(1), startHour: 15, durationMinutes: 60, rrule: `DTSTART:${start}T000000Z\nRRULE:FREQ=DAILY`
      }));
      const events = await db.collection('calendarEvents').where('seriesId', '==', seriesId).get();
      await Promise.all(events.docs.slice(1).map((d) => d.ref.delete()));
      await Promise.all([
        fns.syncCalendarEventSeriesDaily.run({}),
        new Promise((resolve) => setTimeout(resolve, 40 + i * 20)).then(() => call('deleteCalendarEvent', owner({ eventId: events.docs[0].id, scope: 'series' })))
      ]);
      const left = (await all('calendarEvents')).filter((event) => !event.isCanceled);
      assert.equal(left.length, 0, `${left.length} events came back (try ${i})`);
    }
  });

  test('an event somebody else already deleted says so instead of pretending to save', async () => {
    await seed();
    const { eventId } = await call('createCalendarEvent', owner({ title: 'Staff lunch', startDate: day(2), startHour: 12, durationMinutes: 60 }));
    await call('deleteCalendarEvent', owner({ eventId, scope: 'occurrence' }));
    await assert.rejects(call('updateCalendarEvent', owner({ eventId, scope: 'occurrence', title: 'Team lunch' })), { code: 'not-found' });
  });

  test('a repeating event deleted while another owner changes it stays deleted', async () => {
    for (let i = 0; i < 5; i += 1) {
      await seed();
      const start = day(1).replaceAll('-', '');
      const { seriesId } = await call('createCalendarEvent', owner({
        title: 'Chess club', startDate: day(1), startHour: 15, durationMinutes: 60, rrule: `DTSTART:${start}T000000Z\nRRULE:FREQ=DAILY;COUNT=40`
      }));
      const events = await db.collection('calendarEvents').where('seriesId', '==', seriesId).get();
      // Days the change would fill in.
      await Promise.all(events.docs.slice(20).map((d) => d.ref.delete()));
      const eventId = events.docs[0].id;
      await Promise.allSettled([
        call('updateCalendarEvent', { adminPin: OWNER2_PIN, eventId, scope: 'series', title: 'Chess' }),
        new Promise((resolve) => setTimeout(resolve, 30 + i * 40)).then(() => call('deleteCalendarEvent', owner({ eventId, scope: 'series' })))
      ]);
      const left = (await all('calendarEvents')).filter((event) => !event.isCanceled);
      assert.equal(left.length, 0, `${left.length} events came back (try ${i})`);
    }
  });

  test('a tutor can still save their hours after an owner takes one of their subjects off the list', async () => {
    await seed();
    await db.doc('settings/appSettings').update({ tutorSubjects: ['Math', 'Chess'] });
    const week = Object.fromEntries(['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'].map((key) => [key, []]));
    const save = (subject, extra = {}) => call('updateTutorAvailability', owner({
      employeeId: 'sam_tutor', weeklyAvailability: { ...week, ...extra }, subjects: [{ subject, gradeMin: 'K', gradeMax: '12th' }]
    }));
    await save('Chess');
    await db.doc('settings/appSettings').update({ tutorSubjects: ['Math'] });
    await save('Chess', { mon: [15] });
    assert.deepEqual((await db.doc('tutorAvailability/sam_tutor').get()).data().weeklyAvailability.mon, [15]);
    await assert.rejects(save('Juggling'), { code: 'invalid-argument' });
  });
}
