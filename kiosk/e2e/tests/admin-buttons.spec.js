import { readFile } from 'node:fs/promises';
import { test, expect } from '@playwright/test';
import { DateTime } from 'luxon';
import { enterPin } from './helpers.js';
import { db, entriesFor, getDoc, seedEntry, seedPerson, seedStudent } from './seed.js';

// Every button in the owner's admin panel outside Classes (which has its own
// specs): Payroll, Rates, Billing, Students, Accounts, Tutors, Settings.

const ZONE = 'America/New_York'; // what e2e/global-setup.js stores
const today = () => DateTime.now().setZone(ZONE);
// Shifts seeded just after midnight. Before 2 AM they would be in the future,
// so use the day before.
const shiftDay = () => (today().hour < 2 ? today().minus({ days: 1 }) : today());
const at = (time, day = shiftDay()) => (
  DateTime.fromISO(`${day.toFormat('yyyy-MM-dd')}T${time}`, { zone: ZONE }).toUTC().toISO()
);

const openAdmin = async (page, tab = null) => {
  const owner = await seedPerson({ role: 'owner' });
  await page.goto('/');
  await enterPin(page, owner.pin);
  await page.getByRole('button', { name: 'Admin Panel' }).click();
  await expect(page.getByRole('button', { name: 'Back to Dashboard' })).toBeVisible();
  if (tab) await page.getByRole('button', { name: new RegExp(`^${tab}`) }).first().click();
  return owner;
};

const card = (page, person) => page.getByRole('button', { name: new RegExp(`^${person.name}`) });

// ---------------------------------------------------------------- Payroll

test('Add Entry saves the hours the form promised, and Cancel asks first', async ({ page }) => {
  const person = await seedPerson();
  const kid = await seedStudent();
  await openAdmin(page);
  await page.getByRole('button', { name: 'Add Entry' }).click();
  const dialog = page.getByRole('dialog', { name: 'Add Manual Time Entry' });
  const create = dialog.getByRole('button', { name: 'Create Entry' });
  await expect(create).toBeDisabled();
  const date = dialog.getByLabel('Date *');
  await expect(date).toHaveValue(today().toFormat('yyyy-MM-dd'));
  await expect(date).toHaveAttribute('max', today().toFormat('yyyy-MM-dd'));
  await dialog.getByLabel('Employee *').selectOption(person.id);

  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await page.getByRole('button', { name: 'Keep editing' }).click();
  await expect(dialog).toBeVisible();

  await create.click();
  await expect(dialog.getByText('Please select a student for tutoring entries.')).toBeVisible();
  await dialog.getByLabel('Student *').selectOption(kid.id);
  const yesterday = today().minus({ days: 1 });
  await dialog.getByLabel('Date *').fill(yesterday.toFormat('yyyy-MM-dd'));
  await dialog.getByLabel('Clock In Time *').fill('09:00');
  await dialog.getByLabel('Clock Out Time *').fill('10:40');
  // 1 h 40 min of tutoring: 1.67 to pay, 1.50 to bill.
  await expect(dialog.getByText('Hours to pay: 1.67')).toBeVisible();
  await expect(dialog.getByText('Hours to bill the family: 1.50')).toBeVisible();
  await dialog.getByLabel('Notes').fill('Kiosk was offline');
  await create.click();
  await expect(page.getByText('Manual time entry created successfully!')).toBeVisible();

  const [entry] = await entriesFor(person.id);
  expect(entry).toMatchObject({
    type: 'tutoring', studentId: kid.id, totalHours: 1.67, billedHours: 1.5, isManualEntry: true, notes: 'Kiosk was offline'
  });
  expect(Date.parse(entry.clockIn)).toBe(Date.parse(at('09:00', yesterday)));
});

