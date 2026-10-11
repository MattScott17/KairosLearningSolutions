import { test, expect } from '@playwright/test';
import { enterPin } from './helpers.js';
import { OWNER_PIN } from '../global-setup.js';

// Classes, enrollment, invoicing setup and public registration, driven
// through the real UI against the emulator. Invoicing is OFF in the seeded
// settings, so nothing here ever talks to QuickBooks.

const FIRESTORE_REST = 'http://127.0.0.1:8080/v1/projects/kairostimetracker/databases/(default)/documents';
const SHOTS = process.env.CLASSES_SHOTS_DIR || '';

const shot = async (page, name) => {
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true });
};

// The emulator accepts "Bearer owner" as an admin bypass of the rules.
const seedStudent = async (id, name) => {
  const response = await fetch(`${FIRESTORE_REST}/students?documentId=${id}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer owner' },
    body: JSON.stringify({
      fields: {
        name: { stringValue: name },
        firstName: { stringValue: name.split(' ')[0] },
        lastName: { stringValue: name.split(' ').slice(1).join(' ') },
        isActive: { booleanValue: true },
        createdAt: { stringValue: new Date().toISOString() }
      }
    })
  });
  if (!response.ok && response.status !== 409) {
    throw new Error(`Could not seed student ${id}: ${response.status}`);
  }
};

const openClasses = async (page) => {
  await page.goto('/');
  await enterPin(page, OWNER_PIN);
  await page.getByRole('button', { name: 'Admin Panel' }).click();
  await page.getByRole('button', { name: /^Classes/ }).click();
  await expect(page.getByRole('heading', { name: 'Class Management' })).toBeVisible();
};

const createClass = async (page, { name, status = 'Open for registration' }) => {
  await page.getByRole('button', { name: 'New class' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Class name').fill(name);
  await dialog.getByLabel('Subject').selectOption('Writing');
  await dialog.getByRole('button', { name: 'Tuesday' }).click();
  await dialog.getByRole('button', { name: 'Thursday' }).click();
  await dialog.getByLabel('Start time').fill('15:30');
  await dialog.getByLabel('End time').fill('16:30');
  await dialog.getByLabel('First class date').fill('2099-10-13');
  await dialog.getByLabel('Last class date').fill('2099-11-12');
  await dialog.getByLabel('Number of seats').fill('2');
  await dialog.getByLabel('Status').selectOption({ label: status });
  await dialog.getByRole('radio', { name: /Per session/ }).check();
  await dialog.getByLabel('Price per session').fill('40');
  await shot(page, '02-class-form-filled');
  await dialog.getByRole('button', { name: 'Create class' }).click();
  await expect(page.getByText(name).first()).toBeVisible();
};

test('an owner can create a class and see it with its price and invoicing summary', async ({ page }) => {
  await openClasses(page);
  await shot(page, '01-classes-empty-or-list');

  const name = `E2E Writing Lab ${Date.now()}`;
  await createClass(page, { name });

  const row = page.locator('div', { hasText: name }).filter({ hasText: '$40.00 per session' }).first();
  await expect(row).toBeVisible();
  await expect(row.getByText('Invoiced weekly, in advance')).toBeVisible();
  await expect(row.getByText('0 of 2 seats')).toBeVisible();
  await shot(page, '03-classes-list');
});

test('class form validation shows field-level messages and keeps what was typed', async ({ page }) => {
  await openClasses(page);
  await page.getByRole('button', { name: 'New class' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Class name').fill('Half-finished class');
  await dialog.getByRole('button', { name: 'Create class' }).click();

  await expect(dialog.getByText('Choose at least one meeting day.')).toBeVisible();
  await expect(dialog.getByLabel('Class name')).toHaveValue('Half-finished class');
  await shot(page, '04-class-form-errors');
});

test('enrolling a student shows the consequences first, then seats them', async ({ page }) => {
  const studentId = `e2e-ava-${Date.now()}`;
  const studentName = `Ava E2E${Date.now() % 1000}`;
  await seedStudent(studentId, studentName);

  await openClasses(page);
  const name = `E2E Roster Class ${Date.now()}`;
  await createClass(page, { name });

  await page.locator('div', { hasText: name }).getByRole('button', { name: 'Roster' }).first().click();
  const roster = page.getByRole('dialog').first();
  await expect(roster.getByText('No students yet')).toBeVisible();

  await roster.getByRole('button', { name: 'Add student' }).click();
  const enroll = page.getByRole('dialog').last();
  await enroll.getByLabel('Student', { exact: true }).selectOption({ label: studentName });
  await enroll.getByLabel('Family email').fill('parent@example.com');

  await expect(enroll.getByText('Invoicing is turned off — no invoice will be created.')).toBeVisible();
  await shot(page, '05-enroll-consequence');
  await enroll.getByRole('button', { name: 'Enroll', exact: true }).click();

  await expect(roster.getByText(studentName)).toBeVisible();
  await expect(roster.getByText('Enrolled').first()).toBeVisible();
  await expect(roster.getByText('1 of 2 seats')).toBeVisible();
  await shot(page, '06-roster');
});

test('the Invoices tab explains that invoicing is off and offers setup, not an empty list', async ({ page }) => {
  await openClasses(page);
  await page.getByRole('tab', { name: /Invoices/ }).click();
  await expect(page.getByText('Invoicing is OFF', { exact: false }).first()).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Set up invoicing' })).toBeVisible();
  await shot(page, '07-invoices-setup');
});

test('public registration lists open classes and gives the same thank-you for an unknown email, which lands in the staff inbox', async ({ browser, page }) => {
  test.setTimeout(120_000);
  await openClasses(page);
  const name = `E2E Public Class ${Date.now()}`;
  await createClass(page, { name });

  const visitor = await (await browser.newContext()).newPage();
  await visitor.goto('/register');
  await expect(visitor.getByRole('heading', { name: 'Register for a class' })).toBeVisible();
  await shot(visitor, '08-register-initial');

  const card = visitor.getByRole('checkbox', { name: new RegExp(name) });
  await expect(card).toBeVisible();
  await expect(visitor.getByText('$40.00 per session').first()).toBeVisible();
  await expect(visitor.getByText('$75.00').first()).toBeVisible();
  await card.check();

  await visitor.getByLabel('Your full name *').fill('Pat Stranger');
  await visitor.getByLabel('Email *').fill(`stranger-${Date.now()}@example.com`);
  await visitor.getByLabel("Student's full name *").fill('Sam Stranger');
  await shot(visitor, '09-register-filled');
  await visitor.getByRole('button', { name: 'Submit registration' }).click();

  await expect(visitor.getByRole('heading', { name: 'Registration received' })).toBeVisible();
  await expect(visitor.getByText(/If everything matches our records/)).toBeVisible();
  await shot(visitor, '10-register-success');

  // The unrecognised submission is waiting for a human, not enrolled. The
  // owner's session is still active in this browser (one session per
  // account), so come back to it rather than logging in a second time.
  await page.goto('/');
  await page.getByRole('button', { name: 'Admin Panel' }).click();
  await page.getByRole('button', { name: /^Classes/ }).click();
  await page.getByRole('tab', { name: /Registrations/ }).click();
  await expect(page.getByText('Sam Stranger')).toBeVisible();
  await expect(page.getByText('We don’t have this email on file.').first()).toBeVisible();
  await shot(page, '11-registrations-inbox');
});

test('the public form is keyboard operable and does not scroll sideways on a phone', async ({ browser }) => {
  const context = await browser.newContext({ viewport: { width: 375, height: 760 } });
  const visitor = await context.newPage();
  await visitor.goto('/register');
  await expect(visitor.getByRole('heading', { name: 'Register for a class' })).toBeVisible();

  const firstCheckbox = visitor.getByRole('checkbox').first();
  await firstCheckbox.focus();
  await visitor.keyboard.press('Space');
  await expect(firstCheckbox).toBeChecked();

  const overflow = await visitor.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow).toBeLessThanOrEqual(0);
  await shot(visitor, '12-register-mobile');
});

test('submitting with nothing chosen keeps the visitor on the form with a clear reason', async ({ browser }) => {
  const visitor = await (await browser.newContext()).newPage();
  await visitor.goto('/register');
  await expect(visitor.getByRole('heading', { name: 'Register for a class' })).toBeVisible();
  await expect(visitor.getByText('Choose at least one class to continue.')).toBeVisible();
  await expect(visitor.getByRole('button', { name: 'Submit registration' })).toBeDisabled();
});
