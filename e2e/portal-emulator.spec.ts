import { test, expect, type Page } from "@playwright/test";
import { createRequire } from "node:module";
import path from "node:path";

// The parent portal end to end against the kiosk's real functions, Firestore and Auth in the local
// emulators: a parent asks for a link, opens it, and sees only their own family. Skipped unless
// PORTAL_EMULATOR is set. To run it:
//   1. From kiosk/: firebase emulators:start --only functions,firestore,auth --project demo-kairos
//      (the functions need functions/.secret.local with any QUICKBOOKS_TOKEN_ENCRYPTION_KEY; delete it after)
//   2. From the repo root:
//      PORTAL_EMULATOR=1 NEXT_PUBLIC_KIOSK_FUNCTIONS_URL=http://127.0.0.1:5001/demo-kairos/us-central1 \
//      NEXT_PUBLIC_FIREBASE_PROJECT_ID=demo-kairos NEXT_PUBLIC_FIREBASE_AUTH_EMULATOR=http://127.0.0.1:9099 \
//      npx playwright test e2e/portal-emulator.spec.ts --project chromium
// Never point these at the real project.

const PROJECT = "demo-kairos";
const FIRESTORE = process.env.PORTAL_FIRESTORE || "127.0.0.1:8080";
const AUTH = process.env.NEXT_PUBLIC_FIREBASE_AUTH_EMULATOR || "http://127.0.0.1:9099";
const PAY_URL = "https://connect.intuit.com/portal/app/CommerceNetwork/view/e2e-test-invoice";

test.skip(!process.env.PORTAL_EMULATOR, "needs the kiosk emulators; see the comment at the top");
test.describe.configure({ mode: "serial" });

// Run from the repo root: firebase-admin comes from the kiosk functions, so the site needs no copy of it.
const require = createRequire(path.resolve("kiosk/functions/package.json"));
type Db = { doc: (path: string) => { set: (data: unknown) => Promise<unknown> } };
let db: Db;

const day = (offset: number) => {
  const d = new Date();
  d.setDate(d.getDate() + offset);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};
const isoWeekday = (offset: number) => {
  const d = new Date();
  d.setDate(d.getDate() + offset);
  return d.getDay() || 7;
};
const at = (offset: number, hour: number) => {
  const d = new Date();
  d.setDate(d.getDate() + offset);
  d.setHours(hour, 0, 0, 0);
  return d.toISOString();
};

test.beforeAll(async () => {
  process.env.FIRESTORE_EMULATOR_HOST = FIRESTORE;
  const { initializeApp } = require("firebase-admin/app");
  const { getFirestore } = require("firebase-admin/firestore");
  db = getFirestore(initializeApp({ projectId: PROJECT }, `site-portal-${Date.now()}`));
  await db.doc("families/portal-mom@example.com").set({ contactName: "Pat Portal", paymentMethodStatus: "completed", knownStudentIds: ["portal-ava"] });
  await db.doc("students/portal-ava").set({ name: "Ava Portal", isActive: true, hasSignedWaiver: true });
  await db.doc("students/portal-other").set({ name: "Zed Otherfamily", isActive: true });
  await db.doc("families/portal-other@example.com").set({ contactName: "Other", knownStudentIds: ["portal-other"] });
  await db.doc("invoices/portal-inv-1").set({
    kind: "tuition",
    familyEmail: "portal-mom@example.com",
    status: "sent",
    payUrl: PAY_URL,
    quickbooksDocNumber: "5001",
    sentAt: "2026-12-01T00:00:00.000Z",
    lines: [{ description: "Writing Lab, December", amountCents: 16000 }],
  });
  // $200.00 invoice with $150.00 already paid: $50.00 still owed.
  await db.doc("invoices/portal-inv-2").set({
    kind: "tuition",
    familyEmail: "portal-mom@example.com",
    status: "sent",
    payUrl: PAY_URL,
    quickbooksDocNumber: "5002",
    quickbooksTotalCents: 20000,
    quickbooksBalanceCents: 5000,
    sentAt: "2026-12-02T00:00:00.000Z",
    lines: [{ description: "Art, December", amountCents: 20000 }],
  });
  await db.doc("invoices/portal-inv-other").set({
    kind: "tuition",
    familyEmail: "portal-other@example.com",
    status: "sent",
    quickbooksDocNumber: "9999",
    sentAt: "2026-12-01T00:00:00.000Z",
    lines: [{ description: "Not yours", amountCents: 999 }],
  });
  await db.doc("classes/portal-class").set({
    name: "Robotics Club",
    status: "open",
    schedule: { weekdays: [isoWeekday(2)], startTime: "15:30", endTime: "16:30" },
    startDate: day(-20),
    endDate: day(40),
    cancelledDates: [day(9)],
  });
  await db.doc("enrollments/portal-class__portal-ava").set({ classId: "portal-class", studentId: "portal-ava", familyEmail: "portal-mom@example.com", status: "active" });
  await db.doc("enrollments/portal-class__portal-other").set({ classId: "portal-class", studentId: "portal-other", familyEmail: "portal-other@example.com", status: "active" });
  const event = (id: string, title: string, fields: object) =>
    db.doc(`calendarEvents/${id}`).set({ type: "freeform", title, visibility: "company", isCanceled: false, start: at(4, 17), end: at(4, 18), ...fields });
  await event("portal-ev-1", "Winter family night", { parentVisible: true });
  await event("portal-ev-2", "Staff planning day", {});
});

