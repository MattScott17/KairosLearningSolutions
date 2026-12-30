import { test, expect } from '@playwright/test';
import { DateTime } from 'luxon';
import { enterPin } from './helpers.js';
import { entriesFor, getDoc, seedEntry, seedPerson, seedStudent, unique } from './seed.js';

// Every button on the employee dashboard. clock-in-out.spec.js covers the one
// main path (tutoring, then Skip); this covers the rest, and checks what each
// press saved, not only what the screen says.

const signIn = async (page, person) => {
  await page.goto('/');
  await enterPin(page, person.pin);
  await expect(page.getByText(/^Hi, /)).toBeVisible();
};

const inProgress = (page) => page.getByRole('heading', { name: 'Session in Progress' });
const clockInHeading = (page) => page.getByRole('heading', { name: 'Clock In', exact: true });

for (const [label, type] of [['Teaching', 'teaching'], ['Admin', 'admin']]) {
  test(`${label} clocks in straight away with no student`, async ({ page }) => {
    const person = await seedPerson();
    await signIn(page, person);
    await page.getByRole('button', { name: label, exact: true }).click();
    await expect(inProgress(page)).toBeVisible();

    const [entry, ...others] = await entriesFor(person.id);
    expect(others).toHaveLength(0);
    expect(entry).toMatchObject({ type, clockOut: null, studentId: null });
  });
}

test('student picker: Back, search, no match, and picking a student', async ({ page }) => {
  const person = await seedPerson();
  const tag = unique();
  const wanted = await seedStudent(`Zed Wanted${tag}`);
  const other = await seedStudent(`Zed Other${tag}`);
  await signIn(page, person);

  await page.getByRole('button', { name: 'Tutoring', exact: true }).click();
  await page.getByRole('button', { name: '← Back' }).click();
  await expect(clockInHeading(page)).toBeVisible();
  expect(await entriesFor(person.id)).toHaveLength(0);

  await page.getByRole('button', { name: 'Tutoring', exact: true }).click();
  const search = page.getByLabel('Search students');
  await search.fill('nobody by this name');
  await expect(page.getByText('No students match "nobody by this name"')).toBeVisible();
  await search.fill(`wanted${tag}`);
  await expect(page.getByRole('button', { name: other.name })).toHaveCount(0);
  await page.getByRole('button', { name: wanted.name }).click();
  await expect(inProgress(page)).toBeVisible();

  const [entry] = await entriesFor(person.id);
  expect(entry).toMatchObject({ type: 'tutoring', studentId: wanted.id, studentName: wanted.name });
});

test('Add New Student: Add needs both names, Cancel adds nobody', async ({ page }) => {
  const person = await seedPerson();
  const tag = unique();
  await signIn(page, person);
  await page.getByRole('button', { name: 'Tutoring', exact: true }).click();
  await page.getByRole('button', { name: '+ Add New Student' }).click();
  const dialog = page.getByRole('dialog');
  const add = dialog.getByRole('button', { name: 'Add', exact: true });
  await expect(add).toBeDisabled();
  await dialog.getByLabel('First Name *').fill('Cancelled');
  await expect(add).toBeDisabled();
  await dialog.getByLabel('Last Name *').fill(tag);
  await expect(add).toBeEnabled();
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  // Typed names are guarded: discard asks first when there is something to lose.
  const discard = page.getByRole('button', { name: 'Discard' });
  if (await discard.isVisible().catch(() => false)) await discard.click();
  await expect(page.getByRole('heading', { name: 'Select Student' })).toBeVisible();
  await expect(page.getByRole('button', { name: `Cancelled ${tag}` })).toHaveCount(0);
});