test('Add Entry refuses a time that overlaps another entry', async ({ page }) => {
  const person = await seedPerson();
  const yesterday = today().minus({ days: 1 });
  await seedEntry(person, { clockIn: at('09:00', yesterday), clockOut: at('11:00', yesterday), totalHours: 2 });
  await openAdmin(page);
  await page.getByRole('button', { name: 'Add Entry' }).click();
  const dialog = page.getByRole('dialog', { name: 'Add Manual Time Entry' });
  await dialog.getByLabel('Employee *').selectOption(person.id);
  await dialog.getByLabel('Type *').selectOption('admin');
  await dialog.getByLabel('Date *').fill(yesterday.toFormat('yyyy-MM-dd'));
  await dialog.getByLabel('Clock In Time *').fill('10:30');
  await dialog.getByLabel('Clock Out Time *').fill('12:00');
  await dialog.getByRole('button', { name: 'Create Entry' }).click();
  await expect(dialog.getByText('This overlaps an existing time entry for this employee.')).toBeVisible();
  expect(await entriesFor(person.id)).toHaveLength(1);
});

test('employee card: search, open, Notes, Edit, edit history, Delete', async ({ page }) => {
  const person = await seedPerson();
  const id = await seedEntry(person, {
    clockIn: at('00:05'), clockOut: at('00:35'), totalHours: 0.5, notes: 'Read two chapters'
  });
  await openAdmin(page);
  await page.getByLabel('Search employees').fill('nobody like this');
  await expect(card(page, person)).toHaveCount(0);
  await page.getByLabel('Search employees').fill(person.name);
  await expect(card(page, person)).toContainText('0.50 hours (1 entry)');
  await card(page, person).click();
  await page.getByRole('button', { name: /^Notes/ }).click();
  await expect(page.getByText('Read two chapters')).toBeVisible();

  await page.getByRole('button', { name: `Edit entry for ${person.name}` }).click();
  const dialog = page.getByRole('dialog', { name: 'Edit Time Entry' });
  const save = dialog.getByRole('button', { name: 'Save Changes' });
  await expect(save).toBeDisabled();
  await dialog.getByLabel('Reason for Edit *').fill('Stayed later');
  await save.click();
  await expect(dialog.getByText('No changes to save', { exact: false })).toBeVisible();
  await dialog.getByLabel('Clock Out Time').fill('01:20');
  await save.click();
  await expect(page.getByText('Time entry updated successfully!')).toBeVisible();
  // 00:05 to 01:20 is 1 h 15 min.
  expect((await getDoc('timeEntries', id)).totalHours).toBe(1.25);
  await expect(card(page, person)).toContainText('1.25 hours (1 entry)');
  await page.getByRole('button', { name: /^Edited \(1\)/ }).click();
  await expect(page.getByText('Stayed later')).toBeVisible();

  await page.getByRole('button', { name: `Edit entry for ${person.name}` }).click();
  await page.getByRole('button', { name: 'Delete This Entry' }).click();
  await page.getByRole('dialog', { name: 'Delete time entry?' }).getByRole('button', { name: 'Cancel' }).click();
  expect(await getDoc('timeEntries', id)).toBeTruthy();
  await page.getByRole('button', { name: 'Delete This Entry' }).click();
  await page.getByRole('dialog', { name: 'Delete time entry?' }).getByRole('button', { name: 'Delete entry' }).click();
  const reason = page.getByRole('dialog', { name: 'Reason for deleting' });
  await reason.getByRole('button', { name: 'Delete entry' }).click();
  await expect(reason.getByText('A reason is required to delete a time entry')).toBeVisible();
  await reason.getByLabel('Reason').fill('Duplicate');
  await reason.getByRole('button', { name: 'Delete entry' }).click();
  await expect(page.getByText('Time entry deleted successfully!')).toBeVisible();
  expect(await getDoc('timeEntries', id)).toBeUndefined();
  expect(await getDoc('deletedTimeEntries', id)).toMatchObject({ reason: 'Duplicate' });
});

