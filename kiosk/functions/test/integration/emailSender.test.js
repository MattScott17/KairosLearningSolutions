'use strict';

// Who kiosk emails come from. Resend only delivers its own test address to the
// account owner, so families need mail from the Kairos domain.

const test = require('node:test');
const assert = require('node:assert/strict');
const { EMULATOR, db, clearDatabase } = require('./helpers');

if (!EMULATOR) {
  test('email sender tests (skipped: Firestore emulator not running)', { skip: 'run via npm run test:integration' }, () => {});
} else {
  process.env.GCLOUD_PROJECT = 'demo-kairos';
  const fns = require('../../index.js');
  const KAIROS = 'Kairos Learning Solutions <operations@kairoslearningsolutions.com>';
  const TEST_ADDRESS = 'Kairos Learning Solutions <onboarding@resend.dev>';

  let tried = [];
  let refuse = {};
  const realFetch = globalThis.fetch;
  test.before(() => {
    globalThis.fetch = async (url, options = {}) => {
      const href = String(url?.url || url);
      if (href.includes(process.env.FIRESTORE_EMULATOR_HOST)) return realFetch(url, options);
      const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
      if (options.method !== 'POST') return json({ id: 'e1', last_event: 'delivered' });
      const { from } = JSON.parse(options.body);
      tried.push(from);
      return refuse[from] ? json({ message: refuse[from][1] }, refuse[from][0]) : json({ id: 'e1' });
    };
  });
  test.after(() => { globalThis.fetch = realFetch; });
  test.beforeEach(async () => {
    await clearDatabase();
    tried = [];
    refuse = {};
    await db.doc('pins/4321').set({ userId: 'owner1' });
    await db.doc('users/owner1').set({ isActive: true, role: 'owner', name: 'Jackie Owner' });
    await db.doc('secureSettings/appSettings').set({ resendApiKey: 're_test' });
  });
  const send = () => fns.sendReportEmail.run({
    data: { adminPin: '4321', toEmail: 'pat@example.com', subject: 'Hi', htmlBody: '<p>Hi</p>' }, rawRequest: { ip: '10.94.0.1', headers: {} }
  });

  test('emails come from the Kairos address', async () => {
    await send();
    assert.deepEqual(tried, [KAIROS]);
  });

  test('a Resend account without the Kairos domain still sends from the test address, as before', async () => {
    refuse[KAIROS] = [403, 'The kairoslearningsolutions.com domain is not verified.'];
    await send();
    assert.deepEqual(tried, [KAIROS, TEST_ADDRESS]);
  });

  test('when neither address works, the error says the domain is the problem', async () => {
    refuse[KAIROS] = [403, 'The kairoslearningsolutions.com domain is not verified.'];
    refuse[TEST_ADDRESS] = [403, 'You can only send testing emails to your own email address.'];
    await assert.rejects(send(), /domain is not verified/);
  });

  test('any other refusal is not sent a second time', async () => {
    refuse[KAIROS] = [500, 'Something broke'];
    await assert.rejects(send(), /Something broke/);
    assert.deepEqual(tried, [KAIROS]);
  });
}
