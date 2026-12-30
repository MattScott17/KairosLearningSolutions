import { defineConfig, devices } from "@playwright/test";

const PORT = 3100;
const baseURL = `http://localhost:${PORT}`;
const KIOSK_DOUBLE_PORT = 3199;

// The parent portal is off in production until Firebase allows the domain; tests turn it on.
// Set here (not only on the web server) so specs that read lib/site.ts see the same switch.
process.env.NEXT_PUBLIC_PARENT_PORTAL_ENABLED = "true";

export default defineConfig({
  testDir: "./e2e",
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: [["list"]],
  use: {
    baseURL,
    trace: "on-first-retry",
  },
  projects: [
    { name: "chromium", use: { ...devices["Desktop Chrome"] } },
    { name: "mobile", use: { ...devices["Pixel 7"] } },
  ],
  webServer: [
    {
      // Stands in for the kiosk on the server side: the class list (Classes page) and the
      // hours doc (every page). Must start before the site builds.
      command: "node e2e/kiosk-double.mjs",
      url: `http://127.0.0.1:${KIOSK_DOUBLE_PORT}/`,
      timeout: 10_000,
      reuseExistingServer: !process.env.CI,
      env: { KIOSK_DOUBLE_PORT: String(KIOSK_DOUBLE_PORT) },
    },
    {
      command: `npm run build && npx next start -p ${PORT}`,
      url: baseURL,
      timeout: 120_000,
      reuseExistingServer: !process.env.CI,
      env: {
        NEXT_PUBLIC_PARENT_PORTAL_ENABLED: "true",
        KIOSK_FUNCTIONS_URL: `http://127.0.0.1:${KIOSK_DOUBLE_PORT}`,
        KIOSK_FIRESTORE_URL: `http://127.0.0.1:${KIOSK_DOUBLE_PORT}/documents`,
      },
    },
  ],
});
