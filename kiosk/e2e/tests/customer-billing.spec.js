import { test, expect } from '@playwright/test';
import { createRequire } from 'node:module';
import { readFile } from 'node:fs/promises';
import { enterPin } from './helpers.js';
import { OWNER_PIN } from '../global-setup.js';

// The weekly tutoring bill (Admin > Billing): what the screen and the CSV say,
// against figures worked out by hand. Emulator only.

const require = createRequire(import.meta.url);
const admin = require('firebase-admin');
const { getFirestore } = require('firebase-admin/firestore');
const { DateTime } = require('luxon');

let app;
let db;

// Days into this week (Monday is 0) at an hour, in the zone global-setup saves.
const thisWeek = (day, hour) => DateTime.now().setZone('America/New_York').startOf('week')
  .plus({ days: day }).set({ hour }).toUTC().toISO();

const session = (id, studentId, studentName, day, hours, extra = {}) => db.doc(`timeEntries/${id}`).set({
  employeeId: 'bill-tutor', employeeName: 'Bill Tutor', type: 'tutoring', studentId, studentName,
  clockIn: thisWeek(day, 10), clockOut: thisWeek(day, 14), totalHours: hours, notes: '', ...extra
});

const openBilling = async (page) => {
  await page.goto('/');
  await enterPin(page, OWNER_PIN);
  await page.getByRole('button', { name: 'Admin Panel' }).click();
  await page.getByRole('button', { name: 'Billing', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Customer Billing' }).first()).toBeVisible();
};

const csvRows = async (page) => {
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: 'Export CSV' }).click()
  ]);
  const text = await readFile(await download.path(), 'utf8');
  return text.split('\n').slice(1).map((row) => row.split(',').map((cell) => cell.replace(/^"|"$/g, '')));
};

test.beforeAll(() => {
  process.env.FIRESTORE_EMULATOR_HOST = '127.0.0.1:8080';
  app = admin.initializeApp({ projectId: 'kairostimetracker' }, `customer-billing-${Date.now()}`);
  db = getFirestore(app);
});
test.afterAll(async () => { await app.delete(); });
test.beforeEach(async () => {
  for (const name of ['timeEntries', 'customerRates']) {
    const snap = await db.collection(name).get();
    await Promise.all(snap.docs.map((doc) => doc.ref.delete()));
  }
});

//   Ava, $45.00 an hour: 1.25 h = $56.25 and 0.75 h = $33.75. Total 2.00 h, $90.00
//   Max, $52.50 an hour: 1.50 h = $78.75
//   No rate: 1.00 h, not billed
//   Everyone: 4.50 h, $168.75
test('the weekly bill, its sessions and the CSV match hand-worked amounts', async ({ page }) => {
  await db.doc('customerRates/bill-ava').set({ studentId: 'bill-ava', studentName: 'Ava Bill', rate: 45, parentEmail: '' });
  await db.doc('customerRates/bill-max').set({ studentId: 'bill-max', studentName: 'Max Bill', rate: 52.5, parentEmail: '' });
  await session('b1', 'bill-ava', 'Ava Bill', 0, 1.25);
  await session('b2', 'bill-ava', 'Ava Bill', 2, 0.75);
  await session('b3', 'bill-max', 'Max Bill', 1, 1.5);
  await session('b4', 'bill-none', 'Nora Rateless', 1, 1);
  // Never billed: teaching, still clocked in, zero hours, and last week.
  await session('b5', 'bill-ava', 'Ava Bill', 3, 2, { type: 'teaching' });
  await session('b6', 'bill-ava', 'Ava Bill', 3, 2, { clockOut: null });
  await session('b7', 'bill-ava', 'Ava Bill', 3, 0);
  await session('b8', 'bill-ava', 'Ava Bill', -1, 3);

  await openBilling(page);
  await expect(page.getByText('$168.75', { exact: true })).toBeVisible();
  await expect(page.getByText('4.50', { exact: true })).toBeVisible();
  await expect(page.getByText('$90.00', { exact: true })).toBeVisible();
  await expect(page.getByText('2.00 hrs × $45.00/hr')).toBeVisible();
  await expect(page.getByRole('cell', { name: '$56.25' })).toBeVisible();
  await expect(page.getByRole('cell', { name: '$33.75' })).toBeVisible();
  await expect(page.getByRole('cell', { name: '$78.75' })).toBeVisible();
  await expect(page.getByText('No rate set — not billed')).toHaveCount(1);

  const rows = (await csvRows(page)).map((row) => [row[0], row[5], row[6], row[7], row[8]]).sort();
  expect(rows).toEqual([
    ['Ava Bill', '0.75', '45.00', '33.75', 'yes'],
    ['Ava Bill', '1.25', '45.00', '56.25', 'yes'],
    ['Max Bill', '1.50', '52.50', '78.75', 'yes'],
    ['Nora Rateless', '1.00', '0.00', '0.00', 'NO']
  ]);
});

// $10.01 x 0.5 h = $5.005, which rounds half up to $5.01.
// $10.01 x 3.5 h = $35.035, which rounds half up to $35.04.
// Total $40.05.
test('session lines, total and CSV agree to the cent when a session lands on half a cent', async ({ page }) => {
  await db.doc('customerRates/bill-odd').set({ studentId: 'bill-odd', studentName: 'Odd Cents', rate: 10.01, parentEmail: '' });
  await session('o1', 'bill-odd', 'Odd Cents', 0, 0.5);
  await session('o2', 'bill-odd', 'Odd Cents', 1, 3.5);
  await openBilling(page);
  await expect.soft(page.getByRole('cell', { name: '$5.01' })).toBeVisible();
  await expect.soft(page.getByRole('cell', { name: '$35.04' })).toBeVisible();
  await expect.soft(page.getByText('$40.05', { exact: true }).first()).toBeVisible();
  expect.soft((await csvRows(page)).map((row) => row[7]).sort()).toEqual(['35.04', '5.01']);
});

