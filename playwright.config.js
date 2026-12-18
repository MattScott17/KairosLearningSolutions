import { defineConfig, devices } from '@playwright/test';

// This app has no environment-based backend switching by default — its
// Firebase config is hardcoded to the real production project. Running
// tests against that would mean either writing real test data into a real
// business's Firestore, or skipping every flow that actually persists
// anything. Instead, the dev server here is started with
// VITE_USE_FIREBASE_EMULATOR=true (src/firebase/config.js checks this and
// connects to the local Firestore/Functions emulators instead), so the
// whole suite runs against a disposable, isolated local backend seeded
// fresh on every run.
const TEST_PORT = 5175;

export default defineConfig({
  testDir: './e2e/tests',
  globalSetup: './e2e/global-setup.js',
  fullyParallel: false, // shared emulator Firestore state — avoid cross-test races
  // Spec files share one seeded owner account and one Functions emulator,
  // so running them across multiple workers risks real data races (two
  // spec files touching the same session/account state at once), not just
  // the Functions-emulator instability documented in the webServer command
  // below. One worker keeps everything serialized until that's tested.
  workers: 1,
  forbidOnly: !!process.env.CI,
  // The very first test of a fresh run sometimes eats a one-time cold-start
  // tax (Vite compiling the app bundle on first request, the browser's
  // first live connection to the local Firestore emulator) that a 30s test
  // timeout isn't always enough for — observed as the PIN pad never
  // finishing entry on the very first test, every later test unaffected.
  // That's ordinary local-dev-server startup variance, not a suite or app
  // bug, so it gets one retry even outside CI.
  retries: 1,
  reporter: 'list',
  use: {
    baseURL: `http://localhost:${TEST_PORT}`,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure'
  },
  projects: [
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'] }
    }
  ],
  webServer: [
    {
      // Pinned to firebase-tools 14.27.0 via npx, not the globally
      // installed CLI (whatever that happens to be): the current latest
      // (15.30.1) has a real, reproducible Functions-emulator bug where
      // cold-starting a callable's worker for the first time can crash it,
      // occasionally taking the *whole* emulator process down with no
      // recovery ("Your function was killed because it raised an unhandled
      // error"). Root-caused via bisection, not guesswork — Node version
      // was tried first and ruled out (same crash under Node 20 and Node
      // 22); the actual variable is the firebase-tools version. 14.27.0
      // survived two separate stress trials (8 total rounds of rapid,
      // concurrent, multi-function cold-start requests, hammered
      // immediately after "All emulators ready" with no buffer — the exact
      // worst-case timing that reliably crashed 15.30.1) with zero
      // crashes, under plain host Node 22, no special PATH handling
      // needed. Bump this pin forward periodically and re-run the bisect
      // stress test in /tmp/fbtools-bisect (recreate test-version.sh if
      // it's gone — see the "proper fix" investigation in session history)
      // rather than assuming a newer version is safe.
      command: 'npx -y firebase-tools@14.27.0 emulators:start --only functions,firestore,auth --project kairostimetracker',
      port: 8080,
      reuseExistingServer: !process.env.CI,
      timeout: 60_000,
      stdout: 'pipe'
    },
    {
      // --host 127.0.0.1: vite's own default bind is IPv6-only
      // (localhost/::1), which Playwright's webServer port-readiness probe
      // (an IPv4 127.0.0.1 connection) can never observe as up — it would
      // wait out the full timeout and then every test would fail with
      // ERR_CONNECTION_REFUSED despite vite genuinely being ready.
      command: `vite --port ${TEST_PORT} --strictPort --host 127.0.0.1`,
      port: TEST_PORT,
      reuseExistingServer: !process.env.CI,
      timeout: 30_000,
      env: { VITE_USE_FIREBASE_EMULATOR: 'true', VITE_PARENT_PORTAL_ENABLED: 'true' }
    }
  ]
});