test('Fix Hours on an auto clock-out clears the alert once it is fixed', async ({ page }) => {
  const person = await seedPerson();
  const id = await seedEntry(person, {
    clockIn: at('00:00'), clockOut: at('00:45'), totalHours: 0.75, isAutoClockOut: true, autoClockOutReason: 'end_of_day'
  });
  await openAdmin(page);
  const alert = page.getByText(person.name, { exact: true }).locator('..').locator('..');
  await alert.getByRole('button', { name: 'Fix Hours' }).click();
  const dialog = page.getByRole('dialog', { name: 'Edit Time Entry' });
  await dialog.getByLabel('Clock Out Time').fill('00:30');
  await dialog.getByLabel('Reason for Edit *').fill('Left at half past');
  await dialog.getByRole('button', { name: 'Save Changes' }).click();
  await expect(page.getByText('Time entry updated successfully!')).toBeVisible();
  expect(await getDoc('timeEntries', id)).toMatchObject({ totalHours: 0.5, isAutoClockOut: false });
});

test('Export CSV and the history CSV carry the same hours as the screen', async ({ page }) => {
  const person = await seedPerson();
  await seedEntry(person, { clockIn: at('00:01'), clockOut: at('00:31'), totalHours: 0.5 });
  await seedEntry(person, { type: 'admin', clockIn: at('00:31'), clockOut: at('00:46'), totalHours: 0.25 });
  await openAdmin(page);
  await expect(card(page, person)).toContainText('0.75 hours (2 entries)');

  const read = async (press) => {
    const [download] = await Promise.all([page.waitForEvent('download'), press()]);
    const text = await readFile(await download.path(), 'utf8');
    return text.split('\n').find((line) => line.includes(person.name));
  };
  // Employee, tutoring, teaching, admin, total, auto-logout.
  const row = await read(() => page.getByRole('button', { name: 'Export CSV' }).click());
  expect(row.replaceAll('"', '')).toBe(`${person.name},0.00,0.50,0.25,0.75,No`);
  await page.getByRole('button', { name: 'Pay Period History' }).click();
  const past = await read(() => page.getByRole('button', { name: 'Download CSV' }).first().click());
  expect(past).toBe(row);
});

test('Email Report without an email key sends you to Settings and sends nothing', async ({ page }) => {
  await openAdmin(page);
  let sent = 0;
  page.on('request', (request) => { if (request.url().includes('/sendReportEmail')) sent += 1; });
  await page.getByRole('button', { name: 'Email Report' }).click();
  await expect(page.getByText('Please set Resend API key in settings first')).toBeVisible();
  expect(sent).toBe(0);
});

// ------------------------------------------------------------------ Rates

test('Save Rates stores each rate, and the employee sees pay worked out from them', async ({ page }) => {
  const person = await seedPerson();
  await seedEntry(person, { clockIn: at('00:01'), clockOut: at('02:31'), totalHours: 2.5 });
  await openAdmin(page, 'Rates');
  for (const [label, value] of [['Tutoring', '30'], ['Teaching', '22.5'], ['Admin', '18']]) {
    await page.getByLabel(`${label} rate per hour for ${person.name}`).fill(value);
  }
  await page.getByRole('button', { name: 'Save Rates' }).click();
  await expect(page.getByText('Rates updated successfully!')).toBeVisible();
  expect(await getDoc('rates', person.id)).toMatchObject({ tutoringRate: 30, teachingRate: 22.5, adminRate: 18 });
  await page.getByRole('button', { name: 'Save Rates' }).click();
  await expect(page.getByText('No rate changes to save.')).toBeVisible();

  await page.getByRole('button', { name: 'Back to Dashboard' }).click();
  await page.getByRole('button', { name: 'Sign Out' }).click();
  await enterPin(page, person.pin);
  await page.getByRole('button', { name: 'View Pay Period' }).click();
  // 2.5 h of teaching at $22.50.
  await expect(page.getByText('$56.25')).toBeVisible();
});

// ---------------------------------------------------------------- Billing

