import { test, expect } from '@playwright/test';
import { enterPin } from './helpers.js';
import { OWNER_PIN } from '../global-setup.js';
import { db } from './seed.js';
import { createRequire } from 'node:module';

const { FieldValue } = createRequire(import.meta.url)('firebase-admin/firestore');

// Admin > Website: what the public site shows from the kiosk. Hours save
// through the owner-only updateWebsiteContent callable to settings/website.

test.beforeEach(async ({ page }) => {
  await page.goto('/');
  await enterPin(page, OWNER_PIN);
  await page.getByRole('button', { name: 'Admin Panel' }).click();
  await page.getByRole('button', { name: 'Website', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Website' })).toBeVisible();
});

test('the owner can change the business hours and they stay saved', async ({ page }) => {
  const friday = page.getByRole('group', { name: 'Friday' });
  await friday.getByLabel('Friday status').selectOption('open');
  await friday.getByLabel('Friday opens').fill('10:00');
  await friday.getByLabel('Friday closes').fill('14:00');
  await page.getByRole('button', { name: 'Save hours' }).click();
  await expect(page.getByText('Hours saved', { exact: true })).toBeVisible();

  // A reload keeps the signed-in session on this device; sign in again only if it asks.
  await page.reload();
  const adminButton = page.getByRole('button', { name: 'Admin Panel' });
  const pinHeading = page.getByRole('heading', { name: 'Enter your PIN' });
  await expect(adminButton.or(pinHeading).first()).toBeVisible();
  if (await pinHeading.isVisible()) await enterPin(page, OWNER_PIN);
  await adminButton.click();
  await page.getByRole('button', { name: 'Website', exact: true }).click();
  const fridayAgain = page.getByRole('group', { name: 'Friday' });
  await expect(fridayAgain.getByLabel('Friday status')).toHaveValue('open');
  await expect(fridayAgain.getByLabel('Friday opens')).toHaveValue('10:00');
  await expect(fridayAgain.getByLabel('Friday closes')).toHaveValue('14:00');

  // Put it back so other runs start from the usual week.
  await fridayAgain.getByLabel('Friday status').selectOption('appointment');
  await page.getByRole('button', { name: 'Save hours' }).click();
  await expect(page.getByText('Hours saved', { exact: true })).toBeVisible();
});

test('a day that closes before it opens is not saved', async ({ page }) => {
  const monday = page.getByRole('group', { name: 'Monday' });
  await monday.getByLabel('Monday opens').fill('18:00');
  await monday.getByLabel('Monday closes').fill('09:00');
  await page.getByRole('button', { name: 'Save hours' }).click();
  await expect(monday.getByText('Monday has to close after it opens.')).toBeVisible();
});

test('the owner can add a date to the school calendar and it stays saved', async ({ page }) => {
  const calendar = page.getByRole('region', { name: 'School calendar' });
  await calendar.getByRole('button', { name: 'Add a date' }).click();
  const row = calendar.getByRole('listitem', { name: /^Date \d+$/ });
  await row.getByPlaceholder('Name, like Winter break').fill('Teacher training day');
  const added = calendar.getByRole('listitem', { name: 'Teacher training day' });
  await added.getByLabel('Start of Teacher training day').fill('2027-02-12');
  await calendar.getByRole('button', { name: 'Save calendar' }).click();
  await expect(calendar.getByText('Calendar saved', { exact: true })).toBeVisible();

  await page.getByRole('button', { name: 'Hours', exact: true }).click();
  await page.getByRole('button', { name: 'Website', exact: true }).click();
  const again = page.getByRole('region', { name: 'School calendar' }).getByRole('listitem', { name: 'Teacher training day' });
  await expect(again.getByLabel('Start of Teacher training day')).toHaveValue('2027-02-12');
  await expect(again.getByLabel('Type of Teacher training day')).toHaveValue('holiday');

  // Put it back so other runs start from the same list.
  await again.getByRole('button', { name: 'Remove Teacher training day' }).click();
  await page.getByRole('region', { name: 'School calendar' }).getByRole('button', { name: 'Save calendar' }).click();
  await expect(page.getByText('Calendar saved', { exact: true })).toBeVisible();
});

test('a calendar date that ends before it starts is not saved', async ({ page }) => {
  const calendar = page.getByRole('region', { name: 'School calendar' });
  const winter = calendar.getByRole('listitem', { name: 'Winter break' });
  await winter.getByLabel('End of Winter break').fill('2026-12-01');
  await calendar.getByRole('button', { name: 'Save calendar' }).click();
  await expect(winter.getByText('"Winter break" has to end on or after it starts.')).toBeVisible();
});

test('the owner can change a price and it stays saved', async ({ page }) => {
  const prices = page.getByRole('region', { name: 'Prices' });
  await prices.getByLabel('Full program, per month').fill('1,850');
  await prices.getByLabel('Level B, 48 hours').fill('1425');
  await prices.getByRole('button', { name: 'Save prices' }).click();
  await expect(prices.getByText('Prices saved', { exact: true })).toBeVisible();

  await page.getByRole('button', { name: 'Hours', exact: true }).click();
  await page.getByRole('button', { name: 'Website', exact: true }).click();
  const again = page.getByRole('region', { name: 'Prices' });
  await expect(again.getByLabel('Full program, per month')).toHaveValue('1850');
  await expect(again.getByLabel('Level B, 48 hours')).toHaveValue('1425');

  // Put them back for other runs.
  await again.getByLabel('Full program, per month').fill('1800');
  await again.getByLabel('Level B, 48 hours').fill('1399');
  await again.getByRole('button', { name: 'Save prices' }).click();
  await expect(again.getByText('Prices saved', { exact: true })).toBeVisible();
});

test('an empty price is not saved and is pointed out', async ({ page }) => {
  const prices = page.getByRole('region', { name: 'Prices' });
  await prices.getByLabel('Core program, per month').fill('');
  await prices.getByLabel('Level D, 100 hours').fill('lots');
  await prices.getByRole('button', { name: 'Save prices' }).click();
  await expect(prices.getByText(/Enter a price for Early Learners core program/)).toBeVisible();
  await expect(prices.getByText('Enter a price for Level D, 100 hours.')).toBeVisible();
});

test('the owner can add a summer program and it stays saved', async ({ page }) => {
  const summer = page.getByRole('region', { name: 'Summer programs' });
  await summer.getByRole('button', { name: 'Add a program' }).click();
  await summer.getByLabel('Name of Program 1').fill('Back-to-School Boot Camp');
  const camp = summer.getByRole('listitem', { name: 'Back-to-School Boot Camp' });
  await camp.getByLabel('Dates of Back-to-School Boot Camp').fill('July 19 to 23');
  await camp.getByRole('button', { name: 'Add a price' }).click();
  await camp.getByLabel('Back-to-School Boot Camp prices 1, label').fill('One week');
  await camp.getByLabel('Back-to-School Boot Camp prices 1', { exact: true }).fill('$185');
  await summer.getByRole('button', { name: 'Save summer programs' }).click();
  await expect(summer.getByText('Summer programs saved', { exact: true })).toBeVisible();

  await page.getByRole('button', { name: 'Hours', exact: true }).click();
  await page.getByRole('button', { name: 'Website', exact: true }).click();
  const again = page.getByRole('region', { name: 'Summer programs' });
  await expect(again.getByLabel('Dates of Back-to-School Boot Camp')).toHaveValue('July 19 to 23');
  await expect(again.getByLabel('Back-to-School Boot Camp prices 1', { exact: true })).toHaveValue('$185');

  // Clear it for other runs.
  await again.getByRole('button', { name: 'Remove Back-to-School Boot Camp' }).click();
  await again.getByRole('button', { name: 'Save summer programs' }).click();
  await expect(again.getByText('Summer programs saved', { exact: true })).toBeVisible();
});

test('a summer program without dates is not saved and is pointed out', async ({ page }) => {
  const summer = page.getByRole('region', { name: 'Summer programs' });
  await summer.getByRole('button', { name: 'Add a program' }).click();
  await summer.getByLabel('Name of Program 1').fill('Music Camp');
  await summer.getByRole('button', { name: 'Save summer programs' }).click();
  await expect(summer.getByRole('alert').filter({ hasText: 'Add the dates for "Music Camp"' })).toBeVisible();
  await expect(summer.getByText('Summer programs saved', { exact: true })).toHaveCount(0);
});

test('every box of a summer program saves, and a time row can be removed', async ({ page }) => {
  const summer = page.getByRole('region', { name: /summer/i });
  await summer.getByLabel('Summer of').fill('2028');
  await summer.getByLabel('Intro (optional)').fill('Two weeks of fun.');
  await summer.getByRole('button', { name: 'Add a program' }).click();
  await summer.getByPlaceholder('Back-to-School Boot Camp').last().fill('Test Camp');
  await summer.getByLabel('Dates of Test Camp').fill('July 1 to 5');
  await summer.getByLabel('Description of Test Camp').fill('Reading and art.');
  await summer.getByLabel('Note for Test Camp').fill('Call first.');
  const camp = summer.getByRole('listitem', { name: 'Test Camp' });
  for (const n of [1, 2]) {
    if (!(await camp.getByLabel(`Test Camp times ${n}, label`).count())) await camp.getByRole('button', { name: 'Add a time' }).click();
    await camp.getByLabel(`Test Camp times ${n}, label`).fill(`Session ${n}`);
    await camp.getByLabel(`Test Camp times ${n}`, { exact: true }).fill(`${n} PM`);
  }
  await camp.getByRole('group', { name: 'Times' }).getByRole('button', { name: 'Remove', exact: true }).first().click();
  if (!(await camp.getByLabel('Test Camp prices 1, label').count())) await camp.getByRole('button', { name: 'Add a price' }).click();
  await camp.getByLabel('Test Camp prices 1, label').fill('One week');
  await camp.getByLabel('Test Camp prices 1', { exact: true }).fill('$185');
  await summer.getByRole('button', { name: /^Save/ }).click();
  await expect(summer.getByText(/saved/i).last()).toBeVisible();
  const ref = db().collection('settings').doc('website');
  const saved = (await ref.get()).data().summer;
  expect(saved).toMatchObject({ year: 2028, intro: 'Two weeks of fun.' });
  expect(saved.programs.find((p) => p.title === 'Test Camp')).toMatchObject({
    dates: 'July 1 to 5', description: 'Reading and art.', note: 'Call first.',
    times: [{ label: 'Session 2', value: '2 PM' }], prices: [{ label: 'One week', value: '$185' }]
  });
  await ref.update({ summer: FieldValue.delete() });
});
