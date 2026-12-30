import { test, expect } from '@playwright/test';
import { DateTime } from 'luxon';
import { enterPin } from './helpers.js';
import { db, seedPerson, unique } from './seed.js';

// The sign-in screen, Create Account, and the employee's own calendar.

const pinHeading = (page) => page.getByRole('heading', { name: 'Enter your PIN' });

test('PIN pad: delete fixes a wrong digit, and a wrong PIN clears and says so', async ({ page }) => {
  const person = await seedPerson();
  await page.goto('/');
  await enterPin(page, person.pin.slice(0, 2));
  await expect(page.getByText('2 of 4 digits entered')).toBeVisible();
  await page.getByRole('button', { name: 'Delete last digit' }).click();
  await expect(page.getByText('1 of 4 digits entered')).toBeVisible();
  await enterPin(page, person.pin.slice(1));
  await expect(page.getByText(/^Hi, /)).toBeVisible();
  await page.getByRole('button', { name: 'Sign Out' }).click();
  await expect(pinHeading(page)).toBeVisible();

  await enterPin(page, '0001'); // seeded PINs never start with 0
  await expect(page.getByRole('alert')).toBeVisible();
  await expect(page.getByText('0 of 4 digits entered')).toBeVisible();
});

test('Create Account: Back leaves nothing behind, and PINs that differ start over', async ({ page }) => {
  const name = `Backed Out ${unique()}`;
  await page.goto('/');
  await page.getByRole('button', { name: 'Create New Account' }).click();
  await page.getByRole('textbox', { name: 'First and Last Name' }).fill(name);
  await page.getByRole('button', { name: 'Continue' }).click();
  await enterPin(page, '7391');
  await page.getByRole('heading', { name: 'Confirm your PIN' }).waitFor();
  await enterPin(page, '7392');
  await expect(page.getByText('PINs do not match')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Confirm your PIN' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Back', exact: true }).click();
  await expect(pinHeading(page)).toBeVisible();
  const made = await db().collection('users').where('name', '==', name).get();
  expect(made.size).toBe(0);
});

test('calendar: month arrows and tapping a day', async ({ page }) => {
  const person = await seedPerson();
  await page.goto('/');
  await enterPin(page, person.pin);
  await page.getByRole('button', { name: 'View Calendar' }).click();
  const month = DateTime.now().setZone('America/New_York').startOf('month');
  const title = (date) => page.getByText(date.toFormat('LLLL yyyy'), { exact: true });
  await expect(title(month)).toBeVisible();
  await page.getByRole('button', { name: 'Previous month' }).click();
  const before = month.minus({ months: 1 });
  await expect(title(before)).toBeVisible();
  const day = page.getByRole('button', { name: `${before.set({ day: 15 }).toFormat('LLLL d, yyyy')}, no entries` });
  await day.click();
  await expect(day).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByText(before.set({ day: 15 }).toFormat('LLL d, yyyy'), { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Next month' }).click();
  await page.getByRole('button', { name: 'Next month' }).click();
  await expect(title(month.plus({ months: 1 }))).toBeVisible();
});