test('Billing: rates dialog saves, and every export button works', async ({ page }) => {
  const person = await seedPerson({ isTutor: true });
  const kid = await seedStudent();
  await seedEntry(person, {
    type: 'tutoring', studentId: kid.id, studentName: kid.name,
    clockIn: at('00:01'), clockOut: at('01:31'), totalHours: 1.5
  });
  await openAdmin(page, 'Billing');
  await expect(page.getByRole('heading', { name: 'Customer Billing', level: 2 })).toBeVisible();
  const buttons = await page.getByRole('main').getByRole('button').allInnerTexts().catch(() => []);
  test.info().annotations.push({ type: 'billing buttons', description: buttons.join(' | ') });
  await page.getByRole('button', { name: /Rates/ }).last().click();
  const dialog = page.getByRole('dialog');
  await dialog.getByText(kid.name, { exact: true }).locator('..').getByRole('spinbutton').fill('40');
  await dialog.getByRole('button', { name: /Save/ }).click();
  await expect(page.getByText('Customer rates updated successfully!')).toBeVisible();
  expect(await getDoc('customerRates', kid.id)).toMatchObject({ rate: 40 });
  // 1.5 h at $40.
  await expect(page.getByText('$60.00').first()).toBeVisible();

  const [csv] = await Promise.all([
    page.waitForEvent('download'), page.getByRole('button', { name: /CSV/ }).click()
  ]);
  const row = (await readFile(await csv.path(), 'utf8')).split('\n').find((line) => line.includes(kid.name));
  expect(row).toContain('60.00');
  const [pdf] = await Promise.all([
    page.waitForEvent('download'), page.getByRole('button', { name: /PDF/ }).click()
  ]);
  expect(pdf.suggestedFilename()).toMatch(/^customer-billing-.*\.pdf$/);
});

// --------------------------------------------------------------- Students

test('Students: filter, rename, archive and reactivate', async ({ page }) => {
  const kid = await seedStudent();
  await openAdmin(page, 'Students');
  await page.getByLabel('Search students').fill(kid.name);
  await page.getByRole('button', { name: `Rename ${kid.name}` }).click();
  await page.getByRole('button', { name: 'Cancel' }).click();
  await page.getByRole('button', { name: `Rename ${kid.name}` }).click();
  const box = page.getByRole('textbox', { name: /Name/ }).last();
  await box.fill(`${kid.name}x`);
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect.poll(async () => (await getDoc('students', kid.id)).name).toBe(`${kid.name}x`);

  await page.getByRole('button', { name: `More actions for ${kid.name}x` }).click();
  await page.getByRole('menuitem', { name: 'Archive' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Archive' }).click();
  await expect.poll(async () => (await getDoc('students', kid.id)).isActive).toBe(false);
  const filters = page.getByRole('group', { name: 'Filter students' });
  await filters.getByRole('button', { name: 'Active' }).click();
  await expect(page.getByRole('button', { name: `Rename ${kid.name}x` })).toHaveCount(0);
  await filters.getByRole('button', { name: 'Archived' }).click();
  await page.getByRole('button', { name: `More actions for ${kid.name}x` }).click();
  await page.getByRole('menuitem', { name: 'Reactivate' }).click();
  await expect.poll(async () => (await getDoc('students', kid.id)).isActive).toBe(true);
});

// --------------------------------------------------------------- Accounts

test('Accounts: name, email, tutor role, PIN reset, deactivate and reactivate', async ({ page }) => {
  const person = await seedPerson();
  await openAdmin(page, 'Accounts');
  await page.getByLabel('Search accounts').fill(person.name);

  await page.getByRole('button', { name: `Edit name, ${person.name}` }).click();
  await page.getByLabel(`Name for ${person.name}`).fill(`${person.name}x`);
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByText('Account name updated.')).toBeVisible();
  const name = `${person.name}x`;

  await page.getByRole('button', { name: 'No email — click to add' }).click();
  await page.getByLabel(`Email for ${name}`).fill('button@example.com');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByText('Email updated.')).toBeVisible();

  const more = async (item) => {
    await page.getByRole('button', { name: `More actions for ${name}` }).click();
    await page.getByRole('menuitem', { name: item }).click();
  };
  await more('Set as tutor');
  await expect.poll(async () => (await getDoc('users', person.id)).isTutor).toBe(true);
  await expect(page.getByText('Marked as tutor.')).toBeVisible();
  await more('Remove tutor role');
  await expect.poll(async () => (await getDoc('users', person.id)).isTutor).toBe(false);

  await page.getByRole('button', { name: 'Reset PIN' }).click();
  const dialog = page.getByRole('dialog', { name: 'Reset PIN' });
  await dialog.getByLabel('New PIN').fill('12');
  await dialog.getByRole('button', { name: 'Reset PIN' }).click();
  await expect(dialog.getByText('PIN must be exactly 4 digits.')).toBeVisible();
  const taken = new Set((await db().collection('pins').get()).docs.map((doc) => doc.id));
  const pin = Array.from({ length: 900 }, (_, i) => String(1100 + i)).find((value) => !taken.has(value));
  await dialog.getByLabel('New PIN').fill(pin);
  await dialog.getByRole('button', { name: 'Reset PIN' }).click();
  await expect(page.getByText(`PIN updated for ${name}.`)).toBeVisible();
  expect(await getDoc('pins', person.pin)).toBeUndefined();
  expect(await getDoc('pins', pin)).toMatchObject({ userId: person.id });

  await more('Deactivate');
  await page.getByRole('dialog').getByRole('button', { name: 'Deactivate' }).click();
  await expect.poll(async () => (await getDoc('users', person.id)).isActive).toBe(false);
  const filters = page.getByRole('group', { name: 'Filter accounts' });
  await filters.getByRole('button', { name: 'Active', exact: true }).click();
  await expect(page.getByRole('button', { name: `Edit name, ${name}` })).toHaveCount(0);
  await filters.getByRole('button', { name: 'Inactive' }).click();
  await more('Reactivate');
  await expect.poll(async () => (await getDoc('users', person.id)).isActive).toBe(true);
});

