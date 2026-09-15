import { test, expect } from '@playwright/test';
import { createEmployeeAccount } from './helpers.js';

// The core, highest-frequency flow in the whole app — everything else is
// secondary to "can someone actually clock in and out."
test('clock in, verify the session-in-progress state, then clock out', async ({ page }) => {
  await page.goto('/');
  // A fixed name/PIN here means a retry of this test (Playwright retries
  // failed tests, including this one, without a fresh emulator/Firestore
  // state) hits createAccount's real duplicate-name rejection from the
  // FIRST attempt's already-created account — the UI shows that rejection
  // inline on the create-account screen rather than advancing, and this
  // test doesn't check for it, so it just hangs waiting for a screen that
  // never comes. Unique per run avoids colliding with a previous attempt.
  const uniqueSuffix = Date.now().toString().slice(-4);
  await createEmployeeAccount(page, { name: `Playwright Clock Test ${uniqueSuffix}`, pin: uniqueSuffix });

  await page.getByRole('button', { name: 'Tutoring' }).click();

  // Tutoring entries are tied to a specific student — clicking Tutoring
  // doesn't clock in directly, it opens a student picker first. Add one
  // (rather than picking an existing student, which would make this test
  // depend on what other specs happened to create first) and select them.
  await expect(page.getByRole('heading', { name: 'Select Student' })).toBeVisible();
  await page.getByRole('button', { name: '+ Add New Student' }).click();
  await page.getByLabel('First Name *').fill('Clocktest');
  await page.getByLabel('Last Name *').fill(uniqueSuffix);
  await page.getByRole('button', { name: 'Add', exact: true }).click();
  await page.getByRole('button', { name: `Clocktest ${uniqueSuffix}` }).click();

  await expect(page.getByRole('heading', { name: 'Session in Progress' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Clock Out' })).toBeVisible();

  await page.getByRole('button', { name: 'Clock Out' }).click();
  await expect(page.getByText('Are you sure you want to clock out?')).toBeVisible();
  await page.getByRole('button', { name: 'Clock Out' }).last().click();

  // Session-notes prompt — Skip is always available and doesn't require
  // typing anything.
  await expect(page.getByRole('heading', { name: 'Session Notes' })).toBeVisible();
  await page.getByRole('button', { name: 'Skip' }).click();

  await expect(page.getByRole('heading', { name: 'Clock In' })).toBeVisible();
  await expect(page.getByText('Ready to clock in?')).toBeVisible();
});
