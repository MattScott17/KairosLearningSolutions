// Seeds the local Firestore emulator with the minimal fixtures the app's
// own account-creation flow can't produce (there's no self-service "become
// an owner" path — every real owner account was originally seeded by hand)
// and a bare-minimum settings doc, so tests don't have to fight an
// otherwise completely empty database. Runs once before the whole suite,
// against the emulator only — this never touches the real project.
import { createRequire } from 'node:module';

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
// An OPTIONS preflight alone isn't enough to prove the emulator is ready:
// it's handled by CORS middleware before any handler code runs, and comes
// back clean within ~1-2s of "All emulators ready" — but for a window after
// that, the *first real invocation of each individual function* still
// crashes its own worker with a 500 ("Your function was killed because it
// raised an unhandled error"), even once OPTIONS to that same function
// already succeeds and even after other functions are already warm. This
// is per-function, not a one-time global warmup: confirmed by a run where
// only loginWithPin had been pre-warmed — every test that only touched
// loginWithPin passed, while every test whose first-ever call was to a
// *different* function (createAccount, createLead, clockIn) still failed.
// So every callable the suite actually exercises needs its own warmup call
// here, not just one representative endpoint.
//
// Each warmup call deliberately sends the emptiest payload that still
// reaches real handler code (data: {}), not realistic data: an earlier
// version POSTed a bogus PIN to loginWithPin, which invoked real business
// logic and — because loginWithPin rate-limits repeated bad attempts per
// caller IP (see getRateLimitKeyFromRequest in functions/index.js) — the
// polling loop itself tripped that lockout from the same 127.0.0.1 the
// real browser tests run from, making every real test login fail with
// 429s. Every function below was checked to confirm its very first
// argument-validation line throws before touching Firestore, the PIN
// rate limiter, or (for createAccount) the create-account rate limiter —
// so one empty-payload call per function is a real end-to-end invocation
// with no side effects worth worrying about.
const WARMUP_FUNCTIONS = ['loginWithPin', 'createAccount', 'createLead', 'clockIn', 'clockOut'];

const warmUpFunction = async (name) => {
  const deadline = Date.now() + 90_000;
  const REQUIRED_CONSECUTIVE_SUCCESSES = 3;
  let consecutiveSuccesses = 0;
  let lastError;
  while (Date.now() < deadline) {
    try {
      const response = await fetch(
        `http://127.0.0.1:5001/${PROJECT_ID}/us-central1/${name}`,
        { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ data: {} }) }
      );
      if (response.status < 500) {
        consecutiveSuccesses += 1;
        if (consecutiveSuccesses >= REQUIRED_CONSECUTIVE_SUCCESSES) return;
      } else {
        consecutiveSuccesses = 0;
        lastError = new Error(`Got status ${response.status}`);
      }
    } catch (error) {
      consecutiveSuccesses = 0;
      lastError = error;
    }
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
  throw new Error(`${name} never became stable: ${lastError}`);
};

const waitForFunctionsEmulator = async () => {
  for (const name of WARMUP_FUNCTIONS) {
    await warmUpFunction(name);
    // Confirmed by direct reproduction: cold-starting several *different*
    // functions' workers too close together crashes the whole Functions
    // emulator process outright (not just one worker) — a dead process
    // that never comes back within any reasonable retry window, so once
    // it happens this run is unrecoverable. This is a genuine firebase-tools
    // / Node 22 Functions-emulator stability issue (observed on
    // firebase-tools 15.30.1, Node 22.17.0), not something fixable in this
    // repo's code. A pause between each function's own warmup — not just
    // between retries of the same one — measurably reduces how often it's
    // hit, but even a 2s gap wasn't always enough in testing. If this
    // suite still fails here occasionally, that's why: rerun it.
    await new Promise((resolve) => setTimeout(resolve, 4000));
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
}
