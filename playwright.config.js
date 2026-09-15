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
  // Multiple workers means multiple spec files hit several different Cloud
  // Functions concurrently right after the emulator starts, which crashes
  // the Functions emulator's cold worker pool ("Your function was killed
  // because it raised an unhandled error") — this reproduces even with a
  // fully-warmed-up emulator, so it's concurrent cold starts across
  // *different* functions racing each other, not a startup-timing issue.
  // One worker keeps function invocations serialized.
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
      command: 'firebase emulators:start --only functions,firestore --project kairostimetracker',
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
