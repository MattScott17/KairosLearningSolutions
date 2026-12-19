import { test, expect } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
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

const seedDocument = async (collection, fields, documentId = '') => {
  const suffix = documentId ? `?documentId=${encodeURIComponent(documentId)}` : '';
  const toValue = (value) => (typeof value === 'boolean' ? { booleanValue: value } : { stringValue: String(value) });
  const response = await fetch(`${FIRESTORE_REST}/${collection}${suffix}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer owner' },
    body: JSON.stringify({
      fields: Object.fromEntries(Object.entries(fields).map(([key, value]) => [key, toValue(value)]))
    })
  });
  if (!response.ok && response.status !== 409) {
    throw new Error(`Could not seed ${collection}: ${response.status}`);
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
  await expect(visitor.getByRole('heading', { name: 'Register for a class' })).toBeVisible({ timeout: 20_000 });
  await shot(visitor, '08-register-initial');

  const card = visitor.getByRole('checkbox', { name: new RegExp(name) });
  await expect(card).toBeVisible();
  await expect(visitor.getByText('$40.00 per session').first()).toBeVisible();
  // No fee levels have been saved in this studio, so no fee is advertised
  // and no invoice is promised.
  await expect(visitor.getByText(/Registration fee: \$/)).toHaveCount(0);
  await expect(visitor.getByText(/Our office will follow up about registration/)).toBeVisible();
  await card.check();

  await visitor.getByLabel('Your full name *').fill('Pat Stranger');
  await visitor.getByLabel('Email *').fill(`stranger-${Date.now()}@example.com`);
  await visitor.getByLabel("Student's full name *").fill('Sam Stranger');
  await shot(visitor, '09-register-filled');
  await visitor.getByRole('button', { name: 'Submit registration' }).click();

  await expect(visitor.getByRole('heading', { name: 'Registration received' })).toBeVisible();
  await expect(visitor.getByText(/received your registration for Sam Stranger/)).toBeVisible();
  await expect(visitor.getByText(/follow up within 1–2 business days/)).toBeVisible();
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
  await expect(visitor.getByRole('heading', { name: 'Register for a class' })).toBeVisible({ timeout: 20_000 });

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
  await expect(visitor.getByRole('heading', { name: 'Register for a class' })).toBeVisible({ timeout: 20_000 });
  await expect(visitor.getByText('Choose at least one class to continue.')).toBeVisible();
  await expect(visitor.getByRole('button', { name: 'Submit registration' })).toBeDisabled();
});

test('a recognised returning student waits for admin approval, then is enrolled when approved', async ({ browser, page }) => {
  test.setTimeout(120_000);
  const stamp = Date.now();
  const studentId = `e2e-known-${stamp}`;
  const studentName = `Kai Known${stamp % 1000}`;
  const email = `known-${stamp}@example.com`;
  await seedStudent(studentId, studentName);
  await seedDocument('families', { contactName: 'Pat Known' }, email);
  await seedDocument('leads', {
    contactEmail: email, studentName, linkedStudentId: studentId, contactName: 'Pat Known', status: 'new'
  });

  await openClasses(page);
  const name = `E2E Known Class ${stamp}`;
  await createClass(page, { name });

  const visitor = await (await browser.newContext()).newPage();
  await visitor.goto('/register');
  await visitor.getByRole('checkbox', { name: new RegExp(name) }).check();
  await visitor.getByLabel('Your full name *').fill('Pat Known');
  await visitor.getByLabel('Email *').fill(email);
  await visitor.getByLabel("Student's full name *").fill(studentName.toUpperCase());
  await visitor.getByRole('button', { name: 'Submit registration' }).click();
  // The visitor sees exactly the same confirmation as anyone else.
  await expect(visitor.getByRole('heading', { name: 'Registration received' })).toBeVisible();

  await page.goto('/');
  await page.getByRole('button', { name: 'Admin Panel' }).click();
  await page.getByRole('button', { name: /^Classes/ }).click();

  // Nothing was enrolled: the request waits in the Registrations inbox.
  await page.getByRole('tab', { name: /Registrations/ }).click();
  await expect(page.getByText('Recognised family — waiting for your approval.')).toBeVisible();
  await page.getByRole('button', { name: new RegExp(`Use ${studentName}`) }).click();
  const approve = page.getByRole('dialog');
  await approve.getByRole('button', { name: /^Enroll/ }).click();
  await expect(page.getByText(/enrolled in|awaiting/i).first()).toBeVisible();

  await page.getByRole('tab', { name: /^Classes/ }).click();
  await page.locator('div', { hasText: name }).getByRole('button', { name: 'Roster' }).first().click();
  const roster = page.getByRole('dialog').first();
  await expect(roster.getByText(studentName)).toBeVisible();
  await shot(page, '13-roster-after-approval');
});

test('an unknown email can only be converted to a lead or dismissed, never approved', async ({ browser, page }) => {
  test.setTimeout(120_000);
  await openClasses(page);
  const name = `E2E Inbox Class ${Date.now()}`;
  await createClass(page, { name });

  const visitor = await (await browser.newContext()).newPage();
  await visitor.goto('/register');
  await visitor.getByRole('checkbox', { name: new RegExp(name) }).check();
  await visitor.getByLabel('Your full name *').fill('Pat Unknown');
  await visitor.getByLabel('Email *').fill(`unknown-${Date.now()}@example.com`);
  await visitor.getByLabel("Student's full name *").fill('Una Unknown');
  await visitor.getByRole('button', { name: 'Submit registration' }).click();
  await expect(visitor.getByRole('heading', { name: 'Registration received' })).toBeVisible();

  await page.goto('/');
  await page.getByRole('button', { name: 'Admin Panel' }).click();
  await page.getByRole('button', { name: /^Classes/ }).click();
  await page.getByRole('tab', { name: /Registrations/ }).click();
  await expect(page.getByRole('button', { name: 'Convert to lead: Una Unknown' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Dismiss: Una Unknown' })).toBeVisible();
  await expect(page.getByRole('button', { name: /Approve & enroll.*Una Unknown/ })).toHaveCount(0);
});

test('the public registration page has no serious accessibility violations', async ({ browser }) => {
  const visitor = await (await browser.newContext()).newPage();
  await visitor.goto('/register');
  await expect(visitor.getByRole('heading', { name: 'Register for a class' })).toBeVisible({ timeout: 20_000 });
  const results = await new AxeBuilder({ page: visitor }).withTags(['wcag2a', 'wcag2aa']).analyze();
  const serious = results.violations.filter((violation) => ['serious', 'critical'].includes(violation.impact));
  expect(serious.map((violation) => `${violation.id}: ${violation.nodes.length} node(s)`)).toEqual([]);
});

test('the Classes admin screens, with their dialogs open, fit a phone and have no serious accessibility violations', async ({ browser }) => {
  test.setTimeout(180_000);
  const context = await browser.newContext({ viewport: { width: 375, height: 800 } });
  const page = await context.newPage();
  const stamp = Date.now();
  const studentId = `e2e-mobile-${stamp}`;
  const studentName = `Mia Mobile${stamp % 1000}`;
  await seedStudent(studentId, studentName);

  await page.goto('/');
  await enterPin(page, OWNER_PIN);
  await expect(page.getByRole('heading', { name: 'Clock In' })).toBeVisible();
  // On a phone the admin entry is in the bottom navigation bar.
  await page.getByRole('button', { name: 'Admin', exact: true }).last().click();
  await page.getByRole('button', { name: /^Classes/ }).click();
  await expect(page.getByRole('heading', { name: 'Class Management' })).toBeVisible();

  // The scrolling element in the admin shell is <main>, not the document, so
  // measure that (and any open dialog) for sideways overflow.
  const assertFits = async (label) => {
    const overflow = await page.evaluate(() => {
      const main = document.querySelector('main');
      const dialogs = Array.from(document.querySelectorAll('[role="dialog"]'));
      return {
        main: main ? main.scrollWidth - main.clientWidth : 0,
        dialogs: dialogs.map((dialog) => dialog.scrollWidth - dialog.clientWidth)
      };
    });
    expect(overflow.main, `${label}: main overflows`).toBeLessThanOrEqual(0);
    for (const value of overflow.dialogs) expect(value, `${label}: dialog overflows`).toBeLessThanOrEqual(0);
  };
  const assertAccessible = async (label, scope = 'body') => {
    const results = await new AxeBuilder({ page }).include(scope).withTags(['wcag2a', 'wcag2aa']).analyze();
    const serious = results.violations.filter((violation) => ['serious', 'critical'].includes(violation.impact));
    expect(serious.map((violation) => (
      `${label} ${violation.id}: ${violation.nodes.slice(0, 3).map((node) => node.target.join(' ')).join(' | ')} — ${violation.nodes[0].failureSummary}`
    ))).toEqual([]);
  };

  // Keyboard: arrow keys move between the tabs.
  await page.getByRole('tab', { name: /^Classes/ }).focus();
  await page.keyboard.press('ArrowRight');
  await expect(page.getByRole('tab', { name: /^Registrations/ })).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.press('ArrowLeft');
  await expect(page.getByRole('tab', { name: /^Classes/ })).toHaveAttribute('aria-selected', 'true');

  // Class form (a dialog on a phone).
  await page.getByRole('button', { name: 'New class' }).click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await assertFits('class form');
  await assertAccessible('class form', '[role="dialog"]');
  await page.getByRole('dialog').getByRole('button', { name: 'Cancel' }).click();

  // A class with a student on its roster, then the roster and enroll dialogs.
  const name = `E2E Mobile Class ${stamp}`;
  await createClass(page, { name });
  await assertFits('classes list');
  await assertAccessible('classes list', 'main');

  await page.getByRole('button', { name: 'Roster' }).first().click();
  await expect(page.getByRole('dialog').first()).toBeVisible();
  await assertFits('roster');
  await assertAccessible('roster', '[role="dialog"]');

  await page.getByRole('dialog').first().getByRole('button', { name: 'Add student' }).click();
  const enroll = page.getByRole('dialog').last();
  await enroll.getByLabel('Student', { exact: true }).selectOption({ label: studentName });
  await enroll.getByLabel('Family email').fill('mobile@example.com');
  await expect(enroll.getByText('Invoicing is turned off — no invoice will be created.')).toBeVisible();
  await assertFits('enroll');
  await assertAccessible('enroll', '[role="dialog"]:last-of-type');
  await shot(page, '14-admin-mobile-enroll');
  await enroll.getByRole('button', { name: 'Enroll', exact: true }).click();
  await expect(page.getByRole('dialog').first().getByText(studentName)).toBeVisible();
  await assertFits('roster with a student');
  await assertAccessible('roster with a student', '[role="dialog"]');
  await page.keyboard.press('Escape');

  // The other tabs and the Settings card.
  for (const tab of ['Registrations', 'Invoices']) {
    await page.getByRole('tab', { name: new RegExp(tab) }).click();
    await assertFits(`${tab} tab`);
    await assertAccessible(`${tab} tab`, 'main');
  }
  await page.getByRole('button', { name: /^Settings/ }).click();
  await expect(page.getByRole('heading', { name: 'Classes & invoicing' })).toBeVisible();
  await assertFits('settings');
  await assertAccessible('settings classes card', '#classes-invoicing-settings');
});
