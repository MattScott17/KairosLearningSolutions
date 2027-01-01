'use strict';

// Keeping the QuickBooks connection alive. Each renewal key works once, so two
// functions that renew at the same moment must not break the connection or
// tell the owner to reconnect. QuickBooks is stood in for, never called.

const test = require('node:test');
const assert = require('node:assert/strict');
const { EMULATOR, db, clearDatabase } = require('./helpers');

if (!EMULATOR) {
  test('QuickBooks connection tests (skipped: Firestore emulator not running)', { skip: 'run via npm run test:integration' }, () => {});
} else {
  process.env.GCLOUD_PROJECT = 'demo-kairos';
  process.env.QUICKBOOKS_TOKEN_ENCRYPTION_KEY = 'test-secret-key';
  const fns = require('../../index.js');
  const call = (name, data = {}) => fns[name].run({ data: { adminPin: '4321', ...data }, rawRequest: { ip: '10.66.0.1', headers: {} } });

  const realFetch = globalThis.fetch;
  let goodKey;
  let goodAccess;
  let renewals;
  test.before(() => {
    globalThis.fetch = async (url, options = {}) => {
      const href = String(url?.url || url);
      if (href.includes(process.env.FIRESTORE_EMULATOR_HOST)) return realFetch(url, options);
      const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
      if (href.includes('oauth2/v1/tokens')) {
        const sent = new URLSearchParams(String(options.body));
        if (sent.get('grant_type') === 'refresh_token' && sent.get('refresh_token') !== goodKey) return json({ error: 'invalid_grant' }, 400);
        renewals += 1;
        goodKey = `key-${renewals}`;
        goodAccess = `access-${renewals}`;
        const reply = json({ access_token: goodAccess, refresh_token: goodKey, expires_in: 3600 });
        await new Promise((resolve) => setTimeout(resolve, 150));
        return reply;
      }
      if (href.includes('/query')) {
        if (options.headers.Authorization !== `Bearer ${goodAccess}`) return json({ Fault: {} }, 401);
        return json({ QueryResponse: {} });
      }
      throw new Error(`blocked in tests: ${href}`);
    };
  });
  test.after(() => { globalThis.fetch = realFetch; });

  const connect = async () => {
    await clearDatabase();
    renewals = 0;
    await db.doc('pins/4321').set({ userId: 'owner1' });
    await db.doc('users/owner1').set({ name: 'Jackie', role: 'owner', isActive: true });
    await call('updateQuickbooksCredentials', { clientId: 'id', clientSecret: 'secret' });
    const { url } = await call('getQuickbooksAuthUrl');
    const query = { code: 'c', realmId: '99', state: new URL(url).searchParams.get('state') };
    await new Promise((resolve, reject) => {
      const res = { redirect: resolve, on: () => res, setHeader: () => res, getHeader: () => undefined };
      Promise.resolve(fns.quickbooksOAuthCallback({ query, method: 'GET', headers: {} }, res)).catch(reject);
    });
  };
  const expire = () => db.doc('secureSettings/appSettings').update({ quickbooksTokenExpiresAt: '2026-01-01T00:00:00.000Z' });

  test('three things using QuickBooks right as the key runs out all work', async () => {
    await connect();
    await expire();
    await Promise.all([1, 2, 3].map(() => call('previewQuickbooksImport')));
    assert.equal(renewals, 2, 'connected once, renewed once');
    // And the saved key is the one that still works next time.
    await expire();
    await call('previewQuickbooksImport');
  });

  test('a key QuickBooks really refuses says to reconnect', async () => {
    await connect();
    await expire();
    goodKey = 'revoked';
    await assert.rejects(call('previewQuickbooksImport'), (error) => {
      assert.match(error.message, /reconnect/);
      return true;
    });
  });
}
