'use strict';

// What a family does from a link in an email: sign the waiver, add a card.
// Also the QuickBooks and Mailchimp calls behind them. The outside services and
// file storage are stood in for, never called.

const test = require('node:test');
const assert = require('node:assert/strict');
const { DateTime } = require('luxon');
const { EMULATOR, db, clearDatabase } = require('./helpers');

if (!EMULATOR) {
  test('family callable tests (skipped: Firestore emulator not running)', { skip: 'run via npm run test:integration' }, () => {});
} else {
  process.env.GCLOUD_PROJECT = 'demo-kairos';
  process.env.QUICKBOOKS_TOKEN_ENCRYPTION_KEY = 'test-secret-key';

  // Files land in this map instead of Firebase Storage.
  const files = new Map();
  const storagePath = require.resolve('firebase-admin/storage');
  require(storagePath);
  const realStorage = require.cache[storagePath].exports;
  require.cache[storagePath].exports = {
    ...realStorage,
    getStorage: () => ({ bucket: () => ({ file: (path) => ({
      save: async (buffer) => { files.set(path, buffer); },
      getSignedUrl: async () => [`https://files.test/${path}`]
    }) }) })
  };
  const fns = require('../../index.js');

  const OWNER_PIN = '4321';
  let ipCounter = 0;
  const raw = (ip) => {
    ipCounter += 1;
    return { ip: ip || `10.89.${Math.floor(ipCounter / 250)}.${ipCounter % 250}`, headers: {} };
  };
  const call = (name, data, ip) => fns[name].run({ data, rawRequest: raw(ip) });
  const owner = (data = {}) => ({ adminPin: OWNER_PIN, ...data });
  const expectCode = (promise, code) => assert.rejects(promise, (error) => {
    assert.equal(error.code, code, `expected ${code}, got ${error.code}: ${error.message}`);
    return true;
  });
  const read = async (path) => (await db.doc(path).get()).data();

  const emails = [];
  // A tiny QuickBooks: cards on file, and switches for what goes wrong.
  const qb = {};
  const mailchimp = [];
  let mailchimpDown = false;
  const realFetch = globalThis.fetch;
  test.before(() => {
    globalThis.fetch = async (url, options = {}) => {
      const href = String(url?.url || url);
      const method = options.method || 'GET';
      if (href.includes(process.env.FIRESTORE_EMULATOR_HOST)) return realFetch(url, options);
      const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
      if (href.startsWith('https://api.resend.com/emails')) {
        if (method === 'POST') emails.push(JSON.parse(options.body));
        return json({ id: 'email-1', last_event: 'delivered' });
      }
      if (href.includes('mailchimp.com')) {
        mailchimp.push({ href, body: JSON.parse(options.body) });
        return mailchimpDown ? json({}, 500) : json({});
      }
      if (href.includes('oauth2/v1/tokens')) {
        qb.tokenCalls += 1;
        return qb.revoked ? json({ error: 'invalid_grant' }, 400) : json({ access_token: `access-${qb.tokenCalls}`, refresh_token: `refresh-${qb.tokenCalls}`, expires_in: 3600 });
      }
      const payments = href.match(/\/quickbooks\/v4\/customers\/([^/]+)\/(cards|bank-accounts)(?:\/([^/?]+))?/);
      if (payments) {
        if (method === 'GET') return json([...qb.cards].map((id) => ({ id })));
        if (method === 'DELETE') { qb.cards.delete(payments[3]); return new Response(null, { status: 204 }); }
        if (qb.declines) return json({ errors: [{ message: 'declined' }] }, 400);
        const id = `card-${JSON.parse(options.body).token}`;
        qb.cards.add(id);
        return json({ id });
      }
      if (/\/v3\/company\/.*\/customer/.test(href) && method === 'POST') {
        qb.customers += 1;
        return json({ Customer: { Id: `cust-${qb.customers}` } });
      }
      throw new Error(`blocked in tests: ${method} ${href}`);
    };
  });
  test.after(() => {
    globalThis.fetch = realFetch;
    require.cache[storagePath].exports = realStorage;
  });

  const connectQuickbooks = async () => {
    await call('updateQuickbooksCredentials', owner({ clientId: 'qb-id', clientSecret: 'qb-secret' }));
    const { url } = await call('getQuickbooksAuthUrl', owner());
    await new Promise((resolve, reject) => {
      const res = { redirect: resolve, on: () => res, setHeader: () => res, getHeader: () => undefined };
      const query = { code: 'c', realmId: '99', state: new URL(url).searchParams.get('state') };
      Promise.resolve(fns.quickbooksOAuthCallback({ query, method: 'GET', headers: {}, rawRequest: raw() }, res)).catch(reject);
    });
  };

  test.beforeEach(async () => {
    await clearDatabase();
    files.clear();
    emails.length = 0;
    mailchimp.length = 0;
    mailchimpDown = false;
    Object.assign(qb, { cards: new Set(), declines: false, revoked: false, tokenCalls: 0, customers: 0 });
    await db.doc(`pins/${OWNER_PIN}`).set({ userId: 'owner1' });
    await db.doc('users/owner1').set({ role: 'owner', isActive: true, name: 'Jackie Owner' });
    await db.doc('settings/appSettings').set({ timezone: 'America/Los_Angeles', ownerEmail: 'boss@example.com' });
    await db.doc('secureSettings/appSettings').set({ resendApiKey: 're_test' });
  });

  const newLead = async (extra = {}) => {
    await call('createLead', owner({ contactName: 'Pat Parent', contactEmail: 'pat@example.com', contactPhone: '831-555-0100', studentName: 'Kid Muñoz', studentDob: '2015-01-02', ...extra }));
    const [lead] = (await db.collection('leads').get()).docs;
    return { id: lead.id, ...lead.data() };
  };

  // --- waiver ---------------------------------------------------------------

  const answers = { healthInsuranceCompany: 'Blue', healthInsurancePolicyNumber: 'P-1', emergencyPhone: '831-555-0111', photoVideoConsent: false, liabilitySignedName: 'Pat Parent', photoConsentSignedName: 'Pat Parent' };
  const sentWaiver = async () => {
    const { id } = await newLead();
    await db.doc(`leads/${id}`).update({ status: 'new' });
    await call('sendWaiverEmail', owner({ leadId: id }));
    emails.length = 0;
    return { id, ...(await read(`leads/${id}`)) };
  };

  test('a family opens the waiver link, signs once, and both papers are saved and emailed', async () => {
    const lead = await sentWaiver();
    const token = lead.waiverSignToken;
    const page = await call('getWaiverSigningContext', { token });
    assert.equal(page.status, 'ok');
    assert.equal(page.studentName, 'Kid Muñoz');

    // A double tap on Sign: one counts, the other is told it is done.
    const results = await Promise.allSettled([1, 2].map(() => call('signWaiverByToken', { token, ...answers })));
    assert.deepEqual(results.map((r) => r.status).sort(), ['fulfilled', 'rejected']);
    assert.equal(results.find((r) => r.status === 'rejected').reason.code, 'failed-precondition');

    assert.equal((await read(`leads/${lead.id}`)).waiverSigned, true);
    const waiver = await read(`studentWaivers/${lead.linkedStudentId}`);
    assert.equal(waiver.photoVideoConsent, false, 'saying no to photos must be saved as no');
    for (const path of [waiver.liabilityWaiverPdfPath, waiver.photoConsentPdfPath]) {
      assert.equal(files.get(path).subarray(0, 4).toString(), '%PDF');
    }
    assert.equal((await read(`students/${lead.linkedStudentId}`)).hasSignedWaiver, true);
    assert.deepEqual(emails.map((e) => e.to[0]).sort(), ['boss@example.com', 'pat@example.com']);
    assert.ok(emails.every((e) => e.attachments.length === 2));

    assert.equal((await call('getWaiverSigningContext', { token })).status, 'already_signed');
    const { url } = await call('getWaiverDownloadUrl', { pin: OWNER_PIN, studentId: lead.linkedStudentId, docType: 'liability' });
    assert.ok(url.endsWith(waiver.liabilityWaiverPdfPath));
  });

  test('a waiver cannot be half filled in, or signed from an old or made-up link', async () => {
    const lead = await sentWaiver();
    const token = lead.waiverSignToken;
    for (const field of Object.keys(answers)) {
      await expectCode(call('signWaiverByToken', { token, ...answers, [field]: undefined }), 'invalid-argument');
    }
    await expectCode(call('signWaiverByToken', { token, ...answers, photoVideoConsent: 'yes' }), 'invalid-argument');
    await expectCode(call('signWaiverByToken', { token, ...answers, healthInsuranceCompany: 'x'.repeat(201) }), 'invalid-argument');
    await expectCode(call('signWaiverByToken', { token: 'made-up', ...answers }), 'not-found');
    assert.equal((await call('getWaiverSigningContext', { token: 'made-up' })).status, 'not_found');
    await db.doc(`leads/${lead.id}`).update({ waiverSignTokenExpiresAt: DateTime.utc().minus({ minutes: 1 }).toISO() });
    assert.equal((await call('getWaiverSigningContext', { token })).status, 'expired');
    await expectCode(call('signWaiverByToken', { token, ...answers }), 'failed-precondition');
    assert.equal(files.size, 0);
  });

  test('guessing waiver links from one place gets locked out', async () => {
    let code = null;
    for (let i = 0; i < 15 && !code; i += 1) {
      code = await call('getWaiverSigningContext', { token: `guess-${i}` }, '10.99.0.1').then(() => null, (error) => error.code);
    }
    assert.equal(code, 'resource-exhausted');
  });

  // --- card on file -----------------------------------------------------------

  const sentCardLink = async () => {
    const lead = await newLead();
    await call('resendPaymentMethodLink', owner({ leadId: lead.id }));
    return { lead, token: (await read('families/pat@example.com')).paymentLinkToken };
  };

  test('a family adds a card once from its link, and the link then says it is done', async () => {
    await connectQuickbooks();
    const { token } = await sentCardLink();
    assert.equal((await call('getPaymentLinkContext', { token })).status, 'ok');
    const results = await Promise.allSettled([1, 2].map((n) => call('attachPaymentMethodByToken', { token, intuitToken: `t${n}`, paymentType: 'card' })));
    assert.deepEqual(results.map((r) => r.status).sort(), ['fulfilled', 'rejected']);
    assert.equal(qb.cards.size, 1);
    assert.equal(qb.customers, 1, 'one QuickBooks customer for the family');
    assert.equal((await read('families/pat@example.com')).paymentMethodStatus, 'completed');
    assert.equal((await call('getPaymentLinkContext', { token })).status, 'already_completed');
  });

  test('a declined card leaves the link usable and nothing marked on file', async () => {
    await connectQuickbooks();
    const { token } = await sentCardLink();
    qb.declines = true;
    await assert.rejects(call('attachPaymentMethodByToken', { token, intuitToken: 't', paymentType: 'card' }));
    assert.equal((await read('families/pat@example.com')).paymentMethodStatus, 'sent');
    qb.declines = false;
    await call('attachPaymentMethodByToken', { token, intuitToken: 't', paymentType: 'card' });
    await db.doc('families/pat@example.com').update({ paymentMethodStatus: 'sent', paymentLinkTokenExpiresAt: DateTime.utc().minus({ days: 1 }).toISO() });
    assert.equal((await call('getPaymentLinkContext', { token })).status, 'expired');
    await expectCode(call('attachPaymentMethodByToken', { token, intuitToken: 't', paymentType: 'card' }), 'failed-precondition');
  });

  test('changing a card: the new one replaces the old, and a declined new one never loses the old', async () => {
    await connectQuickbooks();
    const lead = await newLead();
    const attach = (intuitToken) => call('attachPaymentMethodForLead', { pin: OWNER_PIN, leadId: lead.id, intuitToken, paymentType: 'card' });
    await attach('old');
    qb.declines = true;
    await assert.rejects(attach('bad'));
    assert.deepEqual([...qb.cards], ['card-old'], 'the working card was thrown away');
    assert.equal((await read('families/pat@example.com')).paymentMethodStatus, 'completed');
    qb.declines = false;
    await attach('new');
    assert.deepEqual([...qb.cards], ['card-new']);
  });

  test('QuickBooks keys renew when they run out, and a cut off account says reconnect', async () => {
    await connectQuickbooks();
    const lead = await newLead();
    const attach = () => call('attachPaymentMethodForLead', { pin: OWNER_PIN, leadId: lead.id, intuitToken: 't', paymentType: 'ach' });
    const expire = () => db.doc('secureSettings/appSettings').update({ quickbooksTokenExpiresAt: DateTime.utc().minus({ hours: 1 }).toISO() });
    await expire();
    await attach();
    const renewed = await read('secureSettings/appSettings');
    assert.ok(DateTime.fromISO(renewed.quickbooksTokenExpiresAt) > DateTime.utc());
    await attach();
    assert.equal(qb.tokenCalls, 2, 'one to connect, one to renew');
    await expire();
    qb.revoked = true;
    await assert.rejects(attach(), /reconnected in Settings/);
  });

  // --- mailing list -------------------------------------------------------------

  test('a new lead joins the mailing list, and a Mailchimp problem never stops the lead', async () => {
    await call('updateMailchimpApiKey', owner({ apiKey: 'abc-us12', audienceId: 'list1' }));
    const lead = await newLead();
    assert.equal((await read(`leads/${lead.id}`)).mailingListStatus, 'synced');
    assert.match(mailchimp[0].href, /^https:\/\/us12\.api\.mailchimp\.com\/3\.0\/lists\/list1\//);
    assert.equal(mailchimp[0].body.email_address, 'pat@example.com');
    mailchimpDown = true;
    await call('createLead', owner({ contactName: 'Other', contactEmail: 'other@example.com', studentName: 'Other Kid' }));
    const [other] = (await db.collection('leads').where('contactName', '==', 'Other').get()).docs;
    assert.equal(other.data().mailingListStatus, 'failed');
  });

  // --- signing out ----------------------------------------------------------------

  test('signing out works for the device that is signed in, and nobody else\'s', async () => {
    await call('loginWithPin', { pin: OWNER_PIN, deviceId: 'mine' });
    await call('endSession', { userId: 'owner1', deviceId: 'theirs' });
    assert.equal((await read('sessions/owner1')).status, 'active');
    await call('endSession', { userId: 'owner1', deviceId: 'mine' });
    assert.equal((await read('sessions/owner1')).status, 'signed_out');
  });
}
