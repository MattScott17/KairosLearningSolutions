import { test, expect } from '@playwright/test';
import { createEmployeeAccount } from './helpers.js';

// The core, highest-frequency flow in the whole app — everything else is
// secondary to "can someone actually clock in and out."
test('clock in, verify the session-in-progress state, then clock out', async ({ page }) => {
  await page.goto('/');
  await createEmployeeAccount(page, { name: 'Playwright Clock Test', pin: '3691' });

  await page.getByRole('button', { name: 'Tutoring' }).click();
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
