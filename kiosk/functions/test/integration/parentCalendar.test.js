'use strict';

// The parent portal calendar. A parent sees their own kids' class meetings,
// the office's "no class" days, and only Kairos events the owner marked
// "Show to parents". Staff-only events, tours, lead sessions and another
// family's classes never appear.

const test = require('node:test');
const assert = require('node:assert/strict');
const { EMULATOR, db, clearDatabase } = require('./helpers');

if (!EMULATOR) {
  test('parent calendar tests (skipped: Firestore emulator not running)', { skip: 'run via npm run test:integration' }, () => {});
} else {
  process.env.GCLOUD_PROJECT = 'demo-kairos';
  process.env.QUICKBOOKS_TOKEN_ENCRYPTION_KEY = 'test-secret-key';
  const fns = require('../../index.js');
  const { getAuth } = require('firebase-admin/auth');

  let n = 0;
  const calendar = async (email, data) => {
    n += 1;
    const uid = `uid-${email}`;
    try { await getAuth().deleteUser(uid); } catch { /* not there yet */ }
    await getAuth().createUser({ uid, email, emailVerified: true });
    return fns.getParentCalendar.run({
      data, rawRequest: { ip: `10.98.0.${n % 250}`, headers: {} },
      auth: { uid, token: { email, email_verified: true } }
    });
  };

  const event = (id, fields) => db.doc(`calendarEvents/${id}`).set({
    type: 'freeform', title: id, visibility: 'company', isCanceled: false, assignedUserId: null,
    start: '2026-12-10T22:00:00.000Z', end: '2026-12-10T23:00:00.000Z', ...fields
  });

  const seed = async () => {
    await clearDatabase();
    await db.doc('settings/appSettings').set({ timezone: 'America/Los_Angeles' });
    await db.doc('families/mom@example.com').set({ contactName: 'Mom Lee', knownStudentIds: ['max-lee'] });
    await db.doc('families/other@example.com').set({ contactName: 'Other', knownStudentIds: ['zed'] });
    await db.doc('students/max-lee').set({ name: 'Max Lee', isActive: true });
    await db.doc('students/ava-lee').set({ name: 'Ava Lee', isActive: true });
    await db.doc('students/zed').set({ name: 'Zed Other', isActive: true });
    // Tue + Thu (ISO 2, 4), Dec 1 to Dec 18, no class Thu Dec 10.
    await db.doc('classes/c1').set({
      name: 'Writing Lab', status: 'open', schedule: { weekdays: [2, 4], startTime: '15:30', endTime: '16:30' },
      startDate: '2026-12-01', endDate: '2026-12-18', cancelledDates: ['2026-12-10']
    });
    await db.doc('classes/c2').set({
      name: 'Art Studio', status: 'open', schedule: { weekdays: [5], startTime: '14:00', endTime: '15:30' },
      startDate: '2026-12-01', endDate: '2026-12-18'
    });
    await db.doc('enrollments/c1__max-lee').set({ classId: 'c1', studentId: 'max-lee', familyEmail: 'mom@example.com', status: 'active', startDate: '2026-12-03' });
    await db.doc('enrollments/c2__max-lee').set({ classId: 'c2', studentId: 'max-lee', familyEmail: 'mom@example.com', status: 'pending_payment' });
    await db.doc('enrollments/c1__ava-lee').set({ classId: 'c1', studentId: 'ava-lee', familyEmail: 'mom@example.com', status: 'dropped' });
    await db.doc('enrollments/c2__zed').set({ classId: 'c2', studentId: 'zed', familyEmail: 'other@example.com', status: 'active' });
    // 2pm Pacific on Dec 10 = 22:00 UTC.
    await event('Winter showcase', { parentVisible: true });
    await event('Staff meeting', {});
    await event('Hidden then cancelled', { parentVisible: true, isCanceled: true });
    await event('Tour with a lead', { type: 'tour', parentVisible: true });
    await event('Private tutor session', { visibility: 'private', type: 'session', parentVisible: true });
  };

  test('shows own active classes, no-class days and parent events only', async () => {
    await seed();
    const result = await calendar('mom@example.com', { start: '2026-12-01', end: '2026-12-31' });
    const summary = result.items.map((item) => `${item.date} ${item.kind} ${item.title}${item.childName ? ` (${item.childName})` : ''} ${item.startTime}-${item.endTime}`);
    assert.deepEqual(summary, [
      // Enrollment starts Dec 3, so Tue Dec 1 is left out.
      '2026-12-03 class Writing Lab (Max Lee) 15:30-16:30',
      '2026-12-08 class Writing Lab (Max Lee) 15:30-16:30',
      '2026-12-10 event Winter showcase 14:00-15:00',
      '2026-12-10 no_class Writing Lab (Max Lee) 15:30-16:30',
      '2026-12-15 class Writing Lab (Max Lee) 15:30-16:30',
      '2026-12-17 class Writing Lab (Max Lee) 15:30-16:30'
    ]);
    // Nothing internal comes back.
    const keys = new Set(result.items.flatMap((item) => Object.keys(item)));
    assert.deepEqual([...keys].sort(), ['childName', 'date', 'endTime', 'kind', 'startTime', 'title'].sort());
  });

  test('another family sees their own classes and the same parent events', async () => {
    await seed();
    const result = await calendar('other@example.com', { start: '2026-12-01', end: '2026-12-31' });
    assert.ok(result.items.every((item) => item.kind === 'event' || item.childName === 'Zed Other'));
    assert.ok(result.items.some((item) => item.title === 'Winter showcase'));
    assert.ok(!result.items.some((item) => item.title === 'Writing Lab'));
  });

  test('bad or too-long ranges are refused', async () => {
    await seed();
    for (const data of [{}, { start: '2026-12-10', end: '2026-12-01' }, { start: '2026-01-01', end: '2026-06-01' }, { start: 'x', end: 'y' }]) {
      await assert.rejects(calendar('mom@example.com', data), (error) => error.code === 'invalid-argument');
    }
  });

  test('a stranger or a signed-out visitor gets nothing', async () => {
    await seed();
    await assert.rejects(calendar('stranger@example.com', { start: '2026-12-01', end: '2026-12-31' }), (error) => error.code === 'permission-denied');
    await assert.rejects(fns.getParentCalendar.run({ data: { start: '2026-12-01', end: '2026-12-31' }, rawRequest: { ip: '10.98.1.1', headers: {} } }), (error) => error.code === 'unauthenticated');
  });

  test('the owner decides which events parents see, on one event or a whole series', async () => {
    await seed();
    await db.collection('pins').doc('4321').set({ userId: 'owner1' });
    await db.collection('users').doc('owner1').set({ role: 'owner', isActive: true, name: 'Jackie Owner' });
    const { DateTime } = require('luxon');
    const today = DateTime.now().setZone('America/Los_Angeles');
    const day = (offset) => today.plus({ days: offset }).toISODate();
    const owner = (name, data) => fns[name].run({ data: { adminPin: '4321', ...data }, rawRequest: { ip: `10.97.0.${(n += 1) % 250}`, headers: {} } });

    const shown = await owner('createCalendarEvent', { title: 'Family night', startDate: day(3), startHour: 18, durationMinutes: 90, showToParents: true });
    await owner('createCalendarEvent', { title: 'Staff training', startDate: day(3), startHour: 9, durationMinutes: 60 });
    const startCompact = day(1).replace(/-/g, '');
    await owner('createCalendarEvent', {
      title: 'Friday art walk', startDate: day(1), startHour: 15, durationMinutes: 60, showToParents: true,
      rrule: `DTSTART:${startCompact}T000000Z\nRRULE:FREQ=WEEKLY;COUNT=3`
    });

    const titles = async () => (await calendar('mom@example.com', { start: day(0), end: day(30) }))
      .items.filter((item) => item.kind === 'event').map((item) => `${item.date} ${item.title} ${item.startTime}`);

    assert.deepEqual(await titles(), [
      `${day(1)} Friday art walk 15:00`,
      `${day(3)} Family night 18:00`,
      `${day(8)} Friday art walk 15:00`,
      `${day(15)} Friday art walk 15:00`
    ]);

    // Unticking one event hides it; unticking the series hides every future one.
    await owner('updateCalendarEvent', { eventId: shown.eventId, scope: 'occurrence', showToParents: false });
    const seriesEvent = (await db.collection('calendarEvents').where('title', '==', 'Friday art walk').get()).docs[0];
    await owner('updateCalendarEvent', { eventId: seriesEvent.id, scope: 'series', showToParents: false });
    assert.deepEqual(await titles(), []);
  });
}

