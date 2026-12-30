import { test, expect } from '@playwright/test';
import { createRequire } from 'node:module';

// Parent portal end to end against the Auth, Firestore and Functions
// emulators: a parent asks for a sign-in link, opens it, and sees only their
// own family, with a Pay button on the unpaid invoice. Never touches the
// real project (see playwright.config.js).

const require = createRequire(import.meta.url);
const admin = require('firebase-admin');
const { getFirestore } = require('firebase-admin/firestore');

const PROJECT_ID = 'kairostimetracker';
const PAY_URL = 'https://connect.intuit.com/portal/app/CommerceNetwork/view/e2e-test-invoice';

let app;
let db;

test.beforeAll(async () => {
  process.env.FIRESTORE_EMULATOR_HOST = '127.0.0.1:8080';
  app = admin.initializeApp({ projectId: PROJECT_ID }, `parent-portal-${Date.now()}`);
  db = getFirestore(app);
  await db.doc('families/portal-mom@example.com').set({ contactName: 'Pat Portal', paymentMethodStatus: 'completed', knownStudentIds: ['portal-ava'] });
  await db.doc('students/portal-ava').set({ name: 'Ava Portal', isActive: true, hasSignedWaiver: true });
  await db.doc('students/portal-other').set({ name: 'Zed Otherfamily', isActive: true });
  await db.doc('families/portal-other@example.com').set({ contactName: 'Other', knownStudentIds: ['portal-other'] });
  await db.doc('invoices/portal-inv-1').set({
    kind: 'tuition', familyEmail: 'portal-mom@example.com', status: 'sent', payUrl: PAY_URL, quickbooksDocNumber: '5001',
    sentAt: '2026-12-01T00:00:00.000Z', lines: [{ description: 'Writing Lab, December', amountCents: 16000 }]
  });
  // $200.00 invoice with $150.00 already paid: $50.00 still owed.
  await db.doc('invoices/portal-inv-2').set({
    kind: 'tuition', familyEmail: 'portal-mom@example.com', status: 'sent', payUrl: PAY_URL, quickbooksDocNumber: '5002',
    quickbooksTotalCents: 20000, quickbooksBalanceCents: 5000,
    sentAt: '2026-12-02T00:00:00.000Z', lines: [{ description: 'Art, December', amountCents: 20000 }]
  });
});

test.afterAll(async () => {
  await app.delete();
});