// --------------------------------------------------------------- Settings

test('Settings: adding and removing a subject saves, and leaving with unsaved edits asks', async ({ page }) => {
  await openAdmin(page, 'Settings');
  const before = (await getDoc('settings', 'appSettings')).tutorSubjects;
  const field = page.getByPlaceholder(/subject/i);
  await field.fill('Button Subject');
  await page.getByRole('button', { name: 'Add', exact: true }).click();
  await page.getByRole('button', { name: 'Rates', exact: true }).click();
  await page.getByRole('button', { name: 'Keep editing' }).click();
  await page.getByRole('button', { name: /^Save Settings/ }).click();
  await expect.poll(async () => (await getDoc('settings', 'appSettings')).tutorSubjects)
    .toEqual([...before, 'Button Subject']);
  await page.getByRole('button', { name: /Remove Button Subject/ }).click();
  await page.getByRole('button', { name: /^Save Settings/ }).click();
  await expect.poll(async () => (await getDoc('settings', 'appSettings')).tutorSubjects).toEqual(before);
});

test('Settings: the time zone can be changed, and every clock follows it', async ({ page }) => {
  await openAdmin(page, 'Settings');
  const picker = page.getByLabel('Time Zone');
  await expect(picker).toHaveValue(ZONE);
  await picker.selectOption('America/Los_Angeles');
  await page.getByRole('button', { name: /^Save/ }).first().click();
  try {
    await expect(page.getByText('Settings saved successfully!')).toBeVisible();
    expect((await getDoc('settings', 'appSettings')).timezone).toBe('America/Los_Angeles');
    const now = () => DateTime.now().setZone('America/Los_Angeles').toFormat('h:mm');
    await expect.poll(async () => (await page.locator('.admin-clock-time').innerText()) === now()).toBe(true);
  } finally {
    await db().collection('settings').doc('appSettings').update({ timezone: ZONE });
  }
});