test('saving only a parent email does not hide the "No rate set" warning', async ({ page }) => {
  await db.doc('students/bill-email').set({ name: 'Emmy Email', isActive: true });
  await session('e1', 'bill-email', 'Emmy Email', 0, 1);
  await openBilling(page);
  await expect(page.getByText('No rate set — not billed')).toHaveCount(1);
  await page.getByRole('button', { name: 'Family Rates' }).click();
  await page.getByRole('dialog').getByText('Emmy Email', { exact: true }).locator('..')
    .getByPlaceholder('parent@example.com').fill('emmy-mom@example.com');
  await page.getByRole('button', { name: 'Save All Rates' }).click();
  await expect(page.getByText('emmy-mom@example.com')).toBeVisible();
  await expect(page.getByText('No rate set — not billed')).toHaveCount(1);
});

test('a student with no rate can be fixed from their own bill', async ({ page }) => {
  await db.doc('students/bill-email').set({ name: 'Emmy Email', isActive: true });
  await session('e1', 'bill-email', 'Emmy Email', 0, 1);
  await openBilling(page);
  await page.getByRole('button', { name: 'Set rate for Emmy Email' }).click();
  const dialog = page.getByRole('dialog', { name: 'Family Rates' });
  // Only that student is listed.
  await expect(dialog.getByRole('spinbutton')).toHaveCount(1);
  await dialog.getByRole('spinbutton').fill('40');
  await dialog.getByRole('button', { name: 'Save All Rates' }).click();
  await expect(page.getByText('No rate set — not billed')).toHaveCount(0);
  await expect(page.getByText('$40.00').first()).toBeVisible();
});

test('an earlier week can be opened, exported and emailed, with an amount on every session', async ({ page }) => {
  await db.doc('customerRates/bill-ava').set({ studentId: 'bill-ava', studentName: 'Ava Bill', rate: 45, parentEmail: '' });
  await session('w0', 'bill-ava', 'Ava Bill', 0, 1);
  await session('w1', 'bill-ava', 'Ava Bill', -1, 1.25);
  await session('w2', 'bill-ava', 'Ava Bill', -7, 0.75);
  const before = (await db.doc('settings/appSettings').get()).data();
  await db.doc('settings/appSettings').set({ ownerEmail: 'owner@example.com', hasResendApiKey: true }, { merge: true });
  let sent;
  await page.route('**/sendReportEmail', async (route) => {
    if (route.request().method() === 'OPTIONS') return route.continue();
    sent = route.request().postDataJSON().data;
    return route.fulfill({ json: { result: { success: true } }, headers: { 'Access-Control-Allow-Origin': '*' } });
  });
  try {
    await openBilling(page);
    await expect(page.getByText('1.00 hrs × $45.00/hr')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Next week' })).toBeDisabled();
    await page.getByRole('button', { name: 'Previous week' }).click();

    const monday = DateTime.now().setZone('America/New_York').startOf('week').minus({ weeks: 1 });
    await expect(page.getByText(`Week of ${monday.toFormat('MMM d')} - ${monday.plus({ days: 6 }).toFormat('MMM d, yyyy')}`)).toBeVisible();
    // 1.25 h = $56.25 and 0.75 h = $33.75.
    await expect(page.getByText('2.00 hrs × $45.00/hr')).toBeVisible();
    expect((await csvRows(page)).map((row) => row[7]).sort()).toEqual(['33.75', '56.25']);

    await page.getByRole('button', { name: 'Email Report' }).click();
    await expect(page.getByText('Customer billing email sent successfully!')).toBeVisible();
    for (const text of [' $56.25 ', ' $33.75 ', 'Total Amount: $90.00', monday.toFormat('MM/dd/yyyy')]) {
      expect(sent.htmlBody.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').replaceAll(' :', ':')).toContain(text);
    }
    expect(sent.pdfFilename).toBe(`customer-billing-${monday.toISODate()}.pdf`);
    // The built-in PDF fonts garble letters like the "Ł" in a name.
    const pdf = Buffer.from(sent.pdfBase64, 'base64').toString('latin1');
    expect(pdf).toContain('/NotoSans');
    expect(pdf).toMatch(/ToUnicode/);

    await page.getByRole('button', { name: 'Next week' }).click();
    await expect(page.getByText('1.00 hrs × $45.00/hr')).toBeVisible();
  } finally {
    await db.doc('settings/appSettings').set(before);
  }
});

test('canceling the rates window throws the typed rate away', async ({ page }) => {
  await db.doc('students/bill-cancel').set({ name: 'Carl Cancel', isActive: true });
  await openBilling(page);
  const rate = page.getByRole('dialog').getByText('Carl Cancel', { exact: true }).locator('..').getByRole('spinbutton');
  await page.getByRole('button', { name: 'Family Rates' }).click();
  await expect(rate).toHaveValue('');
  await rate.fill('33');
  await page.getByRole('dialog').getByRole('button', { name: 'Cancel' }).click();
  await page.getByRole('dialog', { name: 'Discard rate changes?' }).getByRole('button', { name: /Discard/ }).click();
  await page.getByRole('button', { name: 'Family Rates' }).click();
  await expect(rate).toHaveValue('');
});
