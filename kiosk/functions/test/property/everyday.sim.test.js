'use strict';

// Two owners and two tutors use the kiosk at the same time and press things in
// a random order, several at once. Every step may be refused; afterwards the
// saved data must still make sense: nobody is clocked in twice, no hours
// overlap, no room is held by nothing, no lost family is on the calendar.
//
// A failure prints its seed. Run one again with SIM_SEED=<seed>.

const test = require('node:test');
const assert = require('node:assert/strict');
const { DateTime } = require('luxon');
const { EMULATOR, db, clearDatabase } = require('../integration/helpers');
const { makeRng } = require('./prng');

if (!EMULATOR) {
  test('everyday simulation (skipped: Firestore emulator not running)', { skip: 'run via npm run test:property' }, () => {});
} else {
  process.env.GCLOUD_PROJECT = 'demo-kairos';
  process.env.QUICKBOOKS_TOKEN_ENCRYPTION_KEY = 'test-secret-key';
  const fns = require('../../index.js');
  const { entryHours } = require('../../shared/hours.mjs');

  const ZONE = 'America/Los_Angeles';
  const ROUNDS = Number(process.env.SIM_ROUNDS || 12);
  const STEPS = 30;
  const FIRST_SEED = Number(process.env.SIM_SEED || 20270101);

  const OWNERS = [{ id: 'owner1', pin: '4321' }, { id: 'owner2', pin: '8765' }];
  const TUTORS = [{ id: 'sam', pin: '1234', name: 'Sam Tutor', deviceId: 'd1' }, { id: 'tess', pin: '2345', name: 'Tess Tutor', deviceId: 'd2' }];

  let ipCounter = 0;
  const call = (name, data) => {
    ipCounter += 1;
    if (data === null) return fns[name].run({});
    return fns[name].run({ data, rawRequest: { ip: `10.90.${Math.floor(ipCounter / 250) % 250}.${ipCounter % 250}`, headers: {} } });
  };
  const all = async (name) => (await db.collection(name).get()).docs.map((doc) => ({ id: doc.id, ...doc.data() }));
  const day = (n) => DateTime.now().setZone(ZONE).plus({ days: n });

  const realFetch = globalThis.fetch;
  let failEmail = () => false;
  test.before(() => {
    globalThis.fetch = async (url, options = {}) => {
      const href = String(url?.url || url);
      if (href.includes(process.env.FIRESTORE_EMULATOR_HOST)) return realFetch(url, options);
      const bad = failEmail();
      return new Response(JSON.stringify(bad ? { message: 'down' } : { id: 'e1', last_event: 'delivered' }), {
        status: bad ? 500 : 200, headers: { 'content-type': 'application/json' }
      });
    };
  });
  test.after(() => { globalThis.fetch = realFetch; });

  const seed = async () => {
    await clearDatabase();
    const people = [
      ...OWNERS.map((o) => ({ ...o, role: 'owner', name: `Owner ${o.id}` })), ...TUTORS.map((t) => ({ ...t, role: 'employee', isTutor: true }))
    ];
    for (const { id, pin, role, name, isTutor = false } of people) {
      await db.doc(`pins/${pin}`).set({ userId: id });
      await db.doc(`users/${id}`).set({ isActive: true, role, name, isTutor });
    }
    await db.doc('settings/appSettings').set({ timezone: ZONE });
    await db.doc('secureSettings/appSettings').set({ resendApiKey: 're_test' });
    for (const t of TUTORS) await call('loginWithPin', { pin: t.pin, deviceId: t.deviceId });
    await db.doc('students/ava').set({ name: 'Ava Lee', isActive: true });
  };

  // What is on the screens right now, so steps act on things that exist.
  const look = async () => {
    const [entries, leads, events, rooms, blocks, students, deleted] = await Promise.all(
      ['timeEntries', 'leads', 'calendarEvents', 'roomReservations', 'roomBlockRules', 'students', 'deletedTimeEntries'].map(all)
    );
    return { entries, leads, events: events.filter((event) => !event.isCanceled), rooms, blocks, students, deleted, people: await all('users') };
  };

  const step = (rng, now) => {
    const adminPin = rng.pick(OWNERS).pin;
    const tutor = rng.pick(TUTORS);
    const entry = now.entries.length ? rng.pick(now.entries) : null;
    const lead = now.leads.length ? rng.pick(now.leads) : null;
    const event = now.events.length ? rng.pick(now.events) : null;
    const date = day(rng.int(1, 4)).toFormat('yyyy-MM-dd');
    const hour = rng.int(9, 13);
    const roomId = rng.pick(['big', 'room5']);
    const at = `${date}T${String(hour).padStart(2, '0')}:00`;
    const booking = lead && { adminPin, leadId: lead.id, scheduledTutor: tutor.name, scheduledTutorId: tutor.id, scheduledAt: at };
    const past = () => {
      const start = day(-rng.int(0, 2)).startOf('day').plus({ hours: rng.int(0, 20), minutes: rng.int(0, 59) });
      return { clockIn: start.toUTC().toISO(), clockOut: start.plus({ minutes: rng.int(5, 240) }).toUTC().toISO() };
    };
    const names = [['Ava', 'Lee'], ['Ben', 'Lee'], ['Cy', 'Ro']];
    const [firstName, lastName] = rng.pick(names);
    const student = rng.pick(now.students);
    const options = [
      ['clockIn', { employeeId: tutor.id, employeeName: tutor.name, deviceId: tutor.deviceId, type: 'teaching' }],
      ['clockIn', { employeeId: tutor.id, employeeName: tutor.name, deviceId: tutor.deviceId, type: 'tutoring', studentId: 'ava', studentName: 'Ava Lee' }],
      ['createManualEntry', { adminPin, employeeId: tutor.id, employeeName: tutor.name, type: 'admin', ...past() }],
      ['createLead', { adminPin, contactName: 'Pat', contactEmail: `pat${rng.int(1, 3)}@example.com`, contactPhone: '831', studentName: `${firstName} ${lastName}` }],
      ['createCalendarEvent', { adminPin, title: 'Meeting', startDate: date, startHour: hour, durationMinutes: 60 * rng.int(1, 2) }],
      ['reserveRoomSlot', { roomId, date, startHour: hour, pin: tutor.pin }],
      ['createRoomBlockRule', { adminPin, roomId, title: 'Busy', startHour: hour, endHour: hour + rng.int(1, 2), recurrenceType: rng.pick(['once', 'daily']), startDate: date, endDate: date }],
      ['addStudent', { pin: tutor.pin, adminPin, firstName, lastName }],
      ['renameStudent', { adminPin, studentId: student.id, firstName, lastName }],
      [student.isActive ? 'archiveStudent' : 'reactivateStudent', { adminPin, studentId: student.id }]
    ];
    const person = rng.pick(now.people);
    const nextWeek = `DTSTART:${date.replaceAll('-', '')}T000000Z\nRRULE:FREQ=WEEKLY;COUNT=4`;
    options.push(
      ['loginWithPin', { pin: tutor.pin, deviceId: tutor.deviceId }], ['loginWithPin', { pin: tutor.pin, deviceId: tutor.deviceId }],
      ['createCalendarEvent', { adminPin, title: 'Club', startDate: date, startHour: hour, durationMinutes: 60, rrule: nextWeek }],
      ['syncRoomBlockInstancesDaily', null], ['syncCalendarEventSeriesDaily', null], ['autoClockOutTimeEntries', null],
      [person.isActive ? 'deactivateAccount' : 'reactivateAccount', { adminPin, userId: person.id }], ['reactivateAccount', { adminPin, userId: tutor.id }],
      ['updateAccountName', { adminPin, accountId: tutor.id, name: rng.pick(['Sam Tutor', 'Tess Tutor', 'Robin']) }],
      // Only ever swaps somebody onto the spare PIN and back.
      ['resetUserPin', { adminPin, userId: tutor.id, newPin: rng.pick([tutor.pin, '7777']) }],
      ['createAccount', { name: rng.pick(['Robin', 'Sam Tutor']), pin: rng.pick(['7777', '8888']), deviceId: 'd9' }]
    );
    const open = now.entries.find((e) => e.employeeId === tutor.id && !e.clockOut);
    if (open) options.push(['clockOut', { entryId: open.id, deviceId: tutor.deviceId }], ['clockOut', { entryId: open.id, deviceId: tutor.deviceId }]);
    if (entry) {
      options.push(['editTimeEntry', { adminPin, entryId: entry.id, comment: 'fix', updates: past() }]);
      options.push(['editTimeEntry', { adminPin, entryId: entry.id, comment: 'fix', updates: { clockOut: new Date().toISOString() } }]);
      options.push(['deleteTimeEntry', { adminPin, entryId: entry.id, reason: 'wrong' }]);
    }
    // More than once, because most are refused: those hours are often taken again.
    for (const { id } of now.deleted.slice(0, 4)) options.push(['restoreTimeEntry', { adminPin, entryId: id }]);
    if (lead) {
      options.push(
        ['sendWaiverEmail', { adminPin, leadId: lead.id }], ['confirmLeadScheduling', booking], ['markLeadScheduled', booking],
        ['markLeadTourScheduled', { adminPin, leadId: lead.id, tourAt: at }], ['markLeadLost', { adminPin, leadId: lead.id }],
        ['reactivateLead', { adminPin, leadId: lead.id }]
      );
    }
    if (event) {
      options.push(
        ['reserveEventRoomSlot', { pin: tutor.pin, eventId: event.id, roomId, date, startHour: hour, endHour: hour + 1 }],
        ['updateCalendarEvent', { adminPin, eventId: event.id, scope: 'occurrence', startHour: hour }],
        ['deleteCalendarEvent', { adminPin, eventId: event.id, scope: 'occurrence' }],
        ['updateCalendarEvent', { adminPin, eventId: event.id, scope: 'series', startHour: hour, title: rng.pick(['Club', 'Chess']) }],
        ['deleteCalendarEvent', { adminPin, eventId: event.id, scope: 'series' }]
      );
    }
    if (now.rooms.length) options.push(['cancelRoomReservation', { pin: adminPin, bookingId: rng.pick(now.rooms).id }]);
    if (now.blocks.length) options.push(['deleteRoomBlockRule', { adminPin, ruleId: rng.pick(now.blocks).id }]);
    return rng.pick(options);
  };

  // Everything that has to be true of the saved data, whatever was pressed.
  const problems = async () => {
    const found = [];
    const check = (ok, text) => { if (!ok) found.push(text); };
    const { entries, leads, rooms, blocks, students, deleted } = await look();
    for (const { id } of deleted) check(!entries.some((e) => e.id === id), `${id} is deleted and still there`);
    const [events, sessions, blockHours] = await Promise.all(['calendarEvents', 'sessions', 'roomBlockInstances'].map(all));

    const [people, pins, series] = await Promise.all(['users', 'pins', 'calendarEventSeries'].map(all));
    check(people.some((p) => p.role === 'owner' && p.isActive), 'nobody is left in charge');
    const working = people.filter((p) => p.isActive).map((p) => p.name.toLowerCase());
    check(new Set(working).size === working.length, `two people share a name: ${working.sort().join(', ')}`);
    for (const p of people) check(pins.filter((pin) => pin.userId === p.id).length === 1, `${p.id} has ${pins.filter((pin) => pin.userId === p.id).length} PINs`);
    for (const p of pins) check(people.some((person) => person.id === p.userId), `PIN of nobody: ${p.userId}`);
    for (const e of entries) {
      check(e.clockOut || people.find((p) => p.id === e.employeeId).isActive, `${e.employeeId} is turned off and still clocked in`);
    }
    for (const event of events.filter((e) => e.seriesId && !e.isCanceled && e.start > new Date().toISOString())) {
      const from = series.find((item) => item.id === event.seriesId);
      check(from.isActive, `event ${event.id} is from a deleted repeating event`);
      if (!event.isOverride && from.isActive) {
        check(event.title === from.title && DateTime.fromISO(event.start, { zone: ZONE }).hour === from.startHour, `event ${event.id} doesn't match its repeating event`);
      }
    }

    for (const { id } of TUTORS) {
      const mine = entries.filter((e) => e.employeeId === id).sort((a, b) => Date.parse(a.clockIn) - Date.parse(b.clockIn));
      const open = mine.filter((e) => !e.clockOut);
      const session = sessions.find((s) => s.id === id);
      check(session.status !== 'active' || people.find((p) => p.id === id).isActive, `${id} is turned off and still signed in`);
      check(open.length <= 1, `${id} is clocked in ${open.length} times`);
      check((session.activeEntryId || null) === (open[0]?.id || null), `${id}'s screen says ${session.activeEntryId}, the open shift is ${open[0]?.id}`);
      mine.forEach((e, i) => {
        if (mine[i + 1]) check(e.clockOut && Date.parse(e.clockOut) <= Date.parse(mine[i + 1].clockIn), `${id} has overlapping hours ${e.id} ${mine[i + 1].id}`);
        if (e.clockOut) check(e.totalHours === entryHours(e.clockIn, e.clockOut, e.type).totalHours, `${e.id} shows ${e.totalHours} hours`);
      });
    }

    const live = new Map(events.filter((e) => !e.isCanceled).map((e) => [e.id, e]));
    for (const room of rooms) {
      check(!blockHours.some((b) => b.roomId === room.roomId && b.date === room.date && b.startHour === room.startHour), `${room.id} is booked and blocked`);
      if (room.calendarEventId) {
        check((live.get(room.calendarEventId)?.roomReservationIds || []).includes(room.id), `${room.id} is held for an event that doesn't have it`);
      }
    }
    for (const event of events) {
      check(Boolean(event.roomId) === Boolean(event.roomReservationIds?.length), `event ${event.id} half has a room`);
      for (const id of event.roomReservationIds || []) check(rooms.some((r) => r.id === id), `event ${event.id} says it has room ${id}, which is free`);
    }
    for (const hour of blockHours) check(blocks.some((b) => b.id === hour.ruleId), `${hour.id} is blocked by nothing`);

    for (const lead of leads) {
      const event = live.get(`lead_${lead.id}`);
      const planned = { scheduled: lead.scheduledAt, tour_scheduled: lead.tourAt }[lead.status];
      check(Boolean(event) === Boolean(planned), `a ${lead.status} lead ${event ? 'is' : 'is not'} on the calendar`);
      if (event && planned) {
        check(DateTime.fromISO(event.start).toMillis() === DateTime.fromISO(planned, { zone: ZONE }).toMillis(), `lead ${lead.id}: calendar ${event.start}, lead ${planned}`);
      }
      check(students.some((s) => s.id === lead.linkedStudentId), `lead ${lead.id} has no student`);
    }

    const active = students.filter((s) => s.isActive).map((s) => s.name.toLowerCase());
    check(new Set(active).size === active.length, `two active students share a name: ${active.sort().join(', ')}`);
    return found;
  };

  test(`${ROUNDS} random days with everybody pressing at once leave the data right`, async () => {
    const counts = {};
    for (let round = 0; round < ROUNDS; round += 1) {
      const seedNumber = FIRST_SEED + round;
      const rng = makeRng(seedNumber);
      failEmail = () => rng.chance(0.15);
      await seed();
      const log = [];
      for (let i = 0; i < STEPS; i += 1) {
        const now = await look();
        const steps = Array.from({ length: rng.int(1, 4) }, () => step(rng, now));
        // Often two people press the same thing, or things about one record.
        if (rng.chance(0.3)) steps.push(steps[0]);
        const results = await Promise.allSettled(steps.map(([name, data]) => call(name, data)));
        results.forEach((result, n) => {
          const [name] = steps[n];
          const key = result.status === 'fulfilled' ? 'ok' : 'refused';
          counts[name] = counts[name] || { ok: 0, refused: 0 };
          counts[name][key] += 1;
          log.push(`${i}: ${name} ${key}${result.reason ? ` (${result.reason.message})` : ''}`);
          // A refusal is fine. A crash isn't.
          // The emulator gives up on a busy record with one of these.
          const busy = result.reason?.code === 10 || /Transaction is invalid or closed/.test(result.reason?.message);
          const crash = result.reason && typeof result.reason.code !== 'string' && !busy;
          assert.ok(!crash, `seed ${seedNumber}: ${name} crashed: ${result.reason?.stack}`);
        });
        const found = await problems();
        assert.deepEqual(found, [], `seed ${seedNumber}, step ${i}:\n${log.slice(-12).join('\n')}`);
      }
    }
    for (const [name, { ok }] of Object.entries(counts)) assert.ok(ok > 0 || ROUNDS < 5, `${name} never worked, so it wasn't tested`);
    console.log('SIM', JSON.stringify(counts));
  });
}
