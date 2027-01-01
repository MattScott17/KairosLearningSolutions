import { test, expect } from '@playwright/test';
import { DateTime } from 'luxon';
import { enterPin } from './helpers.js';
import { entriesFor, getDoc, seedEntry, seedPerson, seedStudent, unique } from './seed.js';

// Places where a person who has never seen the kiosk would have got stuck,
// lost work, or thought something happened when it hadn't.

const signIn = async (page, person) => {
  await page.goto('/');
  await enterPin(page, person.pin);
  await expect(page.getByText(/^Hi, /)).toBeVisible();
};
const inProgress = (page) => page.getByRole('heading', { name: 'Session in Progress' });
const button = (page, name) => page.getByRole('button', { name, exact: true });

// A full screen iPad, a small laptop, and a laptop with browser bars.
for (const [width, height] of [[1180, 820], [1280, 720], [1366, 650]]) {
  test(`sign in: every key and Create New Account fit on a ${width} by ${height} screen`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await page.goto('/');
    for (const name of ['1', '0', 'Delete last digit', 'Create New Account']) {
      await expect(button(page, name)).toBeInViewport({ ratio: 1 });
    }
  });
}

test('a tutor goes from one student straight to the next', async ({ page }) => {
  const person = await seedPerson();
  const first = await seedStudent(`First ${unique()}`);
  const second = await seedStudent(`Second ${unique()}`);
  await signIn(page, person);
  await button(page, 'Tutoring').click();
  await page.getByRole('button', { name: first.name }).click();
  await expect(inProgress(page)).toBeVisible();

  await button(page, 'Next Student').click();
  const dialog = page.getByRole('dialog', { name: 'Next Student' });
  await dialog.getByLabel('Session notes (optional)').fill('Read two chapters');
  await dialog.getByRole('button', { name: 'Next Student' }).click();
  await page.getByRole('button', { name: second.name }).click();
  await expect(inProgress(page)).toBeVisible();

  await expect.poll(async () => (await entriesFor(person.id)).length).toBe(2);
  const [a, b] = await entriesFor(person.id);
  expect(a).toMatchObject({ studentId: first.id, notes: 'Read two chapters' });
  expect(a.clockOut).toBeTruthy();
  expect(b).toMatchObject({ studentId: second.id, clockOut: null });
});

test('forgetting to clock out does not stop the next clock in, and the shift stays flagged', async ({ page }) => {
  const person = await seedPerson();
  const start = DateTime.now().setZone('America/New_York').minus({ days: 2 }).set({ hour: 8, minute: 0, second: 0, millisecond: 0 });
  const iso = (at) => at.toUTC().toISO();
  const id = await seedEntry(person, {
    type: 'teaching', clockIn: iso(start), clockOut: iso(start.set({ hour: 20 })),
    totalHours: 12, isAutoClockOut: true, autoClockOutReason: 'twelve_hour_limit'
  });
  await page.goto('/');
  await enterPin(page, person.pin);
  const dialog = page.getByRole('dialog', { name: 'Forgot to Clock Out?' });
  await page.setViewportSize({ width: 1180, height: 750 });
  for (const name of ['Do This Later', 'Confirm Time Entry']) {
    await expect(dialog.getByRole('button', { name })).toBeInViewport({ ratio: 1 });
  }
  await expect(page.getByText('You are currently clocked in')).toHaveCount(0);
  await dialog.getByRole('button', { name: 'Do This Later' }).click();
  await expect(dialog).toHaveCount(0);

  await button(page, 'Teaching').click();
  await expect(inProgress(page)).toBeVisible();
  expect(await getDoc('timeEntries', id)).toMatchObject({ isAutoClockOut: true, totalHours: 12 });
  await button(page, 'Clock Out').click();
  await page.getByRole('dialog').getByRole('button', { name: 'Clock Out' }).click();
  await expect(page.getByRole('heading', { name: 'Clock In', exact: true })).toBeVisible();

  await button(page, 'Sign Out').click();
  await enterPin(page, person.pin);
  await expect(dialog).toBeVisible();
});

test('leaving My Availability with unsaved hours asks first', async ({ page }) => {
  await signIn(page, await seedPerson({ isTutor: true }));
  await button(page, 'My Availability').click();
  await page.getByRole('checkbox', { name: 'Monday 9:00 AM' }).click();
  await button(page, 'My Pay').click();
  const ask = page.getByRole('dialog', { name: 'Leave without saving?' });
  await ask.getByRole('button', { name: 'Leave without saving' }).waitFor();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('checkbox', { name: 'Monday 9:00 AM' })).toBeChecked();
  await button(page, 'Sign Out').click();
  await ask.getByRole('button', { name: 'Leave without saving' }).click();
  await expect(page.getByRole('heading', { name: 'Enter your PIN' })).toBeVisible();
});

test('leaving the Website tab with unsaved changes asks first, and not after saving', async ({ page }) => {
  await signIn(page, await seedPerson({ role: 'owner' }));
  await button(page, 'Admin Panel').click();
  await button(page, 'Website').click();
  const sunday = page.getByLabel('Sunday status');
  await sunday.selectOption('appointment');
  await button(page, 'Students').click();
  const ask = page.getByRole('dialog', { name: 'Leave without saving?' });
  await expect(ask).toContainText('website hours');
  await page.keyboard.press('Escape');
  await expect(sunday).toHaveValue('appointment');
  await button(page, 'Save hours').click();
  await expect(page.getByText('Hours saved', { exact: true })).toBeVisible();
  await button(page, 'Students').click();
  await expect(ask).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Student Management' })).toBeVisible();
});

test('phone: the bottom bar does not cover the buttons of a popup', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await signIn(page, await seedPerson());
  await button(page, 'Teaching').click();
  await button(page, 'Clock Out').click();
  await page.getByRole('dialog').getByRole('button', { name: 'Clock Out' }).click({ timeout: 5000 });
  await expect(page.getByRole('heading', { name: 'Clock In', exact: true })).toBeVisible();
});
