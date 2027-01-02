'use strict';

// While kiosk emails don't reach families, nothing may happen to a family by
// itself over an unsigned waiver. Switched back on, everyone starts over.

const test = require('node:test');
const assert = require('node:assert/strict');
const { DateTime } = require('luxon');
const { EMULATOR, db, clearDatabase } = require('./helpers');

if (!EMULATOR) {
  test('waiver step tests (skipped: Firestore emulator not running)', { skip: 'run via npm run test:integration' }, () => {});
} else {
  process.env.GCLOUD_PROJECT = 'demo-kairos';
  const fns = require('../../index.js');
  const on = () => { process.env.TEST_WAIVER_STEPS = 'on'; };
  const off = () => { delete process.env.TEST_WAIVER_STEPS; };
  const hours = (n) => DateTime.utc().plus({ hours: n }).toISO();
  const run = async () => {
    await fns.sendLeadWaiverReminders.run({});
    await fns.sendConfirmedSessionEscalation.run({});
  };
  const pauseEnded = (hoursAgo) => db.doc('secureSettings/automaticWaiverSteps').set({ pausedUntil: hours(-hoursAgo) });

  let emails = [];
  const realFetch = globalThis.fetch;
  test.before(() => {
    globalThis.fetch = async (url, options = {}) => {
      if (String(url?.url || url).includes(process.env.FIRESTORE_EMULATOR_HOST)) return realFetch(url, options);
      if (options.method === 'POST') emails.push(JSON.parse(options.body));
      return new Response(JSON.stringify({ id: 'e1' }), { status: 200, headers: { 'content-type': 'application/json' } });
    };
  });
  test.after(() => { globalThis.fetch = realFetch; off(); });

  const person = { contactName: 'Pat Lee', contactEmail: 'pat@example.com', studentName: 'Ava Lee', waiverSigned: false };
  const LEADS = {
    // Both had every reminder and were next in line to be lost or canceled.
    waiting: { ...person, status: 'waiver_sent', waiverSentAt: hours(-900), reminderCount: 2, lastReminderAt: hours(-800) },
    booked: { ...person, status: 'scheduled', scheduledTutor: 'Sam', scheduledAt: '2099-03-04T15:30', confirmedAt: hours(-900), cancelReminderSentAt: hours(-800) },
    past: { ...person, status: 'scheduled', scheduledTutor: 'Sam', scheduledAt: '2026-01-05T15:30', confirmedAt: hours(-900), cancelReminderSentAt: hours(-800) }
  };
  test.beforeEach(async () => {
    await clearDatabase();
    emails = [];
    off();
    await db.doc('settings/appSettings').set({ timezone: 'America/Los_Angeles' });
    await db.doc('secureSettings/appSettings').set({ resendApiKey: 're_test' });
    await Promise.all(Object.entries(LEADS).map(([id, lead]) => db.doc(`leads/${id}`).set(lead)));
  });
  const lead = async (id) => (await db.doc(`leads/${id}`).get()).data();
  const statuses = async () => [(await lead('waiting')).status, (await lead('booked')).status, (await lead('past')).status];
  const WAITING = ['waiver_sent', 'scheduled', 'scheduled'];

  test('paused: no emails, nobody lost or canceled, and nothing counted', async () => {
    await run();
    await run();
    assert.equal(emails.length, 0);
    for (const [id, before] of Object.entries(LEADS)) assert.deepEqual(await lead(id), before);
  });

  test('switched back on: nobody is lost or canceled right away', async () => {
    await run();
    on();
    await run();
    assert.equal(emails.length, 0);
    assert.deepEqual(await statuses(), WAITING);
  });

  test('a day later each gets a first reminder again, once, and a session that already passed is left alone', async () => {
    await pauseEnded(25);
    on();
    await Promise.all([run(), run()]);
    await run();
    assert.equal(emails.length, 2);
    assert.deepEqual(await statuses(), WAITING);
    assert.equal((await lead('waiting')).reminderCount, 1);
  });

  test('after that the steps go on as they always did', async () => {
    await pauseEnded(200);
    on();
    await db.doc('leads/waiting').update({ reminderCount: 1, lastReminderAt: hours(-25) });
    await db.doc('leads/booked').update({ cancelReminderSentAt: hours(-25) });
    await run();
    assert.deepEqual(await statuses(), ['waiver_sent', 'canceled', 'scheduled']);
    assert.equal((await lead('waiting')).reminderCount, 2);
    await db.doc('leads/waiting').update({ lastReminderAt: hours(-25) });
    await run();
    assert.equal((await lead('waiting')).status, 'lost');
  });

  test('a reminder that fails to send is not counted', async () => {
    await pauseEnded(25);
    on();
    await db.doc('secureSettings/appSettings').delete();
    await run();
    for (const [id, before] of Object.entries(LEADS)) assert.deepEqual(await lead(id), before);
  });
}