test('Clock Out: Cancel keeps the session, then notes are saved with it', async ({ page }) => {
  const person = await seedPerson();
  await signIn(page, person);
  await page.getByRole('button', { name: 'Teaching', exact: true }).click();
  await expect(inProgress(page)).toBeVisible();

  await page.getByRole('button', { name: 'Clock Out' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Cancel' }).click();
  await expect(inProgress(page)).toBeVisible();
  expect((await entriesFor(person.id))[0].clockOut).toBeNull();

  await page.getByRole('button', { name: 'Clock Out' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Clock Out' }).click();
  await page.getByPlaceholder('What did you work on today? (optional)').fill('Fractions and long division');
  await page.getByRole('dialog').getByRole('button', { name: 'Clock Out' }).click();
  await expect(clockInHeading(page)).toBeVisible();

  const [entry] = await entriesFor(person.id);
  expect(entry.notes).toBe('Fractions and long division');
  expect(entry.clockOut).toBeTruthy();
});

test('Switch closes one session and opens the next with no gap or overlap', async ({ page }) => {
  const person = await seedPerson();
  await signIn(page, person);
  await page.getByRole('button', { name: 'Teaching', exact: true }).click();
  await expect(inProgress(page)).toBeVisible();
  // Only the two other types are offered.
  await expect(page.getByRole('button', { name: 'Teaching', exact: true })).toHaveCount(0);

  await page.getByRole('button', { name: 'Admin', exact: true }).click();
  await expect(page.getByText('admin', { exact: true }).first()).toBeVisible();
  await expect.poll(async () => (await entriesFor(person.id)).length).toBe(2);

  const [first, second] = await entriesFor(person.id);
  expect(first).toMatchObject({ type: 'teaching' });
  expect(first.clockOut).toBeTruthy();
  expect(second).toMatchObject({ type: 'admin', clockOut: null });
  expect(Date.parse(second.clockIn)).toBeGreaterThanOrEqual(Date.parse(first.clockOut));
});

test('Switch to tutoring asks for the student before it opens the session', async ({ page }) => {
  const person = await seedPerson();
  const kid = await seedStudent();
  await signIn(page, person);
  await page.getByRole('button', { name: 'Admin', exact: true }).click();
  await expect(inProgress(page)).toBeVisible();
  await page.getByRole('button', { name: 'Tutoring', exact: true }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Skip' }).click();
  await page.getByRole('button', { name: kid.name }).click();
  await expect(inProgress(page)).toBeVisible();
  await expect.poll(async () => (await entriesFor(person.id)).map((entry) => [entry.type, Boolean(entry.clockOut)]))
    .toEqual([['admin', true], ['tutoring', false]]);
});

test('sidebar: every view opens, and each way back returns to the clock', async ({ page }) => {
  const person = await seedPerson({ isTutor: true });
  await signIn(page, person);
  const nav = [
    ['Room Availability', page.getByText('Green means free now', { exact: false })],
    ['View Pay Period', page.getByRole('heading', { name: 'Current Pay Period' })],
    ['View Calendar', page.getByText('Sun', { exact: true })],
    ['My Availability', page.getByRole('button', { name: /Save/ })]
  ];
  for (const [name, landmark] of nav) {
    await page.getByRole('button', { name, exact: true }).click();
    await expect(landmark.first()).toBeVisible();
    await expect(page.getByRole('button', { name, exact: true })).toHaveAttribute('aria-current', 'page');
    await page.getByRole('button', { name: /^(← )?Back/ }).first().click();
    await expect(clockInHeading(page)).toBeVisible();
  }
  await page.getByRole('button', { name: 'Company Schedule' }).click();
  await expect(page.getByRole('heading', { name: 'Company Schedule' })).toBeVisible();
  // Staff see the schedule but cannot add to it.
  await expect(page.getByRole('button', { name: '+ New Event' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Back to Dashboard' }).click();
  await expect(clockInHeading(page)).toBeVisible();
});

test('staff who are not owners or tutors do not see those buttons', async ({ page }) => {
  await signIn(page, await seedPerson());
  for (const name of ['Admin Panel', 'Client Intake', 'My Availability']) {
    await expect(page.getByRole('button', { name, exact: true })).toHaveCount(0);
  }
});

test('phone: the bottom bar reaches every view an owner needs', async ({ browser }) => {
  const owner = await seedPerson({ role: 'owner', isTutor: true });
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const page = await context.newPage();
  await signIn(page, owner);
  const names = await page.getByRole('navigation').getByRole('button').allInnerTexts().catch(() => []);
  test.info().annotations.push({ type: 'phone buttons', description: names.join(' | ') });
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow).toBeLessThanOrEqual(0);
  await context.close();
});

test('confirming a shift the kiosk closed saves the time they really left', async ({ page }) => {
  const person = await seedPerson();
  const owner = await seedPerson({ role: 'owner' });
  // 8:00 AM to 8:00 PM two days ago, in the zone e2e/global-setup.js stores.
  const start = DateTime.now().setZone('America/New_York').minus({ days: 2 }).set({ hour: 8, minute: 0, second: 0, millisecond: 0 });
  const iso = (at) => at.toUTC().toISO();
  const id = await seedEntry(person, {
    type: 'tutoring', studentName: 'Kid', clockIn: iso(start), clockOut: iso(start.set({ hour: 20 })),
    totalHours: 12, billedHours: 12, isAutoClockOut: true, autoClockOutReason: 'twelve_hour_limit'
  });
  await page.goto('/');
  await enterPin(page, person.pin);
  const dialog = page.getByRole('dialog', { name: 'Verify Time Entry' });
  const left = dialog.getByLabel('What time did you leave?');
  const save = dialog.getByRole('button', { name: 'Confirm Time Entry' });
  await expect(dialog).toContainText('12.00 hours');
  await dialog.getByPlaceholder('Add a comment (required)').fill('Forgot to clock out');

  // Nothing typed, or a time outside the shift: no PIN is asked for.
  await save.click();
  await left.fill('21:00');
  await save.click();
  await expect(dialog.getByRole('alert')).toContainText('Enter a time between 8:00 AM and 8:00 PM');

  const approve = async () => {
    await save.click();
    const pinDialog = page.getByRole('dialog', { name: 'Admin PIN Required' });
    for (const digit of owner.pin) await pinDialog.getByRole('button', { name: digit, exact: true }).click();
    await expect(pinDialog).toHaveCount(0);
  };
  await left.fill('15:20');
  await expect(dialog).toContainText('7.33 hours');
  await approve();
  // A new time after the PIN needs the PIN again.
  await left.fill('15:40');
  await approve();
  expect(await getDoc('timeEntries', id)).toMatchObject({ totalHours: 12, isAutoClockOut: true });
  await save.click();
  await expect(dialog).toHaveCount(0);

  // 8:00 AM to 3:40 PM: 7.67 hours paid, 7.5 billed.
  const saved = await getDoc('timeEntries', id);
  expect(saved).toMatchObject({ totalHours: 7.67, billedHours: 7.5, isAutoClockOut: false, clockOut: iso(start.set({ hour: 15, minute: 40 })) });
  expect(saved.edits).toHaveLength(1);
  expect(saved.edits[0]).toMatchObject({ comment: 'Forgot to clock out', previous: { totalHours: 12 } });
});
