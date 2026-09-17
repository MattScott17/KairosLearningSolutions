import { test, expect } from '@playwright/test';
import { enterPin, createEmployeeAccount, signOut } from './helpers.js';
import { OWNER_PIN } from '../global-setup.js';

test.describe('Sign-in', () => {
  test('a new employee can create an account and lands on the clock-in screen', async ({ page }) => {
    await page.goto('/');
    // Unique per run — see the matching comment in clock-in-out.spec.js for
    // why a fixed name/PIN breaks on a Playwright retry.
    const uniqueSuffix = Date.now().toString().slice(-4);
    await createEmployeeAccount(page, { name: `Playwright New Employee ${uniqueSuffix}`, pin: uniqueSuffix });

    await expect(page.getByRole('heading', { name: 'Clock In' })).toBeVisible();
    await expect(page.getByText('Hi, Playwright')).toBeVisible();
  });

  test('an existing PIN logs back in', async ({ page }) => {
    await page.goto('/');
    await enterPin(page, OWNER_PIN);

    await expect(page.getByRole('button', { name: 'Admin Panel' })).toBeVisible();
  });

  test('a wrong PIN shows an error instead of logging in', async ({ page }) => {
    await page.goto('/');
    await enterPin(page, '0000');

    await expect(page.getByText(/invalid pin/i)).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Clock In' })).not.toBeVisible();
  });

  test('sign out returns to the PIN screen', async ({ page }) => {
    await page.goto('/');
    await enterPin(page, OWNER_PIN);
    await expect(page.getByRole('button', { name: 'Admin Panel' })).toBeVisible();

    await signOut(page);

    await expect(page.getByRole('heading', { name: 'Enter your PIN' })).toBeVisible();
  });
});