test('Edit entry: an emptied box is pointed out, not skipped', async ({ page }) => {
  const person = await seedPerson();
  const id = await seedEntry(person, { clockIn: at('00:05'), clockOut: at('00:35'), totalHours: 0.5 });
  await openAdmin(page);
  await page.getByLabel('Search employees').fill(person.name);
  await card(page, person).click();
  await page.getByRole('button', { name: `Edit entry for ${person.name}` }).click();
  const dialog = page.getByRole('dialog', { name: 'Edit Time Entry' });
  await dialog.getByLabel('Reason for Edit *').fill('Still here');
  const save = dialog.getByRole('button', { name: 'Save Changes' });
  // Clock in moves too, so there is something to save.
  await dialog.getByLabel('Clock In Time').fill('00:06');
  await dialog.getByLabel('Clock Out Time').fill('');
  await save.click();
  await expect(dialog.getByRole('alert')).toContainText('Fill in both the clock out date and time.');
  await dialog.getByLabel('Clock Out Date').fill('');
  await expect(dialog.getByText('Leave clock out empty if still clocked in')).toHaveCount(0);
  await save.click();
  await expect(dialog.getByRole('alert')).toContainText('needs a clock out');
  await dialog.getByLabel('Clock In Date').fill('');
  await save.click();
  await expect(dialog.getByRole('alert')).toContainText('Fill in both the clock in date and time.');
  expect((await getDoc('timeEntries', id)).totalHours).toBe(0.5);
});

test('Edit entry: every date and time box counts, and Cancel asks before dropping a reason', async ({ page }) => {
  const person = await seedPerson();
  const id = await seedEntry(person, { clockIn: at('00:05'), clockOut: at('00:35'), totalHours: 0.5 });
  await openAdmin(page);
  await page.getByLabel('Search employees').fill(person.name);
  await card(page, person).click();
  await page.getByRole('button', { name: `Edit entry for ${person.name}` }).click();
  const dialog = page.getByRole('dialog', { name: 'Edit Time Entry' });
  await dialog.getByLabel('Reason for Edit *').fill('Wrong day');
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await page.getByRole('dialog', { name: 'Discard edit reason?' }).getByRole('button', { name: 'Keep editing' }).click();
  // Out before in is refused.
  await dialog.getByLabel('Clock In Time').fill('00:50');
  await dialog.getByRole('button', { name: 'Save Changes' }).click();
  await expect(dialog.getByRole('alert')).toBeVisible({ timeout: 15000 });
  expect((await getDoc('timeEntries', id)).totalHours).toBe(0.5);
  const before = shiftDay().minus({ days: 1 }).toFormat('yyyy-MM-dd');
  await dialog.getByLabel('Clock In Date').fill(before);
  await dialog.getByLabel('Clock Out Date').fill(before);
  await dialog.getByLabel('Clock Out Time').fill('03:20');
  await dialog.getByRole('button', { name: 'Save Changes' }).click();
  await expect(page.getByText('Time entry updated successfully!')).toBeVisible();
  const saved = await getDoc('timeEntries', id);
  expect(DateTime.fromISO(saved.clockIn, { zone: ZONE }).toFormat('yyyy-MM-dd HH:mm')).toBe(`${before} 00:50`);
  expect(saved.totalHours).toBe(2.5);
});

test('Accounts: Escape and Cancel leave the name and email alone', async ({ page }) => {
  const person = await seedPerson();
  await openAdmin(page, 'Accounts');
  await page.getByLabel('Search accounts').fill(person.name);
  for (const leave of ['Escape', 'Cancel']) {
    for (const [open, box] of [[`Edit name, ${person.name}`, `Name for ${person.name}`], ['No email — click to add', `Email for ${person.name}`]]) {
      await page.getByRole('button', { name: open }).click();
      const input = page.getByLabel(box);
      await input.fill('changed@example.com');
      if (leave === 'Escape') await input.press('Escape');
      else await page.getByRole('button', { name: 'Cancel', exact: true }).click();
      await expect(input).toHaveCount(0);
    }
  }
  expect((await getDoc('users', person.id)).name).toBe(person.name);
});

test('Students: a waiver that is not there says so instead of opening a blank tab', async ({ page }) => {
  const student = await seedStudent();
  await db().collection('students').doc(student.id).update({ hasSignedWaiver: true });
  await openAdmin(page, 'Students');
  await page.getByPlaceholder(/search/i).fill(student.name);
  await page.getByRole('button', { name: new RegExp(`${student.name}`) }).last().click();
  await page.getByRole('menuitem', { name: /waiver/i }).first().click();
  await expect(page.getByText('No signed waiver found for this student.', { exact: false })).toBeVisible();
});

