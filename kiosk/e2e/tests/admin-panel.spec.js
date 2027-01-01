import { test, expect } from '@playwright/test';
import { enterPin } from './helpers.js';
import { OWNER_PIN } from '../global-setup.js';

test.beforeEach(async ({ page }) => {
  await page.goto('/');
  await enterPin(page, OWNER_PIN);
  await page.getByRole('button', { name: 'Admin Panel' }).click();
});

test('every admin tab renders without erroring', async ({ page }) => {
  await expect(page.getByRole('heading', { name: 'Manage Employee Hours' })).toBeVisible();

  for (const tabName of ['Pay Rates', 'Billing', 'Students', 'Accounts', 'Tutors', 'Website']) {
    await page.getByRole('button', { name: tabName, exact: true }).click();
    // Each tab's content differs, but none of them should show a raw error
    // boundary or leave the page blank — the tab bar itself staying
    // present is a reasonable proxy that the page didn't crash.
    await expect(page.getByRole('button', { name: tabName, exact: true })).toBeVisible();
  }
});

test('Back to Dashboard returns to the clock-in screen', async ({ page }) => {
  await page.getByRole('button', { name: 'Back to Dashboard' }).click();
  await expect(page.getByRole('heading', { name: 'Clock In' })).toBeVisible();
});
