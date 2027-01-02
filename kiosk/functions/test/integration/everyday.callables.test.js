'use strict';

// Everyday kiosk actions that had no server test: accounts, PINs, leads,
// rooms, the calendar and settings keys, plus two people doing the same thing
// at the same moment. Email and QuickBooks are stood in for, never called.

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const { DateTime } = require('luxon');
const { EMULATOR, db, clearDatabase } = require('./helpers');

if (!EMULATOR) {
  test('everyday callable tests (skipped: Firestore emulator not running)', { skip: 'run via npm run test:integration' }, () => {});
} else {
  process.env.GCLOUD_PROJECT = 'demo-kairos';
  process.env.QUICKBOOKS_TOKEN_ENCRYPTION_KEY = 'test-secret-key';
  process.env.TEST_WAIVER_STEPS = 'on'; // see waiverSteps.test.js for the pause
  const fns = require('../../index.js');

  const ZONE = 'America/Los_Angeles';
  const OWNER_PIN = '4321';
  const OWNER2_PIN = '8765';
  const SAM_PIN = '1234';
  const owner = (data = {}) => ({ adminPin: OWNER_PIN, ...data });
  const staff = (data = {}) => ({ pin: OWNER_PIN, ...data });

  let ipCounter = 0;
  const raw = () => {
    ipCounter += 1;
    return { ip: `10.88.${Math.floor(ipCounter / 250)}.${ipCounter % 250}`, headers: {} };
  };
  const call = (name, data) => fns[name].run({ data, rawRequest: raw() });
  const expectCode = (promise, code) => assert.rejects(promise, (error) => {
    assert.equal(error.code, code, `expected ${code}, got ${error.code}: ${error.message}`);
    return true;
  });
  const read = async (path) => (await db.doc(path).get()).data();
  const all = async (name) => (await db.collection(name).get()).docs.map((d) => ({ id: d.id, ...d.data() }));

  // One win, and the loser is told why instead of both going through.
  const settle = async (promises) => {
    const results = await Promise.allSettled(promises);
    return { won: results.filter((r) => r.status === 'fulfilled'), lost: results.filter((r) => r.status === 'rejected').map((r) => r.reason.code) };
  };

  // Stand-in for the outside world. Anything not stood in for fails.
  const emails = [];
  let emailDown = false;
  const realFetch = globalThis.fetch;
  test.before(() => {
    globalThis.fetch = async (url, options = {}) => {
      const href = String(url?.url || url);
      if (href.includes(process.env.FIRESTORE_EMULATOR_HOST)) return realFetch(url, options);
      const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
      if (href.startsWith('https://api.resend.com/emails')) {
        if (emailDown) return json({ message: 'down' }, 500);
        if (options.method === 'POST') emails.push(JSON.parse(options.body));
        return json({ id: 'email-1', last_event: 'delivered' });
      }
      if (href.includes('oauth2/v1/tokens')) return json({ access_token: 'access-abc', refresh_token: 'refresh-abc', expires_in: 3600 });
      throw new Error(`blocked in tests: ${href}`);
    };
  });
  test.after(() => { globalThis.fetch = realFetch; });

  const seed = async () => {
    await clearDatabase();
    emails.length = 0;
    emailDown = false;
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
  test.beforeEach(seed);

  const signIn = async (pin, userId) => {
    const deviceId = crypto.randomUUID();
    await call('loginWithPin', { pin, deviceId });
    return { ownerUserId: userId, deviceId };
  };
  const day = (days) => DateTime.now().setZone(ZONE).plus({ days }).toFormat('yyyy-MM-dd');
  const newLead = (extra = {}) => call('createLead', owner({
    contactName: 'Pat Parent', contactEmail: 'pat@example.com', contactPhone: '831-555-0100', studentName: 'Kid Parent', ...extra
  }));
  const leadId = async (extra) => {
    await newLead(extra);
    return (await call('listLeads', owner())).leads[0].id;
  };

  // --- accounts -----------------------------------------------------------

  test('turning an account off signs the person out and their PIN stops working; turning it on brings it back', async () => {
    const session = await signIn(SAM_PIN, 'sam_tutor');
    await call('deactivateAccount', owner({ userId: 'sam_tutor' }));
    assert.equal((await read('users/sam_tutor')).isActive, false);
    await expectCode(call('loginWithPin', { pin: SAM_PIN, deviceId: 'd' }), 'permission-denied');
    await expectCode(call('listCalendarEvents', { ...session, adminPin: '' }), 'invalid-argument');
    await call('reactivateAccount', owner({ userId: 'sam_tutor' }));
    await call('loginWithPin', { pin: SAM_PIN, deviceId: 'd' });
  });

  test('turning an account off closes an open shift right then, and marks it to be checked', async () => {
    const clockIn = new Date(Date.now() - 60000).toISOString();
    await db.doc('timeEntries/open1').set({ employeeId: 'sam_tutor', employeeName: 'Sam Tutor', type: 'admin', clockIn, clockOut: null, rate: 20 });
    await db.doc('sessions/sam_tutor').set({ status: 'active', activeEntryId: 'open1', activeEntryStartedAt: clockIn });
    await call('deactivateAccount', owner({ userId: 'sam_tutor' }));
    const entry = await read('timeEntries/open1');
    assert.ok(entry.clockOut, 'the shift was left running');
    assert.equal(entry.totalHours, 0.02);
    assert.equal(entry.isAutoClockOut, true);
    assert.equal((await read('sessions/sam_tutor')).activeEntryId, null);
  });

  test('an owner cannot turn off their own account, and two owners cannot turn each other off at once', async () => {
    await expectCode(call('deactivateAccount', owner({ userId: 'owner1' })), 'failed-precondition');
    const { won } = await settle([
      call('deactivateAccount', owner({ userId: 'owner2' })),
      call('deactivateAccount', { adminPin: OWNER2_PIN, userId: 'owner1' })
    ]);
    assert.equal(won.length, 1);
    const active = (await all('users')).filter((u) => u.role === 'owner' && u.isActive);
    assert.equal(active.length, 1, 'nobody is left who can run the kiosk');
  });

  test('turning an account back on is refused when someone active now has that name', async () => {
    await call('deactivateAccount', owner({ userId: 'sam_tutor' }));
    await db.doc('users/sam_tutor_2').set({ role: 'employee', isActive: true, name: 'sam  tutor'.replace('  ', ' ') });
    await expectCode(call('reactivateAccount', owner({ userId: 'sam_tutor' })), 'already-exists');
    assert.equal((await read('users/sam_tutor')).isActive, false);
  });

  test('changing a PIN: the new one works, the old one stops, and nobody can take one in use', async () => {
    await expectCode(call('resetUserPin', owner({ userId: 'sam_tutor', newPin: OWNER_PIN })), 'already-exists');
    for (const newPin of ['123', '12345', 'abcd', '']) {
      await expectCode(call('resetUserPin', owner({ userId: 'sam_tutor', newPin })), 'invalid-argument');
    }
    await call('resetUserPin', owner({ userId: 'sam_tutor', newPin: '5555' }));
    await call('loginWithPin', { pin: '5555', deviceId: 'd' });
    await expectCode(call('loginWithPin', { pin: SAM_PIN, deviceId: 'd' }), 'permission-denied');
  });

  test('two people given the same new PIN at once: only one gets it', async () => {
    const { won, lost } = await settle([
      call('resetUserPin', owner({ userId: 'sam_tutor', newPin: '7777' })),
      call('resetUserPin', owner({ userId: 'owner2', newPin: '7777' }))
    ]);
    assert.equal(won.length, 1);
    assert.deepEqual(lost, ['already-exists']);
  });

  test('the owner PIN check says yes to an owner only', async () => {
    assert.deepEqual(await call('verifyAdminPin', { pin: OWNER_PIN }), { valid: true });
    await expectCode(call('verifyAdminPin', { pin: SAM_PIN }), 'permission-denied');
    await expectCode(call('verifyAdminPin', { pin: '../users' }), 'permission-denied');
  });

  test('account name, email and tutor switch save, and bad ones are refused', async () => {
    await call('updateAccountName', owner({ accountId: 'sam_tutor', name: '  Samuel Tutor ' }));
    assert.equal((await read('users/sam_tutor')).name, 'Samuel Tutor');
    await expectCode(call('updateAccountName', owner({ accountId: 'sam_tutor', name: 'jackie owner' })), 'already-exists');
    for (const name of ['', '..', 'x'.repeat(101), 'a/b', '__x__']) {
      await expectCode(call('updateAccountName', owner({ accountId: 'sam_tutor', name })), 'invalid-argument');
    }
    await call('updateAccountEmail', owner({ userId: 'sam_tutor', email: 'sam@example.com' }));
    await expectCode(call('updateAccountEmail', owner({ userId: 'sam_tutor', email: 'sam' })), 'invalid-argument');
    assert.equal((await call('listAccountEmails', owner())).emails.sam_tutor, 'sam@example.com');
    assert.equal((await read('users/sam_tutor')).email, undefined, 'the email must not be on the public record');
    await call('updateAccountEmail', owner({ userId: 'sam_tutor', email: '' }));
    assert.equal((await call('listAccountEmails', owner())).emails.sam_tutor, null);
    await call('setTutorStatus', owner({ userId: 'sam_tutor', isTutor: false }));
    assert.equal((await read('users/sam_tutor')).isTutor, false);
  });

  test('tutor hours: the tutor or an owner can save them, and only for a tutor', async () => {
    const days = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];
    const week = Object.fromEntries(days.map((d) => [d, []]));
    const good = { employeeId: 'sam_tutor', weeklyAvailability: { ...week, mon: [15, 16] }, subjects: [] };
    const { deviceId } = await signIn(SAM_PIN, 'sam_tutor');
    await call('updateTutorAvailability', { ...good, deviceId });
    assert.deepEqual((await read('tutorAvailability/sam_tutor')).weeklyAvailability.mon, [15, 16]);
    await call('updateTutorAvailability', owner({ ...good, weeklyAvailability: week }));
    assert.deepEqual((await read('tutorAvailability/sam_tutor')).weeklyAvailability.mon, []);
    await expectCode(call('updateTutorAvailability', owner({ ...good, weeklyAvailability: { ...week, mon: [3] } })), 'invalid-argument');
    await expectCode(call('updateTutorAvailability', owner({ ...good, employeeId: 'owner2' })), 'failed-precondition');
  });

  // --- leads --------------------------------------------------------------

  test('a tour goes on the calendar at the right local time; a date that is not a date is refused', async () => {
    const id = await leadId();
    await expectCode(call('markLeadTourScheduled', owner({ leadId: id, tourAt: 'next tuesday' })), 'invalid-argument');
    assert.equal((await read(`leads/${id}`)).status, 'new');
    await call('markLeadTourScheduled', owner({ leadId: id, tourAt: `${day(3)}T15:00` }));
    assert.equal((await read(`leads/${id}`)).status, 'tour_scheduled');
    const event = await read(`calendarEvents/lead_${id}`);
    assert.equal(event.title, 'Tour: Kid Parent');
    assert.equal(DateTime.fromISO(event.start, { zone: ZONE }).toFormat("yyyy-MM-dd'T'HH:mm"), `${day(3)}T15:00`);
    await expectCode(call('markLeadTourScheduled', owner({ leadId: id, tourAt: `${day(4)}T15:00` })), 'failed-precondition');
  });

  test('scheduling a first session also refuses a date that is not a date', async () => {
    const id = await leadId();
    await expectCode(call('confirmLeadScheduling', owner({ leadId: id, scheduledTutor: 'Sam Tutor', scheduledAt: 'soon' })), 'invalid-argument');
    await db.doc(`leads/${id}`).update({ status: 'waiver_sent' });
    await expectCode(call('markLeadScheduled', owner({ leadId: id, scheduledTutor: 'Sam Tutor', scheduledAt: 'soon' })), 'invalid-argument');
    assert.equal((await read(`leads/${id}`)).status, 'waiver_sent');
  });

  test('fixing a lead\'s details saves, and the calendar shows the new name', async () => {
    const id = await leadId();
    await call('markLeadTourScheduled', owner({ leadId: id, tourAt: `${day(3)}T15:00` }));
    const details = { leadId: id, contactName: 'Pat P', contactEmail: 'new@example.com', contactPhone: '', studentName: 'Kiddo Parent' };
    await call('updateLead', owner(details));
    const lead = await read(`leads/${id}`);
    assert.equal(lead.contactEmail, 'new@example.com');
    assert.equal(lead.studentName, 'Kiddo Parent');
    assert.equal((await read(`calendarEvents/lead_${id}`)).title, 'Tour: Kiddo Parent');
    await expectCode(call('updateLead', owner({ ...details, contactEmail: 'nope' })), 'invalid-argument');
    await expectCode(call('updateLead', owner({ ...details, leadId: 'gone' })), 'not-found');
  });

  test('marking a lead lost takes its tour off the calendar and frees the room; only a lost lead can come back', async () => {
    const id = await leadId();
    await expectCode(call('reactivateLead', owner({ leadId: id })), 'failed-precondition');
    await call('markLeadTourScheduled', owner({ leadId: id, tourAt: `${day(3)}T15:00` }));
    await call('reserveEventRoomSlot', staff({ eventId: `lead_${id}`, roomId: 'big', date: day(3), startHour: 15, endHour: 16 }));
    await call('markLeadLost', owner({ leadId: id }));
    assert.equal((await read(`leads/${id}`)).status, 'lost');
    assert.deepEqual(await all('roomReservations'), []);
    assert.deepEqual((await call('listCalendarEvents', { pin: OWNER_PIN })).events, []);
    await call('reactivateLead', owner({ leadId: id }));
    assert.equal((await read(`leads/${id}`)).status, 'new');
  });

  test('waiver email: sent once with a working link, and a failed send puts the lead back', async () => {
    const id = await leadId();
    emails.length = 0;
    await db.doc(`leads/${id}`).update({ status: 'new', waiverSignToken: null });
    emailDown = true;
    await assert.rejects(call('sendWaiverEmail', owner({ leadId: id })));
    assert.equal((await read(`leads/${id}`)).status, 'new');
    emailDown = false;
    const results = await Promise.all([call('sendWaiverEmail', owner({ leadId: id })), call('sendWaiverEmail', owner({ leadId: id }))]);
    const sent = results.filter((r) => r.emailSent).length;
    assert.equal(emails.length, sent);
    const lead = await read(`leads/${id}`);
    assert.equal(lead.status, 'waiver_sent');
    assert.ok(emails.at(-1).html.includes(lead.waiverSignToken), 'the last email must carry the live link');
    assert.deepEqual(emails[0].to, ['pat@example.com']);
  });

  test('waiver reminders: nothing early, one at a time, then the lead is marked lost', async () => {
    const id = await leadId();
    const hoursAgo = (h) => DateTime.utc().minus({ hours: h }).toISO();
    await db.doc(`leads/${id}`).update({ status: 'waiver_sent', waiverSentAt: hoursAgo(1), reminderCount: 0, lastReminderAt: null, waiverSigned: false });
    emails.length = 0;
    await fns.sendLeadWaiverReminders.run({});
    assert.equal(emails.length, 0);
    let rounds = 0;
    while ((await read(`leads/${id}`)).status === 'waiver_sent' && rounds < 6) {
      rounds += 1;
      await db.doc(`leads/${id}`).update({ waiverSentAt: hoursAgo(25), ...(rounds > 1 ? { lastReminderAt: hoursAgo(25) } : {}) });
      await fns.sendLeadWaiverReminders.run({});
      await fns.sendLeadWaiverReminders.run({}); // a second run right after must do nothing
      assert.ok(emails.length <= rounds);
    }
    assert.equal((await read(`leads/${id}`)).lostReason, 'no_waiver_response');
    assert.equal(emails.length, rounds - 1);
  });

  test('an unsigned confirmed session: one reminder after a day, canceled after two, never when signed', async () => {
    const id = await leadId();
    const hoursAgo = (h) => DateTime.utc().minus({ hours: h }).toISO();
    const scheduled = { status: 'scheduled', scheduledTutor: 'Sam Tutor', scheduledTutorEmail: 'sam@example.com', scheduledAt: `${day(5)}T15:00`, waiverSigned: false, cancelReminderSentAt: null };
    await db.doc(`leads/${id}`).update({ ...scheduled, confirmedAt: hoursAgo(25) });
    emails.length = 0;
    await fns.sendConfirmedSessionEscalation.run({});
    await fns.sendConfirmedSessionEscalation.run({});
    assert.equal(emails.length, 1);
    await db.doc(`leads/${id}`).update({ confirmedAt: hoursAgo(50), cancelReminderSentAt: hoursAgo(25), waiverSigned: true });
    await fns.sendConfirmedSessionEscalation.run({});
    assert.equal((await read(`leads/${id}`)).status, 'scheduled');
    await db.doc(`leads/${id}`).update({ waiverSigned: false });
    await fns.sendConfirmedSessionEscalation.run({});
    assert.equal((await read(`leads/${id}`)).status, 'canceled');
    assert.deepEqual(emails.slice(1).map((e) => e.to[0]).sort(), ['pat@example.com', 'sam@example.com']);
  });

  test('payment status: a note about paying another way shows, for staff, by family email', async () => {
    const id = await leadId();
    await expectCode(call('logAlternatePaymentMethod', owner({ leadId: id, note: ' ' })), 'invalid-argument');
    await expectCode(call('logAlternatePaymentMethod', owner({ leadId: id, note: 'x'.repeat(501) })), 'invalid-argument');
    await call('logAlternatePaymentMethod', owner({ leadId: id, note: 'Pays by check' }));
    const session = await signIn(SAM_PIN, 'sam_tutor');
    const { statuses } = await call('getFamilyPaymentStatus', { ...session, emails: ['PAT@example.com ', 'none@example.com'] });
    assert.equal(statuses['pat@example.com'].status, 'declined_note');
    assert.equal(statuses['pat@example.com'].declinedNote, 'Pays by check');
    assert.equal(statuses['none@example.com'].status, 'not_sent');
  });

  test('resending a card link: a failed email leaves the old answer in place', async () => {
    const id = await leadId();
    await call('logAlternatePaymentMethod', owner({ leadId: id, note: 'Pays by check' }));
    emailDown = true;
    await assert.rejects(call('resendPaymentMethodLink', owner({ leadId: id })));
    assert.equal((await read('families/pat@example.com')).paymentMethodStatus, 'declined_note');
    // QuickBooks isn't connected here, and the first try must not leave the
    // next one waiting on a customer nobody is creating.
    assert.equal((await read('families/pat@example.com')).customerCreationClaimedAt, null);
    emailDown = false;
    emails.length = 0;
    await call('resendPaymentMethodLink', owner({ leadId: id }));
    const family = await read('families/pat@example.com');
    assert.equal(family.paymentMethodStatus, 'sent');
    assert.ok(emails[0].html.includes(family.paymentLinkToken));
  });

  test('a card typed in over the phone that QuickBooks refuses does not say it is on file', async () => {
    const id = await leadId();
    await expectCode(call('attachPaymentMethodForLead', staff({ leadId: id, intuitToken: 't', paymentType: 'cash' })), 'invalid-argument');
    await assert.rejects(call('attachPaymentMethodForLead', staff({ leadId: id, intuitToken: 't', paymentType: 'card' })));
    const { statuses } = await call('getFamilyPaymentStatus', staff({ emails: ['pat@example.com'] }));
    assert.equal(statuses['pat@example.com'].status, 'not_sent');
    assert.ok(statuses['pat@example.com'].lastPaymentError);
  });

  test('waiver flags and downloads answer only for what was signed', async () => {
    await db.doc('studentWaivers/kid').set({ photoVideoConsent: false });
    const session = await signIn(SAM_PIN, 'sam_tutor');
    const { flags } = await call('getStudentWaiverFlags', { ...session, studentIds: ['kid', 'other'] });
    assert.deepEqual(flags, { kid: { photoVideoConsent: false } });
    await expectCode(call('getWaiverDownloadUrl', { ...session, studentId: 'other', docType: 'liability' }), 'not-found');
    await expectCode(call('getWaiverDownloadUrl', { ...session, studentId: 'kid', docType: 'liability' }), 'not-found');
    await expectCode(call('getWaiverDownloadUrl', { ...session, studentId: 'kid', docType: 'everything' }), 'invalid-argument');
    for (const studentIds of [['a/b'], ['..'], ['__x__']]) {
      await expectCode(call('getStudentWaiverFlags', { ...session, studentIds }), 'invalid-argument');
    }
  });

  // --- rooms --------------------------------------------------------------

  test('two people booking the same room and hour: one gets it, and only they or an owner can cancel it', async () => {
    const slot = { roomId: 'big', date: day(1), startHour: 10 };
    const { won, lost } = await settle([
      call('reserveRoomSlot', { ...slot, pin: SAM_PIN }),
      call('reserveRoomSlot', { ...slot, pin: OWNER2_PIN })
    ]);
    assert.equal(won.length, 1);
    assert.equal(lost.length, 1);
    assert.equal((await all('roomReservations')).length, 1);
    await call('cancelRoomReservation', { bookingId: won[0].value.bookingId, pin: OWNER_PIN });

    const { bookingId } = await call('reserveRoomSlot', { ...slot, pin: OWNER_PIN });
    await expectCode(call('cancelRoomReservation', { bookingId, pin: SAM_PIN }), 'permission-denied');
    await call('cancelRoomReservation', { bookingId, pin: OWNER_PIN });
    await expectCode(call('cancelRoomReservation', { bookingId, pin: OWNER_PIN }), 'not-found');
  });

  test('one person cannot hold two rooms in the same hour, even by tapping both at once', async () => {
    const slot = { date: day(1), startHour: 10, pin: SAM_PIN };
    const { won } = await settle([
      call('reserveRoomSlot', { ...slot, roomId: 'big' }),
      call('reserveRoomSlot', { ...slot, roomId: 'office' })
    ]);
    assert.equal(won.length, 1);
    assert.equal((await all('roomReservations')).length, 1);
  });

  test('a room block takes the hours, refuses booked ones, and deleting it gives them back', async () => {
    const rule = { roomId: 'big', title: 'Cleaning', startHour: 9, endHour: 11, recurrenceType: 'daily', startDate: day(1), endDate: day(3) };
    await call('reserveRoomSlot', { roomId: 'big', date: day(2), startHour: 10, pin: SAM_PIN });
    await assert.rejects(call('createRoomBlockRule', owner(rule)));
    assert.deepEqual(await all('roomBlockInstances'), []);
    assert.deepEqual(await all('roomBlockRules'), []);

    const { ruleId, createdInstances } = await call('createRoomBlockRule', owner({ ...rule, startHour: 12, endHour: 14 }));
    assert.equal(createdInstances, 6, '3 days of 2 hours');
    await assert.rejects(call('reserveRoomSlot', { roomId: 'big', date: day(2), startHour: 13, pin: SAM_PIN }));
    await fns.syncRoomBlockInstancesDaily.run({});
    assert.equal((await all('roomBlockInstances')).length, 6, 'the nightly job must not add past the end date');
    const { deletedInstances } = await call('deleteRoomBlockRule', owner({ ruleId }));
    assert.equal(deletedInstances, 6);
    await call('reserveRoomSlot', { roomId: 'big', date: day(2), startHour: 13, pin: SAM_PIN });
  });

  // --- calendar -----------------------------------------------------------

  const newEvent = (extra = {}) => call('createCalendarEvent', owner({ title: 'Staff meeting', startDate: day(2), startHour: 9, durationMinutes: 60, ...extra }));

  test('an event cannot be given a blank title', async () => {
    const { eventId } = await newEvent();
    await expectCode(call('updateCalendarEvent', owner({ eventId, scope: 'occurrence', title: '   ' })), 'invalid-argument');
    await call('updateCalendarEvent', owner({ eventId, scope: 'occurrence', title: 'Team lunch' }));
    assert.equal((await call('listCalendarEvents', { pin: OWNER_PIN })).events[0].title, 'Team lunch');
  });

  test('an event\'s room: one only, freed when the event moves or goes, and never for an event already deleted', async () => {
    const { eventId } = await newEvent();
    const room = { eventId, date: day(2), startHour: 9, endHour: 11 };
    const { won } = await settle([
      call('reserveEventRoomSlot', staff({ ...room, roomId: 'big' })),
      call('reserveEventRoomSlot', { pin: OWNER2_PIN, ...room, roomId: 'office' })
    ]);
    assert.equal(won.length, 1);
    const held = await all('roomReservations');
    assert.equal(held.length, 2, 'two hours of one room');
    await Promise.all(held.map(({ id }) => call('cancelRoomReservation', { bookingId: id, pin: OWNER_PIN })));
    assert.equal((await read(`calendarEvents/${eventId}`)).roomId, null);

    await call('reserveEventRoomSlot', staff({ ...room, roomId: 'big' }));
    const moved = await call('updateCalendarEvent', owner({ eventId, scope: 'occurrence', startHour: 14 }));
    assert.equal(moved.roomReleased, true);
    assert.deepEqual(await all('roomReservations'), []);

    await call('deleteCalendarEvent', owner({ eventId, scope: 'occurrence' }));
    await expectCode(call('reserveEventRoomSlot', staff({ ...room, roomId: 'big' })), 'failed-precondition');
    assert.deepEqual(await all('roomReservations'), []);
  });

  test('a repeating event: one deleted day stays deleted through edits and the nightly job, and the series can go', async () => {
    const rrule = `DTSTART:${day(1).replaceAll('-', '')}T000000Z\nRRULE:FREQ=DAILY;COUNT=5`;
    const { createdInstances } = await newEvent({ startDate: day(1), rrule });
    assert.equal(createdInstances, 5);
    const list = async () => (await call('listCalendarEvents', { pin: OWNER_PIN })).events.sort((a, b) => a.start.localeCompare(b.start));
    const [, second] = await list();
    await call('deleteCalendarEvent', owner({ eventId: second.id, scope: 'occurrence' }));
    await call('updateCalendarEvent', owner({ eventId: (await list())[0].id, scope: 'series', title: 'Huddle', startHour: 10 }));
    await fns.syncCalendarEventSeriesDaily.run({});
    const left = await list();
    assert.equal(left.length, 4);
    assert.ok(left.every((e) => e.title === 'Huddle' && DateTime.fromISO(e.start, { zone: ZONE }).hour === 10));
    await call('deleteCalendarEvent', owner({ eventId: left[0].id, scope: 'series' }));
    await fns.syncCalendarEventSeriesDaily.run({});
    assert.deepEqual(await list(), []);
  });

  // --- settings keys ------------------------------------------------------

  test('keys are saved where only the server can read them', async () => {
    await expectCode(call('updateResendApiKey', owner({ apiKey: ' ' })), 'invalid-argument');
    await expectCode(call('updateMailchimpApiKey', owner({ apiKey: 'nodatacenter' })), 'invalid-argument');
    await expectCode(call('updateQuickbooksCredentials', owner({ clientId: 'a' })), 'invalid-argument');
    await expectCode(call('updateResendApiKey', { adminPin: SAM_PIN, apiKey: 're_bad' }), 'permission-denied');
    await call('updateResendApiKey', owner({ apiKey: 're_new' }));
    await call('updateMailchimpApiKey', owner({ apiKey: 'abc-us12', audienceId: 'list1' }));
    await call('updateQuickbooksCredentials', owner({ clientId: 'qb-id', clientSecret: 'qb-secret' }));
    const open = JSON.stringify(await read('settings/appSettings'));
    for (const secret of ['re_new', 'abc-us12', 'qb-id', 'qb-secret']) assert.ok(!open.includes(secret), `${secret} is readable by anyone`);
    const secure = await read('secureSettings/appSettings');
    assert.equal(secure.mailchimpDatacenter, 'us12');
    assert.equal(secure.quickbooksClientId, 'qb-id');
  });

  test('connecting QuickBooks works once per link, and the saved keys are scrambled', async () => {
    await expectCode(call('getQuickbooksAuthUrl', owner()), 'failed-precondition');
    await call('updateQuickbooksCredentials', owner({ clientId: 'qb-id', clientSecret: 'qb-secret' }));
    const { url } = await call('getQuickbooksAuthUrl', owner());
    const state = new URL(url).searchParams.get('state');
    const visit = (query) => new Promise((resolve, reject) => {
      const res = { redirect: resolve, on: () => res, setHeader: () => res, getHeader: () => undefined };
      Promise.resolve(fns.quickbooksOAuthCallback({ query, method: 'GET', headers: {}, rawRequest: raw() }, res)).catch(reject);
    });
    assert.match(await visit({ code: 'c', realmId: '99', state: 'guess' }), /invalid_state/);
    assert.match(await visit({ code: 'c', realmId: '99', state }), /quickbooksConnected=true/);
    assert.match(await visit({ code: 'c', realmId: '99', state }), /invalid_state/);
    const secure = JSON.stringify(await read('secureSettings/appSettings'));
    assert.ok(!secure.includes('access-abc') && !secure.includes('refresh-abc'));
  });

  // --- two taps on the time clock -----------------------------------------

  test('tapping clock in twice at once opens one shift, and clocking out twice closes it once', async () => {
    const { deviceId } = await signIn(SAM_PIN, 'sam_tutor');
    const clockIn = { employeeId: 'sam_tutor', employeeName: 'Sam Tutor', deviceId, type: 'admin' };
    await settle([call('clockIn', clockIn), call('clockIn', clockIn)]);
    const open = await all('timeEntries');
    assert.equal(open.length, 1);
    const clockOut = { employeeId: 'sam_tutor', deviceId, entryId: open[0].id };
    await settle([call('clockOut', clockOut), call('clockOut', clockOut)]);
    const closed = await all('timeEntries');
    assert.equal(closed.length, 1);
    assert.ok(closed[0].clockOut);
  });
}
