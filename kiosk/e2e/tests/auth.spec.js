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

  test('accents in a name are kept, and only the first letter of each word is made a capital', async ({ page }) => {
    await page.goto('/');
    await page.getByRole('button', { name: 'Create New Account' }).click();
    const box = page.getByRole('textbox', { name: 'First and Last Name' });
    for (const [typed, shown] of [['renée muñoz', 'Renée Muñoz'], ["ana o'brien-nuñez", "Ana O'Brien-Nuñez"], ['élan vega', 'Élan Vega']]) {
      await box.fill(typed);
      await expect(box).toHaveValue(shown);
    }
  });

  test('backspace fixes a mistyped PIN, signing in and making an account', async ({ page }) => {
    await page.goto('/');
    await page.getByRole('button', { name: 'Room Availability' }).click();
    await page.getByRole('button', { name: 'Back to PIN Login' }).click();
    await enterPin(page, '00');
    for (let i = 0; i < 2; i += 1) await page.getByRole('button', { name: /backspace|delete/i }).click();
    await enterPin(page, OWNER_PIN);
    await expect(page.getByRole('button', { name: 'Admin Panel' })).toBeVisible();
    await signOut(page);

    const pin = String(Date.now()).slice(-4);
    await page.getByRole('button', { name: 'Create New Account' }).click();
    await page.getByRole('textbox', { name: 'First and Last Name' }).fill(`Backspace Person ${pin}`);
    await page.getByPlaceholder('Email (optional', { exact: false }).fill(`b${pin}@example.com`);
    await page.getByRole('button', { name: 'Continue' }).click();
    await enterPin(page, `${pin.slice(0, 2)}9`);
    await page.getByRole('button', { name: /backspace|delete/i }).click();
    await enterPin(page, pin.slice(2));
    await page.getByRole('heading', { name: 'Confirm your PIN' }).waitFor();
    await enterPin(page, pin);
    await expect(page.getByRole('heading', { name: 'Clock In' })).toBeVisible();
  });
});
