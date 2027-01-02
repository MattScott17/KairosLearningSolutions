import { test, expect } from '@playwright/test';
import { DateTime } from 'luxon';
import { enterPin } from './helpers.js';
import { db, entriesFor, getDoc, seedEntry, seedPerson, seedStudent, unique } from './seed.js';

// Ways work can quietly disappear: a wrong delete, two people with the same
// form open, a shift that ends while notes are typed, a closed tab, and a new
// version going live under an open screen. What the server does on its own is
// in functions/test/integration/dataLoss.test.js.

const ZONE = 'America/New_York'; // what e2e/global-setup.js stores

const signIn = async (page, person) => {
  await page.goto('/');
  await enterPin(page, person.pin);
  await expect(page.getByText(/^Hi, /)).toBeVisible();
};
const openAdmin = async (page, tab) => {
  await signIn(page, await seedPerson({ role: 'owner' }));
  await page.getByRole('button', { name: 'Admin Panel' }).click();
  if (tab) await page.getByRole('button', { name: tab, exact: true }).click();
};

test('a deleted time entry can be put back, hours and notes included', async ({ page }) => {
  const person = await seedPerson();
  const day = DateTime.now().setZone(ZONE).startOf('day');
  const id = await seedEntry(person, {
    clockIn: day.minus({ hours: 10 }).toUTC().toISO(), clockOut: day.minus({ hours: 8 }).toUTC().toISO(), totalHours: 2, notes: 'Fractions'
  });
  const entry = await getDoc('timeEntries', id);
  await db().doc(`deletedTimeEntries/${id}`).set({
    entryId: id, entry, deletedAt: new Date().toISOString(), deletedBy: 'Some Owner', reason: 'Wrong person'
  });
  await db().doc(`timeEntries/${id}`).delete();

  await openAdmin(page);
  await page.getByRole('button', { name: /Deleted Entries/ }).click();
  await expect(page.getByText(/Deleted by Some Owner on .*: Wrong person/)).toBeVisible();
  const putBack = page.getByRole('button', { name: new RegExp(`^Put back entry for ${person.name}`) });
  await putBack.click();
  await expect(page.getByText(`${person.name}'s time entry is back.`)).toBeVisible();
  await expect(putBack).toHaveCount(0);
  expect(await getDoc('timeEntries', id)).toMatchObject({ totalHours: 2, notes: 'Fractions', clockIn: entry.clockIn, clockOut: entry.clockOut });
});

