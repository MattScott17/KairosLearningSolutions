'use strict';

// Shared fixtures for the security/abuse tests. EMULATOR ONLY: every test file
// in this directory is skipped unless FIRESTORE_EMULATOR_HOST is set, and an
// outbound-network tripwire replaces global fetch so that no QuickBooks,
// Resend or Mailchimp call can ever leave the process.
//
// Run (own emulator on port 8203, with the real firestore.rules loaded):
//   cd functions && firebase emulators:exec \
//     --config test/security/firebase.security.json --only firestore \
//     --project demo-kairos \
//     "node --test --test-concurrency=1 test/security/*.test.js"

const { EMULATOR, db, clearDatabase, uid, makeFakeQuickbooks } = require('../integration/helpers');

const OWNER_PIN = '4321';
const OWNER2_PIN = '5555';
const EMPLOYEE_PIN = '1111';
const DEACTIVATED_OWNER_PIN = '2222';
const DEACTIVATED_EMPLOYEE_PIN = '3333';

// --- outbound tripwire ------------------------------------------------------
const outbound = [];
const installTripwire = () => {
  if (globalThis.__securityTripwire) return;
  globalThis.__securityTripwire = true;
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url, options = {}) => {
    const href = String(url && url.url ? url.url : url);
    const emulatorHost = process.env.FIRESTORE_EMULATOR_HOST || '';
    if (emulatorHost && href.includes(emulatorHost)) return realFetch(url, options);
    outbound.push({ url: href, method: options.method || 'GET', body: options.body ? String(options.body) : null });
    // Resend can be stubbed (a fake 200) so the notification job can run to
    // completion; QuickBooks / Mailchimp are never stubbed.
    if (globalThis.__resendStub && href.startsWith('https://api.resend.com/emails')) {
      return new Response(JSON.stringify({ id: 'stub-email-id' }), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    // Behave like a flaky network, never like a success.
    throw new Error(`network blocked by security tests: ${href}`);
  };
};

let ipCounter = 0;
const nextIp = () => {
  ipCounter += 1;
  return `10.77.${Math.floor(ipCounter / 250)}.${ipCounter % 250}`;
};

const loadFunctions = () => {
  process.env.GCLOUD_PROJECT = 'demo-kairos';
  process.env.QUICKBOOKS_TOKEN_ENCRYPTION_KEY = 'test-secret-key';
  installTripwire();
  return require('../../index.js');
};

const makeCaller = (fns) => async (name, data, { ip = nextIp(), headers = {}, noIp = false } = {}) => (
  fns[name].run({ data, rawRequest: noIp ? { headers } : { ip, headers } })
);

// Resolves to the thrown value (or null when the call succeeded) plus result.
const attempt = async (promiseFactory) => {
  try {
    return { ok: true, result: await promiseFactory(), error: null };
  } catch (error) {
    return { ok: false, result: null, error };
  }
};

const seedBase = async ({ classBillingEnabled = false, quickbooksConnected = false, extraSettings = {} } = {}) => {
  await clearDatabase();
  const users = {
    owner1: { role: 'owner', isActive: true, name: 'Owner One' },
    owner2: { role: 'owner', isActive: true, name: 'Owner Two' },
    tutor1: { role: 'employee', isActive: true, isTutor: true, name: 'Ms. Rivera' },
    emp1: { role: 'employee', isActive: true, isTutor: false, name: 'Front Desk' },
    deadOwner: { role: 'owner', isActive: false, name: 'Former Owner' },
    deadEmp: { role: 'employee', isActive: false, name: 'Former Tutor' }
  };
  for (const [id, data] of Object.entries(users)) await db.collection('users').doc(id).set(data);
  await db.collection('pins').doc(OWNER_PIN).set({ userId: 'owner1' });
  await db.collection('pins').doc(OWNER2_PIN).set({ userId: 'owner2' });
  await db.collection('pins').doc(EMPLOYEE_PIN).set({ userId: 'emp1' });
  await db.collection('pins').doc(DEACTIVATED_OWNER_PIN).set({ userId: 'deadOwner' });
  await db.collection('pins').doc(DEACTIVATED_EMPLOYEE_PIN).set({ userId: 'deadEmp' });
  await db.collection('settings').doc('appSettings').set({
    timezone: 'America/New_York',
    hasQuickbooksConnection: quickbooksConnected,
    classBillingEnabled,
    registrationFeeTiers: [
      { id: 'standard', label: 'Standard', amountCents: 7500 },
      { id: 'free', label: 'Free', amountCents: 0 }
    ],
    defaultRegistrationFeeTier: 'standard',
    ownerEmail: 'owner@example.com',
    ...extraSettings
  });
  await db.collection('students').doc('ava-lee').set({ name: 'Ava Lee', firstName: 'Ava', lastName: 'Lee', isActive: true });
};

const sha256 = (value) => require('crypto').createHash('sha256').update(value).digest('hex');

// An employee (non-owner) with a live session on a device, for the
// session-credential path (ownerUserId + deviceId).
const seedEmployeeSession = async (userId, deviceId) => {
  await db.collection('sessions').doc(userId).set({
    status: 'active', activeDeviceIdHash: sha256(deviceId), sessionVersion: 1
  });
};

// A stable fingerprint of everything an attacker should not be able to change.
// pinAttempts is excluded: the rate limiters legitimately write there.
const WATCHED = [
  'classes', 'enrollments', 'registrationFees', 'invoices', 'classAuditEvents',
  'registrationRequests', 'families', 'students', 'leads', 'customerRates',
  'settings', 'secureSettings', 'users', 'pins', 'sessions'
];
const snapshotDb = async () => {
  const [lists, periods] = await Promise.all([
    Promise.all(WATCHED.map((name) => db.collection(name).get())),
    db.collectionGroup('billedPeriods').get()
  ]);
  const out = {};
  WATCHED.forEach((name, i) => {
    out[name] = lists[i].docs.map((d) => [d.id, d.data()]).sort((a, b) => (a[0] < b[0] ? -1 : 1));
  });
  out.billedPeriods = periods.docs.map((d) => [d.ref.path, d.data()]).sort();
  return JSON.stringify(out);
};

const count = async (name) => (await db.collection(name).count().get()).data().count;

const stubResend = (on = true) => { globalThis.__resendStub = on; };

module.exports = {
  stubResend,
  EMULATOR, db, clearDatabase, uid, makeFakeQuickbooks,
  OWNER_PIN, OWNER2_PIN, EMPLOYEE_PIN, DEACTIVATED_OWNER_PIN, DEACTIVATED_EMPLOYEE_PIN,
  outbound, nextIp, loadFunctions, makeCaller, attempt, seedBase, seedEmployeeSession,
  snapshotDb, count, sha256
};
