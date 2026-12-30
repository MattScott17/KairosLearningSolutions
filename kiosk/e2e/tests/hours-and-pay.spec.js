import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { test, expect } from '@playwright/test';
import { enterPin } from './helpers.js';
import { OWNER_PIN } from '../global-setup.js';

// Hours and pay on every screen and export, checked against answers worked out
// by hand. Emulator only.
//
// test.fail() marks a known bug listed in docs/regression-catalog.md. It goes
// red once the bug is fixed: remove the test.fail() line then.
const require = createRequire(import.meta.url);
const admin = require('firebase-admin');
const { getFirestore } = require('firebase-admin/firestore');

const SALINAS = 'America/Los_Angeles';
const NEW_YORK = 'America/New_York';
const FUNCTIONS = 'http://127.0.0.1:5001/kairostimetracker/us-central1';
const ANA = { id: 'e2e_hours_ana', name: 'Ana Hours', pin: '2468' };
const BEN = { id: 'e2e_hours_ben', name: 'Ben Hours', pin: '2469' };
const CAL = { id: 'e2e_hours_cal', name: 'Cal Hours', pin: '2470' };
const DAY = 86400000;

// The date `days` ago in Salinas, and a morning time on it (17:00 UTC is
// 9 or 10 AM there), so every shift is on that day in both zones.
const dateIn = (ms, zone) => new Intl.DateTimeFormat('en-CA', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(ms);
const at = (days, minutes = 0) => new Date(Date.parse(`${dateIn(Date.now() - days * DAY, SALINAS)}T17:00:00Z`) + minutes * 60000).toISOString();

let app;
let db;
let savedSettings;
const settingsRef = () => db.collection('settings').doc('appSettings');

const callable = async (name, data) => {
  const body = JSON.stringify({ data: { adminPin: OWNER_PIN, ...data } });
  for (let attempt = 0; ; attempt += 1) {
    const response = await fetch(`${FUNCTIONS}/${name}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body });
    const text = await response.text();
    if (response.ok) return JSON.parse(text).result;
    // The emulator answers in plain text until this function has loaded.
    if (text.startsWith('{') || attempt >= 30) throw new Error(`${name}: ${text}`);
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
};

const removeSeeded = async () => {
  for (const person of [ANA, BEN, CAL]) {
    const snap = await db.collection('timeEntries').where('employeeId', '==', person.id).get();
    await Promise.all(snap.docs.map((d) => d.ref.delete()));
    await Promise.all([['users', person.id], ['pins', person.pin], ['rates', person.id], ['sessions', person.id]]
      .map(([collection, id]) => db.collection(collection).doc(id).delete()));
  }
};

test.beforeAll(async () => {
  process.env.FIRESTORE_EMULATOR_HOST = '127.0.0.1:8080';
  app = admin.initializeApp({ projectId: 'kairostimetracker' }, `hours-${Date.now()}`);
  db = getFirestore(app);
  savedSettings = (await settingsRef().get()).data();
  await removeSeeded();
  // This pay period started 6 days ago, so days 1 to 5 are always inside it.
  await settingsRef().set({
    timezone: SALINAS, payPeriodStartDate: dateIn(Date.now() - 20 * DAY, SALINAS), payPeriodLengthDays: 14, hasResendApiKey: true
  }, { merge: true });
  for (const person of [ANA, BEN, CAL]) {
    await db.collection('users').doc(person.id).set({ name: person.name, role: 'employee', isActive: true, isTutor: false, createdAt: at(30) });
    await db.collection('pins').doc(person.pin).set({ userId: person.id });
  }

  // Ana goes through the real functions, so the server does the rounding.
  await callable('updateEmployeeRate', { employeeId: ANA.id, tutoringRate: '22.50', teachingRate: '24.70', adminRate: '18.25' });
  await callable('updateEmployeeRate', { employeeId: CAL.id, tutoringRate: 0, teachingRate: '24.70', adminRate: 0 });
  const add = (person, type, days, startMinute, minutes) => callable('createManualEntry', {
    employeeId: person.id, employeeName: person.name, type, clockIn: at(days, startMinute), clockOut: at(days, startMinute + minutes)
  });
  await add(ANA, 'tutoring', 5, 0, 119); // 1.75
  await add(ANA, 'tutoring', 5, 180, 44); // 0.50
  await add(ANA, 'tutoring', 4, 0, 15); // 0.25
  await add(ANA, 'teaching', 3, 0, 20); // 0.33
  await add(ANA, 'teaching', 3, 60, 20); // 0.33
  await add(ANA, 'teaching', 3, 120, 20); // 0.33
  await add(ANA, 'admin', 2, 0, 65); // 1.08
  await add(ANA, 'teaching', 7, 0, 60); // last period: must not count
  await add(CAL, 'teaching', 2, 0, 69); // 1.15

  const closed = (person, type, days, minutes, totalHours, extra = {}) => db.collection('timeEntries').add({
    employeeId: person.id, employeeName: person.name, type, studentId: null, studentName: null, notes: '',
    clockIn: at(days), clockOut: at(days, minutes), totalHours, isAutoClockOut: false, edits: [], createdAt: at(days), ...extra
  });
  // A 10 minute tutoring session really clocked rounds down to 0 hours.
  await closed(ANA, 'tutoring', 1, 10, 0);
  await closed(BEN, 'teaching', 2, 720, 12, { isAutoClockOut: true, autoClockOutReason: 'twelve_hour_limit' });
});

test.afterAll(async () => {
  await removeSeeded();
  await settingsRef().set(savedSettings);
  await app.delete();
});

const openPayroll = async (page) => {
  await page.goto('/');
  await enterPin(page, OWNER_PIN);
  await page.getByRole('button', { name: 'Admin Panel' }).click();
  await expect(page.getByRole('button', { name: /^Ana Hours/ })).toBeVisible();
};
const openDashboard = async (page, person, button) => {
  await page.goto('/');
  await enterPin(page, person.pin);
  await page.getByRole('button', { name: button }).click();
};
// The number in a tile, found by the tile's label.
const tile = (page, label) => page.getByText(label, { exact: true }).locator('xpath=following-sibling::div[1]');

// By hand: tutoring 1.75 + 0.50 + 0.25 = 2.50, teaching 3 x 0.33 = 0.99,
// admin 1.08, total 4.57.
const ANA_CSV = '"Ana Hours","2.50","0.99","1.08","4.57","No"';
const BEN_CSV = '"Ben Hours","0.00","12.00","0.00","12.00","YES - Needs Review"';

test.describe('Salinas business, Salinas device', () => {
  test.use({ timezoneId: SALINAS });

  test('Payroll shows the right total and each shift for a person', async ({ page }) => {
    await openPayroll(page);
    const card = page.getByRole('button', { name: /^Ana Hours/ });
    await expect(card).toContainText('4.57 hours');
    await card.click();
    const hours = await page.locator('tbody tr td:nth-child(6)').allTextContents();
    expect(hours).toEqual(['0.00', '1.08', '0.33', '0.33', '0.33', '0.25', '0.50', '1.75']);
    await expect(page.getByText('Auto-Logout Alerts (1)')).toBeVisible();
  });

  test('both CSV downloads have the right hours', async ({ page }) => {
    await openPayroll(page);
    const save = async (button) => {
      const [download] = await Promise.all([page.waitForEvent('download'), button.click()]);
      return { name: download.suggestedFilename(), text: readFileSync(await download.path(), 'utf8') };
    };
    const current = await save(page.getByRole('button', { name: 'Export CSV' }));
    expect(current.text).toContain(ANA_CSV);
    expect(current.text).toContain(BEN_CSV);
    expect(current.name).toBe(`timesheet_${dateIn(Date.now() - 6 * DAY, SALINAS)}_to_${dateIn(Date.now() + 7 * DAY, SALINAS)}.csv`);

    await page.getByRole('button', { name: 'Pay Period History' }).click();
    const buttons = page.getByRole('button', { name: 'Download CSV' });
    expect((await save(buttons.first())).text).toBe(current.text);
    // The period before holds only Ana's 1 hour of teaching.
    expect((await save(buttons.nth(1))).text).toContain('"Ana Hours","0.00","1.00","0.00","1.00","No"');
  });

  test('the emailed report has the same hours as the CSV', async ({ page }) => {
    let sent;
    await page.route('**/sendReportEmail', async (route) => {
      if (route.request().method() !== 'POST') return route.continue();
      sent = route.request().postDataJSON().data;
      return route.fulfill({ json: { result: { success: true } }, headers: { 'access-control-allow-origin': '*' } });
    });
    await openPayroll(page);
    await page.getByRole('button', { name: 'Email Report' }).click();
    await expect(page.getByText('Email sent successfully!')).toBeVisible();
    const cells = sent.htmlBody.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
    expect(cells).toContain('Ana Hours 2.50 0.99 1.08 4.57');
    expect(cells).toContain('Ben Hours 0.00 12.00 0.00 12.00');
    expect(sent.pdfBase64.length).toBeGreaterThan(1000);
  });

  test('an employee sees the right hours and estimated pay', async ({ page }) => {
    await openDashboard(page, ANA, 'View Pay Period');
    await expect(tile(page, 'Total Hours')).toHaveText('4.57');
    await expect(tile(page, 'Tutoring')).toHaveText('2.5');
    await expect(tile(page, 'Teaching')).toHaveText('0.99');
    await expect(tile(page, 'Admin')).toHaveText('1.08');
    // 2.50 x 22.50 + 0.99 x 24.70 + 1.08 x 18.25 = 56.25 + 24.453 + 19.71
    await expect(tile(page, 'Estimated Pay')).toHaveText('$100.41');
  });

  test('changing a shift in the Edit window saves the right hours', async ({ page }) => {
    await openPayroll(page);
    await page.getByRole('button', { name: /^Cal Hours/ }).click();
    await page.getByRole('button', { name: /^Edit entry for Cal/ }).click();
    const start = await page.getByLabel('Clock In Time').inputValue();
    const [h, m] = start.split(':').map(Number);
    // Two hours and 20 minutes after the start = 2.33.
    await page.getByLabel('Clock Out Time').fill(`${String(h + 2).padStart(2, '0')}:${String(m + 20).padStart(2, '0')}`);
    await page.getByLabel(/Reason for Edit/).fill('hours test');
    await page.getByRole('button', { name: 'Save Changes' }).click();
    await expect(page.getByRole('button', { name: /^Cal Hours/ })).toContainText('2.33 hours');
    // Put it back to 1.15 for the pay test below.
    await page.getByRole('button', { name: /^Edit entry for Cal/ }).click();
    await page.getByLabel('Clock Out Time').fill(`${String(h + 1).padStart(2, '0')}:${String(m + 9).padStart(2, '0')}`);
    await page.getByLabel(/Reason for Edit/).fill('hours test');
    await page.getByRole('button', { name: 'Save Changes' }).click();
    await expect(page.getByRole('button', { name: /^Cal Hours/ })).toContainText('1.15 hours');
  });

  test('bug: estimated pay loses a cent on an exact half cent', async ({ page }) => {
    test.fail();
    await openDashboard(page, CAL, 'View Pay Period');
    await expect(tile(page, 'Total Hours')).toHaveText('1.15');
    // 1.15 x 24.70 = 28.405, which rounds to 28.41.
    await expect(tile(page, 'Estimated Pay')).toHaveText('$28.41', { timeout: 2000 });
  });

  test('bug: the employee and Payroll disagree on how many shifts there are', async ({ page }) => {
    test.fail();
    await openDashboard(page, ANA, 'View Pay Period');
    await expect(tile(page, 'Total Hours')).toHaveText('4.57');
    // Payroll lists 8, counting the one that rounded to 0 hours.
    await expect(tile(page, 'Sessions')).toHaveText('8', { timeout: 2000 });
  });

  test('bug: the calendar rounds a 15 minute session to 0.3 hours', async ({ page }) => {
    test.fail();
    await openDashboard(page, ANA, 'View Calendar');
    const [year, month, day] = dateIn(Date.now() - 4 * DAY, SALINAS).split('-').map(Number);
    if (month !== Number(dateIn(Date.now(), SALINAS).slice(5, 7))) await page.getByRole('button', { name: 'Previous month' }).click();
    const label = `${new Date(Date.UTC(year, month - 1, day)).toLocaleString('en-US', { month: 'long', timeZone: 'UTC' })} ${day}, ${year}`;
    const cell = page.getByRole('button', { name: new RegExp(`^${label}`) });
    await expect(cell).toHaveAttribute('aria-label', /hours logged/);
    await expect(cell).toHaveAttribute('aria-label', /, 0\.25 hours logged/, { timeout: 2000 });
  });
});

// The kiosk's built-in default: New York business time on a Salinas device.
test.describe('New York business, Salinas device', () => {
  test.use({ timezoneId: SALINAS });
  test.beforeAll(() => settingsRef().set({ timezone: NEW_YORK }, { merge: true }));

  test('bug: Payroll lists clock in times 3 hours off from the Edit window', async ({ page }) => {
    test.fail();
    await openPayroll(page);
    await page.getByRole('button', { name: /^Ana Hours/ }).click();
    const listed = await page.locator('tbody tr td:nth-child(4)').first().textContent();
    await page.getByRole('button', { name: /^Edit entry for Ana/ }).first().click();
    const [h, m] = (await page.getByLabel('Clock In Time').inputValue()).split(':').map(Number);
    expect(listed).toBe(`${h % 12 || 12}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`);
  });

  test('bug: the sidebar and Payroll show different pay period dates', async ({ page }) => {
    test.fail();
    await openPayroll(page);
    const payroll = (await page.getByText(/^Pay period \w+ \d+ - \w+ \d+$/).textContent()).replace('Pay period ', '');
    await expect(page.locator('.admin-clock-period')).toContainText(payroll, { timeout: 2000 });
  });
});