// Reads the newest sign-in link the Auth emulator "sent" to this email.
const latestSignInLink = async (email) => {
  for (let attempt = 0; attempt < 20; attempt += 1) {
    const response = await fetch(`http://127.0.0.1:9099/emulator/v1/projects/${PROJECT_ID}/oobCodes`);
    const { oobCodes = [] } = await response.json();
    const match = oobCodes.filter((code) => code.email === email && code.requestType === 'EMAIL_SIGNIN').pop();
    if (match) return match.oobLink;
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error(`No sign-in link for ${email}`);
};

const signInAs = async (page, email) => {
  await page.goto('/portal');
  await page.getByLabel('Email').fill(email);
  await page.getByRole('button', { name: 'Email me a sign-in link' }).click();
  await expect(page.getByRole('heading', { name: 'Check your email' })).toBeVisible();
  await page.goto(await latestSignInLink(email));
};

test('a parent signs in with an email link and sees only their own family', async ({ page }) => {
  await signInAs(page, 'portal-mom@example.com');
  await expect(page.getByRole('heading', { name: 'Hi, Pat' })).toBeVisible({ timeout: 15000 });
  await expect(page).toHaveURL(/\/portal$/);
  await expect(page.getByText('Ava Portal')).toBeVisible();
  await expect(page.getByText('Waiver signed')).toBeVisible();
  await expect(page.getByText('A card is on file.')).toBeVisible();
  await expect(page.getByText('Zed Otherfamily')).toHaveCount(0);

  const pay = page.getByRole('link', { name: /Pay invoice 5001, \$160\.00/ });
  await expect(pay).toHaveAttribute('href', PAY_URL);
  await expect(pay).toHaveAttribute('target', '_blank');
  await expect(pay).toHaveAttribute('rel', /noopener/);

  // A partly paid invoice asks only for what is left.
  await expect(page.getByRole('link', { name: 'Pay invoice 5002, $50.00' })).toHaveText('Pay $50.00');
  await expect(page.getByText('Already paid')).toBeVisible();
  await expect(page.getByText('-$150.00')).toBeVisible();

  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect(page.getByRole('heading', { name: 'Parent sign in' })).toBeVisible();
});

test('an email that is not on file is told to call the office', async ({ page }) => {
  await signInAs(page, 'not-a-family@example.com');
  await expect(page.getByText('We could not find a family for this email. Please call the office.')).toBeVisible({ timeout: 15000 });
  await expect(page.getByText('Ava Portal')).toHaveCount(0);
});

test('a used sign-in link does not sign anyone in again', async ({ page, browser }) => {
  await page.goto('/portal');
  await page.getByLabel('Email').fill('portal-mom@example.com');
  await page.getByRole('button', { name: 'Email me a sign-in link' }).click();
  await expect(page.getByRole('heading', { name: 'Check your email' })).toBeVisible();
  const link = await latestSignInLink('portal-mom@example.com');
  await page.goto(link);
  await expect(page.getByRole('heading', { name: 'Hi, Pat' })).toBeVisible({ timeout: 15000 });

  // Same link again, from a different browser with nothing remembered.
  const other = await browser.newContext();
  const replay = await other.newPage();
  await replay.goto(link);
  await replay.getByLabel('Email').fill('portal-mom@example.com');
  await replay.getByRole('button', { name: 'Sign in' }).click();
  await expect(replay.getByText(/That link did not work/)).toBeVisible({ timeout: 15000 });
  await expect(replay.getByText('Ava Portal')).toHaveCount(0);
  await other.close();
});

test('the schedule shows the family classes and parent events, never staff-only events', async ({ page }) => {
  const day = (offset) => {
    const date = new Date();
    date.setDate(date.getDate() + offset);
    return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
  };
  const isoWeekday = (offset) => { const d = new Date(); d.setDate(d.getDate() + offset); return d.getDay() || 7; };
  const at = (offset, hour) => { const d = new Date(); d.setDate(d.getDate() + offset); d.setHours(hour, 0, 0, 0); return d.toISOString(); };
  await db.doc('classes/portal-class').set({
    name: 'Robotics Club', status: 'open', schedule: { weekdays: [isoWeekday(2)], startTime: '15:30', endTime: '16:30' },
    startDate: day(-20), endDate: day(40), cancelledDates: [day(9)]
  });
  await db.doc('enrollments/portal-class__portal-ava').set({ classId: 'portal-class', studentId: 'portal-ava', familyEmail: 'portal-mom@example.com', status: 'active' });
  await db.doc('enrollments/portal-class__portal-other').set({ classId: 'portal-class', studentId: 'portal-other', familyEmail: 'portal-other@example.com', status: 'active' });
  const event = (id, title, fields) => db.doc(`calendarEvents/${id}`).set({
    type: 'freeform', title, visibility: 'company', isCanceled: false, start: at(4, 17), end: at(4, 18), ...fields
  });
  await event('portal-ev-1', 'Winter family night', { parentVisible: true });
  await event('portal-ev-2', 'Staff planning day', {});

  await signInAs(page, 'portal-mom@example.com');
  await expect(page.getByRole('heading', { name: 'Hi, Pat' })).toBeVisible({ timeout: 15000 });
  const schedule = page.getByRole('region', { name: 'Schedule' });
  await expect(schedule.getByText('Robotics Club').first()).toBeVisible({ timeout: 15000 });
  await expect(schedule.getByText('Winter family night')).toBeVisible();
  await expect(schedule.getByText('No class')).toBeVisible();
  await expect(page.getByText('Staff planning day')).toHaveCount(0);
  await expect(page.getByText('Zed Otherfamily')).toHaveCount(0);

  await schedule.getByRole('button', { name: 'Month' }).click();
  await expect(schedule.getByRole('grid')).toBeVisible();
  await expect(page.getByText('Staff planning day')).toHaveCount(0);
});