test('Tutors tab: subjects can be changed and removed, and leaving one half done asks', async ({ page }) => {
  const tutor = await seedPerson({ isTutor: true });
  const other = await seedPerson({ isTutor: true });
  await openAdmin(page, 'Tutors');
  const box = page.locator('div').filter({ has: page.getByRole('button', { name: new RegExp(`availability for ${tutor.name}$`) }) }).last();
  await box.getByRole('button', { name: 'Edit' }).click();
  await page.getByRole('button', { name: '+ Add Subject' }).click();
  await page.getByRole('button', { name: '+ Add Subject' }).click();
  const selects = page.locator('main select, select');
  await selects.nth(0).selectOption('Writing');
  await selects.nth(1).selectOption('2nd');
  await selects.nth(2).selectOption('5th');
  await page.getByRole('button', { name: /^Remove .* row$/ }).last().click();
  const slot = page.getByRole('checkbox', { name: 'Tuesday 4:00 PM' });
  await slot.click();
  await slot.click();
  await page.getByRole('checkbox', { name: 'Tuesday 5:00 PM' }).click();
  await page.getByRole('button', { name: `View availability for ${other.name}` }).click();
  await page.getByRole('dialog', { name: 'Discard availability changes?' }).getByRole('button', { name: 'Keep editing' }).click();
  await page.getByRole('button', { name: /^Save/ }).click();
  await expect.poll(async () => getDoc('tutorAvailability', tutor.id)).toMatchObject({
    subjects: [{ subject: 'Writing', gradeMin: '2nd', gradeMax: '5th' }], weeklyAvailability: { tue: [17] }
  });
});

test('Settings: emails, pay period and keys save, and keys stay off the public record', async ({ page }) => {
  const ref = db().collection('settings').doc('appSettings');
  const secure = db().collection('secureSettings').doc('appSettings');
  const [before, secureBefore] = [(await ref.get()).data(), (await secure.get()).data()];
  try {
    await openAdmin(page, 'Settings');
    await page.getByLabel(/^Owner Email/).fill('boss@example.com');
    await page.getByLabel('Lead Notification Email').fill('leads@example.com');
    await page.getByLabel('Pay Period Length').selectOption('7');
    await page.getByLabel('Pay Period Reference Date').fill('2026-12-27');
    await page.locator('#settings-new-subject').fill('Chess');
    await page.locator('#settings-new-subject').press('Enter');
    await page.getByLabel(/^Resend API Key/).fill('re_secret_1');
    await page.getByLabel(/^QuickBooks Client ID/).fill('qb_public_1');
    await page.getByLabel('QuickBooks Client Secret').fill('qb_secret_1');
    await page.getByRole('button', { name: /^Save Settings/i }).click();
    await expect(page.getByText('Settings saved successfully!')).toBeVisible();
    const saved = (await ref.get()).data();
    expect(saved).toMatchObject({ payPeriodLengthDays: 7, payPeriodStartDate: '2026-12-27' });
    expect(saved.tutorSubjects).toContain('Chess');
    for (const secret of ['re_secret_1', 'qb_secret_1', 'qb_public_1']) expect(JSON.stringify(saved)).not.toContain(secret);
    expect((await secure.get()).data()).toMatchObject({ resendApiKey: 're_secret_1', quickbooksClientSecret: 'qb_secret_1' });

    await page.route('https://appcenter.intuit.com/**', (route) => route.fulfill({ body: 'QuickBooks sign in' }));
    await page.getByRole('button', { name: 'Connect to QuickBooks' }).click();
    await page.waitForURL(/appcenter\.intuit\.com/);
    expect(new URL(page.url()).searchParams.get('client_id')).toBe('qb_public_1');
  } finally {
    await ref.set(before);
    await secure.set(secureBefore || {});
  }
});
