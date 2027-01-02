'use strict';

// A lead that is lost and comes back, things that change while an email is
// going out, and what the emails about a booking say.

const test = require('node:test');
const assert = require('node:assert/strict');
const { DateTime } = require('luxon');
const { EMULATOR, db, clearDatabase } = require('./helpers');

if (!EMULATOR) {
  test('lead edge tests (skipped: Firestore emulator not running)', { skip: 'run via npm run test:integration' }, () => {});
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

  let ipCounter = 0;
  const raw = () => {
    ipCounter += 1;
    return { ip: `10.88.${Math.floor(ipCounter / 250)}.${ipCounter % 250}`, headers: {} };
  };
  const call = (name, data) => fns[name].run({ data, rawRequest: raw() });
  const read = async (path) => (await db.doc(path).get()).data();

  const emails = [];
  let onEmail = null;
  const realFetch = globalThis.fetch;
  test.before(() => {
    globalThis.fetch = async (url, options = {}) => {
      const href = String(url?.url || url);
      if (href.includes(process.env.FIRESTORE_EMULATOR_HOST)) return realFetch(url, options);
      const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
      if (href.startsWith('https://api.resend.com/emails')) {
        if (options.method === 'POST') {
          if (onEmail && await onEmail() === false) return json({ message: 'down' }, 500);
          emails.push(JSON.parse(options.body));
        }
        return json({ id: 'email-1', last_event: 'delivered' });
      }
      throw new Error(`blocked in tests: ${href}`);
    };
  });
  test.after(() => { globalThis.fetch = realFetch; });

  const seed = async () => {
    await clearDatabase();
    emails.length = 0;
    onEmail = null;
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

  const LEAD = { contactName: 'Pat Lee', contactEmail: 'pat@example.com', contactPhone: '831-555-0100', studentName: 'Ava Lee' };
  const newLead = async () => (await call('createLead', owner(LEAD))).id;
  const lead = (id) => read(`leads/${id}`);
  const daysAgo = (n) => DateTime.utc().minus({ days: n }).toISO();
  const at = `${DateTime.now().setZone(ZONE).plus({ days: 7 }).toFormat('yyyy-MM-dd')}T15:30`;
  const booking = (leadId) => owner({ leadId, scheduledTutor: 'Sam Tutor', scheduledTutorId: 'sam_tutor', scheduledAt: at });

  test('a family that was lost and comes back is not canceled by the old booking\'s clock', async () => {
    await seed();
    for (const again of ['confirmLeadScheduling', 'markLeadScheduled']) {
      const id = await newLead();
      await call('confirmLeadScheduling', booking(id));
      await db.doc(`leads/${id}`).update({ confirmedAt: daysAgo(9), cancelReminderSentAt: daysAgo(8) });
      await call('markLeadLost', owner({ leadId: id }));
      await call('reactivateLead', owner({ leadId: id }));
      if (again === 'markLeadScheduled') await call('sendWaiverEmail', owner({ leadId: id }));
      await call(again, booking(id));
      emails.length = 0;
      await fns.sendConfirmedSessionEscalation.run({});
      assert.equal((await lead(id)).status, 'scheduled', again);
      assert.deepEqual(emails.map((email) => email.subject), []);
    }
  });

  test('a second booking whose email fails can be sent again', async () => {
    await seed();
    const id = await newLead();
    await call('confirmLeadScheduling', booking(id));
    await call('markLeadLost', owner({ leadId: id }));
    await call('reactivateLead', owner({ leadId: id }));
    onEmail = () => false;
    await assert.rejects(call('confirmLeadScheduling', booking(id)));
    onEmail = null;
    emails.length = 0;
    await call('confirmLeadScheduling', booking(id));
    assert.match(emails[0].subject, /You're booked/);
  });

  test('marking a family lost while their waiver email is failing keeps them lost', async () => {
    await seed();
    const id = await newLead();
    onEmail = async () => {
      onEmail = null;
      await call('markLeadLost', owner({ leadId: id }));
      return false;
    };
    await assert.rejects(call('sendWaiverEmail', owner({ leadId: id })));
    assert.equal((await lead(id)).status, 'lost');
  });

  test('the office email about a first session says the time the way a person would', async () => {
    await seed();
    await db.doc('settings/appSettings').set({ leadNotifyEmail: 'office@example.com' }, { merge: true });
    const id = await newLead();
    await call('sendWaiverEmail', owner({ leadId: id }));
    await call('markLeadScheduled', booking(id));
    const email = emails.find((item) => item.subject.startsWith('First session'));
    assert.ok(!email.html.includes(at), 'shows a raw computer time');
    assert.match(email.html, /at 3:30/);
  });

  test('waiver reminders carry the link to sign', async () => {
    await seed();
    const waiting = await newLead();
    await call('sendWaiverEmail', owner({ leadId: waiting }));
    await db.doc(`leads/${waiting}`).update({ waiverSentAt: daysAgo(2) });
    const booked = (await call('createLead', owner({ ...LEAD, studentName: 'Ben Lee' }))).id;
    await call('confirmLeadScheduling', booking(booked));
    await db.doc(`leads/${booked}`).update({ confirmedAt: daysAgo(2) });
    emails.length = 0;
    await fns.sendLeadWaiverReminders.run({});
    await fns.sendConfirmedSessionEscalation.run({});
    assert.equal(emails.length, 2);
    for (const [index, id] of [waiting, booked].entries()) {
      assert.ok(emails[index].html.includes(`/sign-waiver?token=${(await lead(id)).waiverSignToken}`), emails[index].subject);
    }
  });

  // --- which student a lead or sign-up is filed under ----------------------

  const student = (id, name, more = {}) => db.doc(`students/${id}`).set({
    name, isActive: true, hasSignedWaiver: false, createdAt: daysAgo(30), ...more
  });

  test('a new lead is never filed under a student who was renamed, and finds one by their current name', async () => {
    await seed();
    await student('ava-lee', 'Cara Diaz');
    const ava = await lead(await newLead());
    assert.notEqual(ava.linkedStudentId, 'ava-lee', 'Ava\'s waiver would be signed for Cara');
    assert.equal((await read(`students/${ava.linkedStudentId}`)).name, 'Ava Lee');
    const cara = await call('createLead', owner({ ...LEAD, studentName: 'cara diaz' }));
    assert.equal(cara.linkedStudentId, 'ava-lee');
  });

  const signUp = async (studentName) => {
    await db.doc('registrationRequests/req1').set({
      status: 'new', email: 'pat@example.com', normalizedEmail: 'pat@example.com', contactName: 'Pat Lee', contactPhone: '',
      studentName, classIds: [], reason: 'unknown_email', createdAt: daysAgo(1), staffNotifiedAt: null
    });
  };

  test('turning a sign-up into a lead twice at once makes one lead', async () => {
    await seed();
    await signUp('Ava Lee');
    const convert = (pin) => call('resolveRegistrationRequest', { adminPin: pin, requestId: 'req1', action: 'convert' });
    const results = await Promise.allSettled([convert(OWNER_PIN), convert(OWNER2_PIN)]);
    assert.equal(results.filter((result) => result.status === 'fulfilled').length, 1);
    assert.equal((await db.collection('leads').get()).size, 1);
    assert.equal((await read('registrationRequests/req1')).status, 'converted');
  });

  test('a sign-up typed in small letters still asks which student on file it is', async () => {
    await seed();
    await student('ava-lee', 'Ava Lee');
    await db.doc('families/pat@example.com').set({ contactName: 'Pat Lee', knownStudentIds: [] });
    await signUp('ava  lee');
    const preview = await call('resolveRegistrationRequest', owner({ requestId: 'req1', action: 'approve', dryRun: true }));
    assert.equal(preview.needsStudentChoice, true);
    await assert.rejects(call('resolveRegistrationRequest', owner({ requestId: 'req1', action: 'approve' })), /already on file/);
    assert.equal((await db.collection('students').get()).size, 1);
  });

  test('a sign-up whose approval died half way can still be handled', async () => {
    await seed();
    for (const [action, end] of [['dismiss', 'dismissed'], ['convert', 'converted']]) {
      await signUp('Ava Lee');
      await db.doc('registrationRequests/req1').update({ status: 'processing', claimedAt: daysAgo(1) });
      assert.equal((await call('listRegistrationRequests', owner())).requests.length, 1);
      await call('resolveRegistrationRequest', owner({ requestId: 'req1', action }));
      assert.equal((await read('registrationRequests/req1')).status, end);
    }
  });

  test('signing up a second time keeps every class asked for', async () => {
    await seed();
    const classIds = Array.from({ length: 7 }, (_, index) => `class${index}`);
    const send = (ids) => call('submitRegistration', { email: 'pat@example.com', contactName: 'Pat Lee', studentName: 'Ava Lee', classIds: ids });
    await send(classIds.slice(0, 5));
    await send(classIds.slice(5));
    const [request] = (await db.collection('registrationRequests').get()).docs;
    assert.deepEqual(request.data().classIds, classIds);
  });

  test('a booking whose email fails is still on the calendar, and keeps its room when the email is sent again', async () => {
    await seed();
    const id = await newLead();
    onEmail = () => false;
    await assert.rejects(call('confirmLeadScheduling', booking(id)));
    assert.equal((await lead(id)).status, 'scheduled');
    assert.equal((await read(`calendarEvents/lead_${id}`)).isCanceled, false);
    const [date, time] = at.split('T');
    const hour = Number(time.slice(0, 2));
    await call('reserveEventRoomSlot', { pin: OWNER_PIN, eventId: `lead_${id}`, roomId: 'big', date, startHour: hour, endHour: hour + 1 });
    onEmail = null;
    await call('confirmLeadScheduling', booking(id));
    assert.equal((await read(`calendarEvents/lead_${id}`)).roomId, 'big');
    await call('markLeadLost', owner({ leadId: id }));
    assert.equal((await read(`calendarEvents/lead_${id}`)).isCanceled, true);
    assert.equal((await db.collection('roomReservations').get()).size, 0);
  });
}