async function latestLink(email: string) {
  for (let i = 0; i < 20; i++) {
    const res = await fetch(`${AUTH}/emulator/v1/projects/${PROJECT}/oobCodes`);
    const { oobCodes = [] } = (await res.json()) as { oobCodes?: { email: string; requestType: string; oobLink: string }[] };
    const hit = oobCodes.filter((c) => c.email === email && c.requestType === "EMAIL_SIGNIN").pop();
    if (hit) return hit.oobLink;
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`No sign-in link for ${email}`);
}

async function signInAs(page: Page, email: string) {
  await page.goto("/portal");
  await page.getByLabel("Email").fill(email);
  await page.getByRole("button", { name: "Email me a sign-in link" }).click();
  await expect(page.getByRole("heading", { name: "Check your email" })).toBeVisible();
  await page.goto(await latestLink(email));
}

test("a parent signs in with a link and sees only their own family", async ({ page }) => {
  await signInAs(page, "portal-mom@example.com");
  await expect(page.getByRole("heading", { name: "Hi, Pat" })).toBeVisible({ timeout: 20000 });
  await expect(page).toHaveURL(/\/portal$/);
  await expect(page.getByRole("heading", { name: "Ava Portal" }).or(page.getByText("Ava Portal").first())).toBeVisible();
  await expect(page.getByText("Waiver signed")).toBeVisible();
  const pay = page.getByRole("link", { name: /Pay Invoice 5001, \$160\.00/ });
  await expect(pay).toHaveAttribute("href", PAY_URL);
  // A partly paid invoice asks only for what is left, and the balance is $160.00 + $50.00.
  await expect(page.getByRole("link", { name: /Pay Invoice 5002, \$50\.00/ })).toContainText("Pay $50.00");
  await expect(page.getByText("-$150.00")).toBeVisible();
  await expect(page.getByText("$210.00")).toBeVisible();
  await expect(page.getByText("A card is on file.")).toBeVisible();
  await expect(page.getByText("Zed Otherfamily")).toHaveCount(0);
  await expect(page.getByText("Invoice 9999")).toHaveCount(0);

  const schedule = page.getByRole("region", { name: "Schedule" });
  await expect(schedule.getByText("Robotics Club").first()).toBeVisible({ timeout: 15000 });
  await expect(schedule.getByText("Winter family night")).toBeVisible();
  await expect(page.getByText("Staff planning day")).toHaveCount(0);
  await schedule.getByRole("button", { name: "Month" }).click();
  await expect(schedule.getByRole("grid")).toBeVisible();

  await page.reload();
  await expect(page.getByRole("heading", { name: "Hi, Pat" })).toBeVisible({ timeout: 20000 });
  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(page.getByRole("heading", { name: "Parent sign in" })).toBeVisible();
});

test("a link opened on another device asks for the email, and works once", async ({ page, browser }) => {
  await page.goto("/portal");
  await page.getByLabel("Email").fill("portal-mom@example.com");
  await page.getByRole("button", { name: "Email me a sign-in link" }).click();
  await expect(page.getByRole("heading", { name: "Check your email" })).toBeVisible();
  const link = await latestLink("portal-mom@example.com");

  const other = await browser.newPage();
  await other.goto(link);
  await expect(other.getByRole("heading", { name: "Confirm your email" })).toBeVisible();
  await other.getByLabel("Email").fill("portal-mom@example.com");
  await other.getByRole("button", { name: "Sign in" }).click();
  await expect(other.getByRole("heading", { name: "Hi, Pat" })).toBeVisible({ timeout: 20000 });

  const replay = await browser.newPage();
  await replay.goto(link);
  await replay.getByLabel("Email").fill("portal-mom@example.com");
  await replay.getByRole("button", { name: "Sign in" }).click();
  await expect(replay.getByRole("alert").filter({ hasText: /\S/ })).toContainText("didn't work");
});

test("an email with no family gets a clear message, not someone else's data", async ({ page }) => {
  await signInAs(page, "stranger@example.com");
  await expect(page.getByText("We couldn't find a family for this email.")).toBeVisible({ timeout: 20000 });
});
