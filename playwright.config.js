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
  retries: process.env.CI ? 1 : 0,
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
      // Deliberately NOT plain `firebase emulators:start`: the Functions
      // emulator is unreliable — cold-starting a callable's worker for the
      // first time can crash it, and occasionally takes the whole emulator
      // process down with no recovery ("Your function was killed because
      // it raised an unhandled error").
      //
      // This runs the emulator under Node 20 instead of whatever's on the
      // host (here, Node 22) as a mitigation, not a confirmed fix: a small
      // manual repro (rapid-fire, multi-function, zero-delay requests)
      // showed zero crashes under Node 20 after being flaky under Node 22,
      // which is why this exists — but later automated runs still hit the
      // same crash under Node 20 too, including with a verified-clean
      // process state and an extra flat startup delay. So Node version is
      // at most a contributing factor, not the root cause, and this switch
      // is kept because it's cheap and harmless, not because it's proven
      // to fix anything. If a Node 20 install is present at the Homebrew
      // keg-only path below, prepend it to PATH so firebase-tools picks it
      // up for just this emulator process (it warns and switches
      // automatically on a version mismatch — see "doesn't match your
      // global version" in its output); otherwise this falls back to
      // whatever `node` is already on PATH, unchanged from before.
      // functions/package.json's own engines.node stays "22" — that's the
      // real deploy target and is correct; this only affects what runs the
      // *local emulator*. The suite's global-setup.js still warms up every
      // function it calls before tests run, and a failed run may just need
      // a rerun — see its comments for the full story.
      command: 'bash -c \'[ -d "/opt/homebrew/opt/node@20/bin" ] && export PATH="/opt/homebrew/opt/node@20/bin:$PATH"; exec firebase emulators:start --only functions,firestore --project kairostimetracker\'',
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
      env: { VITE_USE_FIREBASE_EMULATOR: 'true' }
    }
  ]
});
