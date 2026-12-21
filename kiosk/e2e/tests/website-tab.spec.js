import { test, expect } from '@playwright/test';
import { enterPin } from './helpers.js';
import { OWNER_PIN } from '../global-setup.js';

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