test('notes typed while an owner ends the shift are saved with that shift', async ({ page }) => {
  const person = await seedPerson();
  await signIn(page, person);
  await page.getByRole('button', { name: 'Admin Work', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Session in Progress' })).toBeVisible();
  await page.getByRole('button', { name: 'Clock Out', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('textbox').fill('Called four families');

  const [shift] = await entriesFor(person.id);
  await db().doc(`timeEntries/${shift.id}`).update({ clockOut: new Date().toISOString(), totalHours: 0, clockOutReason: 'manual_clock_out' });
  await expect(page.getByRole('heading', { name: 'Session in Progress' })).toHaveCount(0);
  await dialog.getByRole('button', { name: /Clock Out|Save/ }).click();
  await expect(page.getByText('This shift was already clocked out. Your notes were saved with it.')).toBeVisible();
  const entries = await entriesFor(person.id);
  expect(entries).toHaveLength(1);
  expect(entries[0].notes).toBe('Called four families');
});

test('notes typed when the kiosk clocks the shift out stay on that shift', async ({ page }) => {
  const person = await seedPerson();
  await signIn(page, person);
  await page.getByRole('button', { name: 'Admin Work', exact: true }).click();
  await page.getByRole('button', { name: 'Clock Out', exact: true }).click();
  await page.getByRole('dialog').getByRole('textbox').fill('Half typed');
  const [shift] = await entriesFor(person.id);
  await db().doc(`timeEntries/${shift.id}`).update({
    clockOut: new Date().toISOString(), totalHours: 0, clockOutReason: 'auto_clock_out', isAutoClockOut: true, autoClockOutReason: 'end_of_day'
  });
  await expect.poll(async () => (await entriesFor(person.id))[0].notes).toBe('Half typed');
  // Other specs count the flagged shifts.
  await db().doc(`timeEntries/${shift.id}`).delete();
});

test('two owners change one person\'s rates: neither change is lost', async ({ page }) => {
  const person = await seedPerson();
  await db().doc(`rates/${person.id}`).set({ employeeId: person.id, tutoringRate: 20, teachingRate: 25, adminRate: 18 });
  await openAdmin(page, 'Pay Rates');
  const box = (label) => page.getByLabel(`${label} rate per hour for ${person.name}`);
  const save = page.getByRole('button', { name: /^Save/ }).first();

  // Different boxes: both are kept.
  await expect(box('Tutoring')).toHaveValue('20');
  await db().doc(`rates/${person.id}`).update({ teachingRate: 30 });
  await box('Tutoring').fill('22');
  await save.click();
  await expect.poll(() => getDoc('rates', person.id)).toMatchObject({ tutoringRate: 22, teachingRate: 30 });
  await expect(box('Teaching')).toHaveValue('30');

  // The same box: the second owner is told, and saving again is their choice.
  await db().doc(`rates/${person.id}`).update({ tutoringRate: 40, adminRate: 19 });
  await box('Tutoring').fill('23');
  await save.click();
  await expect(page.getByText(/Somebody else just changed the tutoring rate/)).toBeVisible();
  expect(await getDoc('rates', person.id)).toMatchObject({ tutoringRate: 40 });
  await expect(box('Tutoring')).toHaveValue('23');
  await expect(box('Admin')).toHaveValue('19');
  await save.click();
  await expect.poll(() => getDoc('rates', person.id)).toMatchObject({ tutoringRate: 23, adminRate: 19 });
});

test('a family\'s rate and email changed by two owners', async ({ page }) => {
  const kid = await seedStudent();
  await db().doc(`customerRates/${kid.id}`).set({ studentId: kid.id, studentName: kid.name, rate: 40, parentEmail: 'old@example.com' });
  await openAdmin(page, 'Billing');
  await page.getByRole('button', { name: /Rates/ }).last().click();
  const dialog = page.getByRole('dialog');
  const rate = dialog.getByText(kid.name, { exact: true }).locator('..').getByRole('spinbutton');
  await expect(rate).toHaveValue('40');
  await db().doc(`customerRates/${kid.id}`).update({ rate: 50, parentEmail: 'new@example.com' });
  await rate.fill('45');
  await dialog.getByRole('button', { name: /^Save/ }).click();
  await expect(page.getByText(/Somebody else just changed the rate/).first()).toBeVisible();
  expect(await getDoc('customerRates', kid.id)).toMatchObject({ rate: 50, parentEmail: 'new@example.com' });
  await expect(rate).toHaveValue('45');
  await dialog.getByRole('button', { name: /^Save/ }).click();
  await expect.poll(() => getDoc('customerRates', kid.id)).toMatchObject({ rate: 45, parentEmail: 'new@example.com' });
});

test('a lead edited by two people keeps both changes', async ({ page }) => {
  const tag = unique();
  const ref = await db().collection('leads').add({
    contactName: `Two Editors ${tag}`, contactPhone: '831-555-0100', contactEmail: `two-${tag}@example.com`,
    studentName: `Kid ${tag}`, studentGrade: '', subject: 'Math', status: 'new', reminderCount: 0,
    createdAt: new Date().toISOString(), updatedAt: new Date().toISOString()
  });
  await signIn(page, await seedPerson({ role: 'owner' }));
  await page.getByRole('button', { name: 'Client Intake' }).click();
  await page.getByRole('tab', { name: /^Leads/ }).click();
  await page.getByLabel('Search leads').fill(tag);
  await page.getByRole('button', { name: 'Edit', exact: true }).first().click();
  const dialog = page.getByRole('dialog');
  await ref.update({ contactPhone: '831-555-0111', studentName: `Renamed ${tag}` });
  await dialog.getByLabel('Contact Phone').fill('831-555-0122');
  await dialog.getByRole('button', { name: /^Save/ }).click();
  await expect(dialog.getByText(/Somebody else just changed the .*phone/)).toBeVisible();
  expect((await ref.get()).data().contactPhone).toBe('831-555-0111');
  await expect(dialog.getByLabel('Student Name')).toHaveValue(`Renamed ${tag}`);
  await dialog.getByRole('button', { name: /^Save/ }).click();
  await expect.poll(async () => (await ref.get()).data()).toMatchObject({ contactPhone: '831-555-0122', studentName: `Renamed ${tag}` });
});

test('saving Settings keeps what another owner changed in a box nobody touched here', async ({ page }) => {
  const ref = db().doc('settings/appSettings');
  const before = (await ref.get()).data();
  await openAdmin(page, 'Settings');
  const email = page.getByLabel(/^Owner Email/);
  await expect(email).toBeVisible();
  const subjects = [...(before.tutorSubjects || []), 'Chess'];
  await ref.update({ tutorSubjects: subjects });
  await email.fill('office@example.com');
  await page.getByRole('button', { name: /^Save Settings/ }).click();
  await expect.poll(async () => (await ref.get()).data()).toMatchObject({ ownerEmail: 'office@example.com', tutorSubjects: subjects });
  await expect(page.getByRole('button', { name: /Remove.*Chess/ })).toBeVisible();
  await ref.set(before);
});

test('website hours changed by two owners: the second one is told', async ({ page }) => {
  const ref = db().doc('settings/website');
  await openAdmin(page, 'Website');
  const save = page.getByRole('button', { name: 'Save hours' });
  const friday = page.getByRole('group', { name: 'Friday' });
  await friday.getByLabel('Friday status').selectOption('open');
  await save.click();
  await expect(page.getByText('Hours saved', { exact: true })).toBeVisible();
  const { hours } = (await ref.get()).data();
  const newer = hours.map((h) => (h.day === 'Monday' || h.day === 'mon' || h.day === 1 ? { ...h, closes: '17:15' } : h));
  expect(newer).not.toEqual(hours);
  await ref.update({ hours: newer });
  await friday.getByLabel('Friday closes').fill('15:00');
  await save.click();
  await expect(page.getByText(/Somebody else just changed the .*hours.*Leave the Website tab and come back/)).toBeVisible();
  expect((await ref.get()).data().hours).toEqual(newer);
});

test('closing the tab with typed notes asks first, and not when nothing is typed', async ({ page }) => {
  const person = await seedPerson();
  await signIn(page, person);
  await page.getByRole('button', { name: 'Admin Work', exact: true }).click();
  await page.getByRole('button', { name: 'Clock Out', exact: true }).click();
  const asks = () => page.evaluate(() => !window.dispatchEvent(new Event('beforeunload', { cancelable: true })));
  expect(await asks()).toBe(false);
  await page.getByRole('dialog').getByRole('textbox').fill('Not saved yet');
  expect(await asks()).toBe(true);
});

test('a screen whose files were replaced by a new version reloads instead of going blank', async ({ page }) => {
  // It only reloads with a connection, and a test machine may have none.
  await page.addInitScript(() => Object.defineProperty(navigator, 'onLine', { get: () => true }));
  await signIn(page, await seedPerson({ role: 'owner' }));
  // What Vercel answers for a file that is gone: the home page, not a script.
  await page.route(/pages\/AdminPanel\.jsx/, (route) => route.fulfill({ contentType: 'text/html', body: '<!doctype html>' }));
  const reloaded = page.waitForEvent('load');
  await page.getByRole('button', { name: 'Admin Panel' }).click();
  await reloaded;
  // Signed in still, and with the file still missing there is a way out.
  await page.getByRole('button', { name: 'Admin Panel' }).click();
  await expect(page.getByRole('heading', { name: 'This screen needs to reload' })).toBeVisible();
  await page.unroute(/pages\/AdminPanel\.jsx/);
  await page.getByRole('button', { name: 'Reload' }).click();
  await page.getByRole('button', { name: 'Admin Panel' }).click();
  await expect(page.getByRole('button', { name: 'Back to Dashboard' })).toBeVisible();
});
