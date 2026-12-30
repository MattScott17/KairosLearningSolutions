// Seeds the local Firestore emulator with the minimal fixtures the app's
// own account-creation flow can't produce (there's no self-service "become
// an owner" path — every real owner account was originally seeded by hand)
// and a bare-minimum settings doc, so tests don't have to fight an
// otherwise completely empty database. Runs once before the whole suite,
// against the emulator only — this never touches the real project.
import { createRequire } from 'node:module';
import { chromium } from '@playwright/test';

// firebase-admin (and its @google-cloud/firestore-api dependency) is
// loaded via CJS require rather than ESM import here — importing it as ESM
// in this environment triggers a Node internal module-linking error
// ("Unexpected module status 3") from a dual CJS/ESM instantiation of the
// same native grpc binding. The deployed Cloud Function (functions/
// index.js) already loads firebase-admin via require() and works fine —
// this mirrors that, rather than fighting Node's ESM interop for a script
// that only ever needs to run once, synchronously, in Node.
const require = createRequire(import.meta.url);
const admin = require('firebase-admin');
const { getFirestore } = require('firebase-admin/firestore');

const APP_URL = 'http://localhost:5175';
const PROJECT_ID = 'kairostimetracker';

export const OWNER_PIN = '1357';
export const OWNER_ID = 'e2e_test_owner';

// Playwright's webServer readiness check only confirms the Firestore
// emulator's port is accepting connections — the Functions emulator opens
// its own port well before it's actually finished discovering and
// registering every exports.* in functions/index.js (that takes several
// more seconds, logged as "functions: Loaded functions definitions from
// source: ..." followed by one "http function initialized" line per
// function). Without this wait, the suite's very first callable request
// races that startup and fails outright.
//
// Separately, cold-starting a callable's worker for the first time can
// crash it outright, and occasionally takes the *whole* emulator process
// down with no recovery ("Your function was killed because it raised an
// unhandled error", then every subsequent request connection-refused for
// the rest of the run). playwright.config.js runs the emulator under Node
// 20 instead of the host's Node 22 as a mitigation for this — a small
// manual repro showed it clean under Node 20 — but repeated automated runs
// showed the same crash still happens under Node 20 too, including from a
// verified-clean process state and with an added flat startup delay. So
// Node version is at most a contributing factor here, not a fix; this is a
// genuine, not-fully-understood firebase-tools Functions-emulator
// stability bug. Every function the suite actually calls still gets one
// real warmup invocation below, which helps but doesn't eliminate it — an
// occasional failed run may just need a rerun.
//
// Each warmup call sends an empty payload (data: {}), not a realistic one:
// an earlier version POSTed a bogus PIN to loginWithPin, which invoked real
// business logic and — because loginWithPin rate-limits repeated bad
// attempts per caller IP (see getRateLimitKeyFromRequest in
// functions/index.js) — the polling loop itself tripped that lockout from
// the same 127.0.0.1 the real browser tests run from, making every real
// test login fail with 429s. Every function below was checked to confirm
// its very first argument-validation line throws before touching
// Firestore or any rate limiter, so this is a real end-to-end invocation
// with no side effects.
const WARMUP_FUNCTIONS = ['loginWithPin', 'createAccount', 'createLead', 'clockIn', 'clockOut'];

const warmUpFunction = async (name) => {
  const deadline = Date.now() + 60_000;
  let lastError;
  while (Date.now() < deadline) {
    try {
      const response = await fetch(
        `http://127.0.0.1:5001/${PROJECT_ID}/us-central1/${name}`,
        { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ data: {} }) }
      );
      if (response.status < 500) return;
      lastError = new Error(`Got status ${response.status}`);
    } catch (error) {
      lastError = error;
    }
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  throw new Error(`${name} never became ready: ${lastError}`);
};

const waitForFunctionsEmulator = async () => {
  for (const name of WARMUP_FUNCTIONS) {
    await warmUpFunction(name);
  }
};

export default async function globalSetup() {
  process.env.FIRESTORE_EMULATOR_HOST = '127.0.0.1:8080';

  await waitForFunctionsEmulator();

  const app = admin.initializeApp({ projectId: PROJECT_ID });
  const db = getFirestore(app);

  await db.collection('users').doc(OWNER_ID).set({
    name: 'E2E Test Owner',
    role: 'owner',
    isActive: true,
    email: null,
    isTutor: false,
    createdAt: new Date().toISOString()
  });

  await db.collection('pins').doc(OWNER_PIN).set({
    userId: OWNER_ID,
    createdAt: new Date().toISOString()
  });

  // Merge, not set — createLead/getSettings expect these specific fields
  // but tolerate (and in some cases already default) the rest, so keep
  // this minimal rather than reconstructing the app's whole DEFAULT_SETTINGS
  // shape.
  await db.collection('settings').doc('appSettings').set({
    ownerEmail: 'owner@example.com',
    timezone: 'America/New_York',
    payPeriodStartDate: '2025-01-26',
    payPeriodLengthDays: 14,
    tutorSubjects: ['Math', 'Reading', 'Writing', 'Science']
  }, { merge: true });

  await app.delete();
  await openAppOnce();
}

// The first page load makes Vite bundle the app's packages and then reload
// the page, which used to wipe the first test's half typed PIN. Do that load
// here, before any test starts.
const openAppOnce = async () => {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    await page.goto(APP_URL);
    await page.getByRole('heading', { name: 'Enter your PIN' }).waitFor({ timeout: 60_000 });
    await page.waitForLoadState('networkidle').catch(() => {});
    await page.waitForTimeout(3000);
    await page.getByRole('heading', { name: 'Enter your PIN' }).waitFor({ timeout: 30_000 });
  } finally {
    await browser.close();
  }
};
