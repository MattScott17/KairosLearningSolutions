'use strict';

// One family, one customer in QuickBooks, also when QuickBooks saves the
// customer and its answer gets lost on the way back.

const test = require('node:test');
const assert = require('node:assert/strict');
const { EMULATOR, db, clearDatabase } = require('./helpers');

if (!EMULATOR) {
  test('QuickBooks customer tests (skipped: Firestore emulator not running)', { skip: 'run via npm run test:integration' }, () => {});
} else {
  process.env.GCLOUD_PROJECT = 'demo-kairos';
  process.env.QUICKBOOKS_TOKEN_ENCRYPTION_KEY = 'test-secret-key';
  const fns = require('../../index.js');

  const owner = (data = {}) => ({ adminPin: '4321', ...data });
  const call = (name, data) => fns[name].run({ data, rawRequest: { ip: '10.93.0.1', headers: {} } });

  let customers = [];
  let loseAnswer = false;
  let lookupDown = false;
  const realFetch = globalThis.fetch;
  test.before(() => {
    globalThis.fetch = async (url, options = {}) => {
      const href = String(url?.url || url);
      if (href.includes(process.env.FIRESTORE_EMULATOR_HOST)) return realFetch(url, options);
      const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
      if (href.includes('oauth2/v1/tokens')) return json({ access_token: 'a', refresh_token: 'r', expires_in: 3600 });
      if (href.includes('/query')) {
        if (lookupDown) return json({}, 503);
        const name = new URL(href).searchParams.get('query').match(/DisplayName = '((?:[^'\\]|\\.)*)'/)[1].replace(/\\(.)/g, '$1');
        return json({ QueryResponse: { Customer: customers.filter((c) => c.DisplayName === name) } });
      }
      if (href.includes('/customer?')) {
        const body = JSON.parse(options.body);
        if (customers.some((c) => c.DisplayName === body.DisplayName)) return json({ Fault: { Error: [{ code: '6240', Message: 'Duplicate Name Exists Error' }] } }, 400);
        const customer = { Id: String(customers.length + 1), ...body };
        customers.push(customer);
        if (loseAnswer) throw new Error('connection lost');
        return json({ Customer: customer });
      }
      return json({ id: 'e1', last_event: 'delivered' });
    };
  });
  test.after(() => { globalThis.fetch = realFetch; });

  const setup = async () => {
    await clearDatabase();
    customers = [];
    loseAnswer = false;
    lookupDown = false;
    await db.doc('pins/4321').set({ userId: 'owner1' });
    await db.doc('users/owner1').set({ isActive: true, role: 'owner', name: 'Jackie Owner' });
    await db.doc('secureSettings/appSettings').set({ resendApiKey: 're_test' });
    await call('updateQuickbooksCredentials', owner({ clientId: 'id', clientSecret: 'secret' }));
    const { url } = await call('getQuickbooksAuthUrl', owner());
    await new Promise((resolve, reject) => {
      const res = { redirect: resolve, on: () => res, setHeader: () => res, getHeader: () => undefined };
      Promise.resolve(fns.quickbooksOAuthCallback({ query: { code: 'c', realmId: '99', state: new URL(url).searchParams.get('state') }, method: 'GET', headers: {} }, res)).catch(reject);
    });
    return (await call('createLead', owner({ contactName: 'Pat Lee', contactEmail: 'pat@example.com', contactPhone: '831-555-0100', studentName: 'Ava Lee' }))).id;
  };
  const makeCustomer = (leadId) => call('resendPaymentMethodLink', owner({ leadId })).catch(() => {});
  const savedId = async () => (await db.doc('families/pat@example.com').get()).data()?.quickbooksCustomerId || null;
  const mine = () => customers.filter((c) => c.PrimaryEmailAddr.Address === 'pat@example.com');

  test('the answer got lost and the parent\'s name was corrected before the next try', async () => {
    const leadId = await setup();
    loseAnswer = true;
    await makeCustomer(leadId);
    assert.equal(customers.length, 1);
    assert.equal(await savedId(), null);
    loseAnswer = false;
    await db.doc(`leads/${leadId}`).update({ contactName: 'Patricia Lee' });
    await makeCustomer(leadId);
    assert.equal(mine().length, 1);
    assert.equal(await savedId(), '1');
  });

  test('the answer got lost for a parent who shares a name with another parent', async () => {
    const leadId = await setup();
    customers.push({ Id: '1', DisplayName: 'Pat Lee', PrimaryEmailAddr: { Address: 'other@example.com' } });
    loseAnswer = true;
    await makeCustomer(leadId);
    loseAnswer = false;
    await makeCustomer(leadId);
    assert.equal(mine().length, 1);
    assert.equal(await savedId(), '2');
  });

  test('the family is already there but QuickBooks can\'t look them up right now', async () => {
    const leadId = await setup();
    customers.push({ Id: '1', DisplayName: 'Pat Lee', PrimaryEmailAddr: { Address: 'pat@example.com' } });
    lookupDown = true;
    await makeCustomer(leadId);
    assert.equal(mine().length, 1);
    lookupDown = false;
    await makeCustomer(leadId);
    assert.equal(mine().length, 1);
    assert.equal(await savedId(), '1');
  });
}
