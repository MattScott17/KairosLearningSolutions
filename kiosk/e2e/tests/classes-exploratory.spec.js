import { test as base, expect } from '@playwright/test';
import { createRequire } from 'node:module';
import { enterPin } from './helpers.js';
import { OWNER_PIN } from '../global-setup.js';

// Exploratory end-to-end coverage of the class management / enrollment /
// invoicing / registration-approval screens, against the local emulators only.
// It complements classes.spec.js (happy paths) with edge cases, error and
// slow-network behaviour, keyboard operation, phone layout and every invoice
// state. State is set up through the owner callables and the Admin SDK (the
// emulator), never through production.
//
// Every test also fails on any unexpected console.error / pageerror. A test
// that deliberately provokes an app-logged error says so with allowConsole().

const require = createRequire(import.meta.url);
const admin = require('firebase-admin');
const { FieldPath, FieldValue, getFirestore } = require('firebase-admin/firestore');
const billingModule = require('../../functions/classBilling.js');

const PROJECT_ID = 'kairostimetracker';
const FUNCTIONS = `http://127.0.0.1:5001/${PROJECT_ID}/us-central1`;
const SHOTS = process.env.CLASSES_SHOTS_DIR || '';

// ------------------------------------------------------------------ console guard

const consoleProblems = [];
let allowedConsole = [];
const allowConsole = (...patterns) => { allowedConsole.push(...patterns); };

const watch = (page) => {
  page.on('pageerror', (error) => consoleProblems.push(`pageerror: ${error.message}`));
  page.on('console', (message) => {
    if (message.type() !== 'error') return;
    const text = message.text();
    // The browser itself logs every non-2xx / aborted callable response; the
    // app's own handling of it is what these tests assert on.
    if (/^Failed to load resource/.test(text) && /:5001\//.test(message.location().url || '')) return;
    consoleProblems.push(`console.error: ${text}`);
  });
};

const test = base.extend({
  page: async ({ page }, use) => {
    consoleProblems.length = 0;
    allowedConsole = [];
    watch(page);
    // eslint-disable-next-line react-hooks/rules-of-hooks -- Playwright fixture callback, not a React hook
    await use(page);
    const unexpected = consoleProblems.filter((entry) => !allowedConsole.some((pattern) => pattern.test(entry)));
    expect(unexpected, 'unexpected console errors').toEqual([]);
  }
});

// React's dev-mode warning about mixing the `border` shorthand with `borderColor`
// when a field's error state toggles. Tracked as a bug (see the dedicated test
// "fixing an invalid field ..."); the other tests tolerate it so they can keep
// checking what they are about.
const REACT_STYLE_WARNING = /a style property during rerender/;

const newVisitor = async (browser, options = {}) => {
  const context = await browser.newContext(options);
  const visitor = await context.newPage();
  watch(visitor);
  return visitor;
};

const shot = async (page, name) => {
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/x-${name}.png`, fullPage: true });
};

// ------------------------------------------------------------------ emulator access

let dbInstance = null;
const db = () => {
  if (!dbInstance) {
    process.env.FIRESTORE_EMULATOR_HOST = '127.0.0.1:8080';
    const app = admin.initializeApp({ projectId: PROJECT_ID }, `exploratory-${process.pid}`);
    dbInstance = getFirestore(app);
  }
  return dbInstance;
};

const callRaw = async (name, rawData = {}) => {
  // updateSettings nests its payload under `settings`.
  const data = name === 'updateSettings' ? { settings: rawData } : rawData;
  // The Functions emulator answers with plain text while a function is still
  // cold-starting; wait for a real JSON answer.
  const deadline = Date.now() + 60_000;
  for (;;) {
    const response = await fetch(`${FUNCTIONS}/${name}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ data: { adminPin: OWNER_PIN, ...data } })
    });
    const text = await response.text();
    try {
      return JSON.parse(text);
    } catch {
      if (Date.now() > deadline) throw new Error(`${name} returned non-JSON: ${text.slice(0, 120)}`);
      await new Promise((resolve) => { setTimeout(resolve, 500); });
    }
  }
};

const api = async (name, data = {}) => {
  const body = await callRaw(name, data);
  if (body.error) throw new Error(`${name} failed: ${JSON.stringify(body.error)}`);
  return body.result;
};

let counter = 0;
const uniq = () => `${Date.now().toString(36)}${(counter++).toString(36)}`;

const classInput = (o = {}) => ({
  name: o.name || `XT Class ${uniq()}`,
  description: o.description || '',
  subject: 'Writing',
  gradeMin: '',
  gradeMax: '',
  instructorId: o.instructorId || null,
  roomId: null,
  schedule: { weekdays: o.weekdays || [2, 4], startTime: '15:30', endTime: '16:30' },
  startDate: o.startDate || '2099-10-13',
  endDate: o.endDate || '2099-11-12',
  capacity: o.capacity === undefined ? '3' : o.capacity,
  status: o.status || 'open',
  term: o.term || '',
  registrationFeeTier: o.registrationFeeTier || null,
  pricing: { model: o.model || 'per_session', amount: o.amount || '40' },
  billing: { frequency: o.frequency || 'weekly', timing: o.timing || 'advance' }
});

const makeClass = async (overrides = {}) => (await api('createClass', { class: classInput(overrides) })).class;

const seedStudent = async (id, name) => {
  await db().collection('students').doc(id).set({
    name,
    firstName: name.split(' ')[0],
    lastName: name.split(' ').slice(1).join(' '),
    isActive: true,
    createdAt: new Date().toISOString()
  });
};

const seedFamily = async (email, contactName = 'Pat Parent', studentIds = []) => {
  await db().collection('families').doc(email.toLowerCase()).set({ contactName, knownStudentIds: studentIds }, { merge: true });
};

let requestClock = Date.parse('2099-01-01T00:00:00.000Z');
const seedRequest = async ({
  email, contactName = 'Pat Parent', contactPhone = '', studentName, classIds, reason = 'awaiting_approval'
}) => {
  requestClock += 60_000;
  const ref = db().collection('registrationRequests').doc();
  const at = new Date(requestClock).toISOString();
  await ref.set({
    email,
    normalizedEmail: email.toLowerCase(),
    contactName,
    contactPhone,
    studentName,
    normalizedStudentName: studentName.toLowerCase(),
    classIds,
    reason,
    raw: { email, contactName, contactPhone, studentName, classIds },
    ipHash: 'xt',
    honeypotTripped: false,
    status: 'new',
    staffNotifiedAt: at,
    createdAt: at,
    lastSubmittedAt: at,
    resolvedAt: null,
    resolvedBy: null,
    resultRef: null
  });
  return ref.id;
};

const invoiceDoc = (o = {}) => {
  const id = o.id || `xt-inv-${uniq()}`;
  requestClock += 60_000;
  const at = new Date(requestClock).toISOString();
  const kind = o.kind || 'tuition';
  return {
    id,
    data: {
      kind,
      familyEmail: 'xt-family@example.com',
      feeKey: null,
      lines: [{
        lineId: `${id}-l1`,
        enrollmentId: 'xt-enrollment',
        classId: 'xt-class',
        periodKey: 'weekly:2099-10-13:2099-10-19',
        description: kind === 'tuition' ? 'XT Class · 2 sessions · Oct 13–19' : 'Registration fee 2099-00',
        qty: 1,
        unitCents: kind === 'tuition' ? 8000 : 7500,
        amountCents: kind === 'tuition' ? 8000 : 7500
      }],
      runKey: '2099-10-10',
      status: 'pending',
      quickbooksCustomerId: null,
      quickbooksInvoiceId: null,
      quickbooksDocNumber: null,
      payUrl: null,
      claimedAt: null,
      attempts: 0,
      sendAttempts: 0,
      syncGeneration: 0,
      lastError: null,
      createdAt: at,
      updatedAt: at,
      sentAt: null,
      paidAt: null,
      lastSyncedAt: null,
      rebilledAt: null,
      acknowledgedAt: null,
      feeWaived: false,
      ...o.fields
    }
  };
};

const seedInvoice = async (o = {}) => {
  const { id, data } = invoiceDoc(o);
  await db().collection('invoices').doc(id).set(data);
  return id;
};

const BILLING_KEYS = [
  'classBillingEnabled', 'hasQuickbooksConnection', 'registrationFeeTiers',
  'defaultRegistrationFeeTier', 'schoolYearStartMonth', 'invoiceLeadDays'
];

const setSettings = async (patch) => {
  await db().collection('settings').doc('appSettings').set(patch, { merge: true });
};

const resetState = async () => {
  const firestore = db();
  for (const name of ['classes', 'enrollments', 'registrationFees', 'invoices', 'registrationRequests', 'classAuditEvents', 'pinAttempts']) {
    // pinAttempts also holds the owner PIN throttling; clearing it keeps the
    // public-form limiter from leaking between tests.
    await firestore.recursiveDelete(firestore.collection(name));
  }
  const ranges = [
    ['students', 'name', 'Xq', 'Xr'],
    ['leads', 'studentName', 'Xq', 'Xr'],
    ['users', 'name', 'Xq', 'Xr']
  ];
  for (const [collection, field, from, to] of ranges) {
    const snap = await firestore.collection(collection).where(field, '>=', from).where(field, '<', to).get();
    for (const doc of snap.docs) await firestore.recursiveDelete(doc.ref);
  }
  const families = await firestore.collection('families')
    .where(FieldPath.documentId(), '>=', 'xt-').where(FieldPath.documentId(), '<', 'xu').get();
  for (const doc of families.docs) await firestore.recursiveDelete(doc.ref);
  const reset = {};
  BILLING_KEYS.forEach((key) => { reset[key] = FieldValue.delete(); });
  await setSettings(reset);
  await firestore.collection('secureSettings').doc('appSettings').set({}, { merge: true });
};

test.beforeEach(async () => {
  test.setTimeout(120_000);
  await resetState();
});

// Leave the shared emulator as clean as this file found it, so spec files that
// run after it (they list every class and match on text) are not disturbed.
test.afterAll(async () => {
  await resetState();
});

// ------------------------------------------------------------------ UI helpers

const login = async (page) => {
  await page.goto('/');
  await enterPin(page, OWNER_PIN);
  await page.getByRole('button', { name: 'Admin Panel' }).click();
};

const openClasses = async (page, tab = null) => {
  await login(page);
  await page.getByRole('button', { name: /^Classes/ }).click();
  await expect(page.getByRole('heading', { name: 'Class Management' })).toBeVisible();
  if (tab) await page.getByRole('tab', { name: new RegExp(`^${tab}`) }).click();
};

const openSettings = async (page) => {
  await login(page);
  await page.getByRole('button', { name: /^Settings/ }).click();
  await expect(page.getByRole('heading', { name: 'Classes & invoicing' })).toBeVisible();
};

const rosterButton = (page, name) => page.getByRole('button', { name: `Open roster for ${name}`, exact: true });
const moreButton = (page, name) => page.getByRole('button', { name: `More actions for ${name}`, exact: true });

const openRoster = async (page, name) => {
  await rosterButton(page, name).click();
  const roster = page.getByRole('dialog', { name, exact: true });
  await expect(roster).toBeVisible();
  return roster;
};

const rowMenu = async (page, studentName, item) => {
  await moreButton(page, studentName).click();
  await page.getByRole('menuitem', { name: item }).click();
};

const callCount = (page, name) => {
  const calls = [];
  page.on('request', (request) => {
    if (request.method() === 'POST' && request.url().includes(`/us-central1/${name}`)) {
      calls.push(request.postData() || '');
    }
  });
  return calls;
};

const callableRoute = (name) => new RegExp(`/us-central1/${name}(\\?|$)`);

const failCallable = async (page, name, { times = Infinity } = {}) => {
  let remaining = times;
  await page.route(callableRoute(name), async (route) => {
    if (route.request().method() === 'OPTIONS' || remaining <= 0) return route.continue();
    remaining -= 1;
    return route.abort('failed');
  });
};

const delayCallable = async (page, name, ms) => {
  await page.route(callableRoute(name), async (route) => {
    if (route.request().method() === 'OPTIONS') return route.continue();
    await new Promise((resolve) => { setTimeout(resolve, ms); });
    return route.continue().catch(() => {});
  });
};

const enrollViaUi = async (page, roster, studentName, email = 'xt-fam@example.com') => {
  await roster.getByRole('button', { name: 'Add student' }).click();
  const enroll = page.getByRole('dialog', { name: 'Add student' });
  await enroll.getByLabel('Student', { exact: true }).selectOption({ label: studentName });
  await enroll.getByLabel('Family email').fill(email);
  return enroll;
};

const fillClassForm = async (dialog, v) => {
  const set = async (id, value) => { if (value !== undefined) await dialog.locator(`#class-form-${id}`).fill(value); };
  await set('name', v.name);
  await set('description', v.description);
  if (v.subject !== undefined) await dialog.locator('#class-form-subject').selectOption(v.subject);
  for (const day of v.days || []) await dialog.getByRole('button', { name: day, exact: true }).click();
  await set('startTime', v.startTime);
  await set('endTime', v.endTime);
  await set('startDate', v.startDate);
  await set('endDate', v.endDate);
  await set('capacity', v.capacity);
  if (v.status !== undefined) await dialog.locator('#class-form-status').selectOption({ label: v.status });
  await set('term', v.term);
  if (v.model) await dialog.getByRole('radio', { name: v.model }).check();
  if (v.timing) await dialog.locator('#class-form-timing').selectOption({ label: v.timing });
  await set('amount', v.amount);
};

const BASE_FORM = {
  name: 'XT Form Class',
  days: ['Tuesday', 'Thursday'],
  startTime: '15:30',
  endTime: '16:30',
  startDate: '2099-10-13',
  endDate: '2099-11-12',
  capacity: '4',
  model: /Per session/,
  amount: '40'
};

const openNewClassForm = async (page) => {
  await page.getByRole('button', { name: 'New class' }).click();
  const dialog = page.getByRole('dialog', { name: 'New class' });
  await expect(dialog).toBeVisible();
  return dialog;
};

const submitForm = (dialog) => dialog.getByRole('button', { name: /^(Create class|Save changes)$/ }).click();

const overflowOf = (page) => page.evaluate(() => {
  const main = document.querySelector('main');
  const dialogs = Array.from(document.querySelectorAll('[role="dialog"]'));
  return {
    document: document.documentElement.scrollWidth - window.innerWidth,
    main: main ? main.scrollWidth - main.clientWidth : 0,
    dialogs: dialogs.map((node) => node.scrollWidth - node.clientWidth)
  };
});

const smallTargets = (page, scopeSelector = 'body') => page.evaluate((selector) => {
  const root = document.querySelector(selector) || document.body;
  const found = [];
  root.querySelectorAll('button, a[href], select, [role="tab"], [role="menuitem"], input:not([type="hidden"]):not([type="checkbox"]):not([type="radio"])')
    .forEach((el) => {
      const rect = el.getBoundingClientRect();
      const style = getComputedStyle(el);
      if (rect.width <= 2 || rect.height <= 2 || style.visibility === 'hidden') return;
      if (rect.height < 43.5) {
        const label = (el.getAttribute('aria-label') || el.textContent || el.id || '').trim().slice(0, 40);
        found.push(`${el.tagName.toLowerCase()} "${label}" ${Math.round(rect.width)}x${Math.round(rect.height)}`);
      }
    });
  return found;
}, scopeSelector);

// =============================================================================
// 1. Registration approval inbox
// =============================================================================

test.describe('registration approval inbox', () => {
  test('recognised family: Use <student> shows the consequences, then enrolls and clears the request', async ({ page }) => {
    const cls = await makeClass({ capacity: '2' });
    await seedStudent('xq-ada-lee', 'Xq Ada Lee');
    await seedFamily('xt-ada@example.com', 'Pat Lee', ['xq-ada-lee']);
    await seedRequest({ email: 'xt-ada@example.com', contactName: 'Pat Lee', studentName: 'Xq Adda Lee', classIds: [cls.id] });

    await openClasses(page, 'Registrations');
    await expect(page.getByText('Recognised family — waiting for your approval.')).toBeVisible({ timeout: 15000 }); // first one in, so the server is still starting
    // The nav badge announces the waiting request.
    await expect(page.getByRole('tab', { name: /^Registrations/ })).toContainText('1');
    await page.getByRole('button', { name: /Use Xq Ada Lee/ }).click();

    const approve = page.getByRole('dialog', { name: 'Approve registration' });
    await expect(approve.getByText('What will happen')).toBeVisible();
    await expect(approve.getByText(cls.name)).toBeVisible();
    await expect(approve.getByText('Xq Ada Lee would take seat 1 of 2.')).toBeVisible();
    await expect(approve.getByText('Invoicing is turned off — no invoice will be created.')).toBeVisible();
    await shot(page, 'approve-preview');
    await approve.getByRole('button', { name: 'Enroll', exact: true }).click();

    await expect(page.getByText(`Xq Ada Lee: enrolled in ${cls.name}.`)).toBeVisible();
    await expect(page.getByText('No registrations waiting')).toBeVisible();
    await expect(page.getByRole('tab', { name: /^Registrations/ })).not.toContainText('1');

    const enrollments = await db().collection('enrollments').where('classId', '==', cls.id).get();
    expect(enrollments.size).toBe(1);
    expect(enrollments.docs[0].data().status).toBe('active');
    const klass = await db().collection('classes').doc(cls.id).get();
    expect(klass.data().seatsTaken).toBe(1);
  });

  test('unknown name for a known family: Approve & enroll creates one new student record', async ({ page }) => {
    const cls = await makeClass();
    await seedFamily('xt-newkid@example.com', 'Pat New');
    await seedRequest({ email: 'xt-newkid@example.com', contactName: 'Pat New', studentName: 'Xq Brand New', classIds: [cls.id], reason: 'unknown_student' });

    await openClasses(page, 'Registrations');
    await expect(page.getByText('This name doesn’t match a student on this family.')).toBeVisible();
    await page.getByRole('button', { name: 'Approve & enroll Xq Brand New' }).click();
    const approve = page.getByRole('dialog', { name: 'Approve registration' });
    await expect(approve.getByText('A new student record will be created for Xq Brand New.')).toBeVisible();
    await approve.getByRole('button', { name: 'Enroll', exact: true }).click();
    await expect(page.getByText(`Xq Brand New: enrolled in ${cls.name}.`)).toBeVisible();

    const students = await db().collection('students').where('name', '==', 'Xq Brand New').get();
    expect(students.size).toBe(1);
    const family = await db().collection('families').doc('xt-newkid@example.com').get();
    expect(family.data().knownStudentIds).toContain(students.docs[0].id);
  });

  test('same-name student on file: staff must choose that student before Enroll is possible', async ({ page }) => {
    const cls = await makeClass();
    await seedStudent('xq-sam-twin', 'Xq Sam Twin');
    await seedFamily('xt-twin@example.com', 'Pat Twin');
    await seedRequest({ email: 'xt-twin@example.com', contactName: 'Pat Twin', studentName: 'Xq Sam Twin', classIds: [cls.id], reason: 'unknown_student' });

    await openClasses(page, 'Registrations');
    await page.getByRole('button', { name: 'Approve & enroll Xq Sam Twin' }).click();
    const approve = page.getByRole('dialog', { name: 'Approve registration' });
    await expect(approve.getByRole('heading', { name: 'A student named Xq Sam Twin is already on file.' })).toBeVisible();
    await expect(approve.getByRole('button', { name: 'Enroll', exact: true })).toBeDisabled();
    await approve.getByRole('button', { name: 'Use Xq Sam Twin' }).click();
    await expect(approve.getByText('Xq Sam Twin would take seat 1 of 3.')).toBeVisible();
    await expect(approve.getByText('A new student record will be created')).toHaveCount(0);
    await approve.getByRole('button', { name: 'Enroll', exact: true }).click();
    await expect(page.getByText(`Xq Sam Twin: enrolled in ${cls.name}.`)).toBeVisible();

    const students = await db().collection('students').where('name', '==', 'Xq Sam Twin').get();
    expect(students.size).toBe(1);
    const enrollment = await db().collection('enrollments').doc(`${cls.id}__xq-sam-twin`).get();
    expect(enrollment.exists).toBe(true);
  });

  test('same-name student on file: "Create a separate student record" makes a second student', async ({ page }) => {
    const cls = await makeClass();
    await seedStudent('xq-lee-same', 'Xq Lee Same');
    await seedFamily('xt-same@example.com', 'Pat Same');
    await seedRequest({ email: 'xt-same@example.com', contactName: 'Pat Same', studentName: 'Xq Lee Same', classIds: [cls.id], reason: 'unknown_student' });

    await openClasses(page, 'Registrations');
    await page.getByRole('button', { name: 'Approve & enroll Xq Lee Same' }).click();
    const approve = page.getByRole('dialog', { name: 'Approve registration' });
    await approve.getByRole('button', { name: 'Create a separate student record' }).click();
    await expect(approve.getByText('A new student record will be created for Xq Lee Same.')).toBeVisible();
    await approve.getByRole('button', { name: 'Enroll', exact: true }).click();
    await expect(page.getByText(`Xq Lee Same: enrolled in ${cls.name}.`)).toBeVisible();

    const students = await db().collection('students').where('name', '==', 'Xq Lee Same').get();
    expect(students.size).toBe(2);
    const enrollments = await db().collection('enrollments').where('classId', '==', cls.id).get();
    expect(enrollments.size).toBe(1);
    // The enrollment belongs to the NEW record, not the pre-existing one.
    expect(enrollments.docs[0].data().studentId).not.toBe('xq-lee-same');
  });

  test('convert to lead (confirm) creates a lead and removes the request; Cancel changes nothing', async ({ page }) => {
    const cls = await makeClass();
    const id = await seedRequest({ email: 'xt-lead@example.com', contactName: 'Pat Lead', studentName: 'Xq Lead Kid', classIds: [cls.id], reason: 'unknown_email' });

    await openClasses(page, 'Registrations');
    await expect(page.getByText('We don’t have this email on file.')).toBeVisible();
    const convert = page.getByRole('button', { name: 'Convert to lead: Xq Lead Kid' });
    await convert.click();
    const confirm = page.getByRole('dialog', { name: 'Convert to a lead?' });
    await expect(confirm.getByText('Nothing is enrolled.')).toBeVisible();
    await confirm.getByRole('button', { name: 'Cancel' }).click();
    await expect(convert).toBeVisible();
    await expect(convert).toBeFocused();
    expect((await db().collection('registrationRequests').doc(id).get()).data().status).toBe('new');

    await convert.click();
    await page.getByRole('dialog', { name: 'Convert to a lead?' }).getByRole('button', { name: 'Convert to lead' }).click();
    await expect(page.getByText('Created a lead for Xq Lead Kid in Client Intake. Nothing was enrolled.')).toBeVisible();
    await expect(page.getByText('No registrations waiting')).toBeVisible();

    const request = (await db().collection('registrationRequests').doc(id).get()).data();
    expect(request.status).toBe('converted');
    const leads = await db().collection('leads').where('studentName', '==', 'Xq Lead Kid').get();
    expect(leads.size).toBe(1);
    expect(leads.docs[0].data().source).toBe('website_registration');
    const enrollments = await db().collection('enrollments').get();
    expect(enrollments.size).toBe(0);
  });

  test('dismiss asks first, keeps the request on Cancel and removes it on confirm', async ({ page }) => {
    const cls = await makeClass();
    const id = await seedRequest({ email: 'xt-dismiss@example.com', contactName: 'Pat Dismiss', studentName: 'Xq Dismiss Kid', classIds: [cls.id], reason: 'unknown_email' });

    await openClasses(page, 'Registrations');
    const dismiss = page.getByRole('button', { name: 'Dismiss: Xq Dismiss Kid' });
    await dismiss.click();
    const confirm = page.getByRole('dialog', { name: 'Dismiss this registration request?' });
    await expect(confirm.getByText('The family is not notified.')).toBeVisible();
    await confirm.getByRole('button', { name: 'Cancel' }).click();
    await expect(dismiss).toBeFocused();

    await dismiss.click();
    await page.getByRole('dialog', { name: 'Dismiss this registration request?' }).getByRole('button', { name: 'Dismiss' }).click();
    await expect(page.getByText('Dismissed the request for Xq Dismiss Kid.')).toBeVisible();
    await expect(page.getByText('No registrations waiting')).toBeVisible();
    expect((await db().collection('registrationRequests').doc(id).get()).data().status).toBe('dismissed');
  });

  test('double-clicking Enroll in the approval dialog enrolls and counts the student exactly once', async ({ page }) => {
    const cls = await makeClass({ capacity: '5' });
    await seedStudent('xq-dbl-click', 'Xq Dbl Click');
    await seedFamily('xt-dbl@example.com', 'Pat Dbl', ['xq-dbl-click']);
    await seedRequest({ email: 'xt-dbl@example.com', contactName: 'Pat Dbl', studentName: 'Xq Dbl Click', classIds: [cls.id] });
    const approves = [];
    page.on('request', (request) => {
      const body = request.postData() || '';
      if (request.method() === 'POST' && request.url().includes('/resolveRegistrationRequest') && !body.includes('"dryRun":true')) approves.push(body);
    });

    await openClasses(page, 'Registrations');
    await page.getByRole('button', { name: /Use Xq Dbl Click/ }).click();
    const approve = page.getByRole('dialog', { name: 'Approve registration' });
    await expect(approve.getByText('What will happen')).toBeVisible();
    await approve.getByRole('button', { name: 'Enroll', exact: true }).dblclick();

    await expect(page.getByText(`Xq Dbl Click: enrolled in ${cls.name}.`)).toBeVisible();
    await expect(page.getByText('already handled')).toHaveCount(0);
    expect(approves.length).toBe(1);
    const klass = await db().collection('classes').doc(cls.id).get();
    expect(klass.data().seatsTaken).toBe(1);
  });

  test('a request for two classes, one already full, previews both outcomes and reports the waitlist', async ({ page }) => {
    const open = await makeClass({ capacity: '3' });
    const full = await makeClass({ capacity: '1' });
    await seedStudent('xq-filler', 'Xq Filler');
    await api('enrollStudent', { classId: full.id, studentId: 'xq-filler', familyEmail: 'xt-filler@example.com' });
    await seedStudent('xq-two-class', 'Xq Two Class');
    await seedFamily('xt-two@example.com', 'Pat Two', ['xq-two-class']);
    await seedRequest({ email: 'xt-two@example.com', contactName: 'Pat Two', studentName: 'Xq Two Class', classIds: [open.id, full.id] });

    await openClasses(page, 'Registrations');
    await page.getByRole('button', { name: /Use Xq Two Class/ }).click();
    const approve = page.getByRole('dialog', { name: 'Approve registration' });
    await expect(approve.getByText('No seat is free, so this student would join the waitlist.')).toBeVisible();
    await expect(approve.getByText('Xq Two Class would take seat 1 of 3.')).toBeVisible();
    // Mixed outcomes fall back to the neutral label.
    await expect(approve.getByRole('button', { name: 'Enroll', exact: true })).toBeVisible();
    await approve.getByRole('button', { name: 'Enroll', exact: true }).click();
    await expect(page.getByText(`enrolled in ${open.name}; on the waitlist for ${full.name}.`)).toBeVisible();
  });

  test('a request that was handled elsewhere shows a clear error in the dialog, not a crash', async ({ page }) => {
    const cls = await makeClass();
    await seedStudent('xq-stale', 'Xq Stale');
    await seedFamily('xt-stale@example.com', 'Pat Stale', ['xq-stale']);
    const id = await seedRequest({ email: 'xt-stale@example.com', contactName: 'Pat Stale', studentName: 'Xq Stale', classIds: [cls.id] });

    await openClasses(page, 'Registrations');
    await expect(page.getByRole('button', { name: /Use Xq Stale/ })).toBeVisible();
    // Another staff member handles it while this list is open.
    await api('resolveRegistrationRequest', { requestId: id, action: 'dismiss' });
    await page.getByRole('button', { name: /Use Xq Stale/ }).click();
    const approve = page.getByRole('dialog', { name: 'Approve registration' });
    await expect(approve.getByRole('alert')).toContainText('already handled');
    await expect(approve.getByRole('button', { name: 'Enroll', exact: true })).toBeDisabled();
    await approve.getByRole('button', { name: 'Cancel' }).click();
    await expect(approve).toHaveCount(0);
  });

  test('a request naming a class that no longer exists fails safely in the preview', async ({ page }) => {
    await seedStudent('xq-ghost', 'Xq Ghost');
    await seedFamily('xt-ghost@example.com', 'Pat Ghost', ['xq-ghost']);
    await seedRequest({ email: 'xt-ghost@example.com', contactName: 'Pat Ghost', studentName: 'Xq Ghost', classIds: ['doesNotExist123'] });

    await openClasses(page, 'Registrations');
    await page.getByRole('button', { name: /Use Xq Ghost/ }).click();
    const approve = page.getByRole('dialog', { name: 'Approve registration' });
    await expect(approve.getByRole('alert')).toBeVisible();
    await expect(approve.getByRole('button', { name: 'Enroll', exact: true })).toBeDisabled();
    await approve.getByRole('button', { name: 'Cancel' }).click();
    // The row is still actionable: it can be dismissed.
    await expect(page.getByRole('button', { name: 'Dismiss: Xq Ghost' })).toBeVisible();
  });

  test('failed approve keeps the request and the dialog open with the error and allows a retry', async ({ page }) => {
    allowConsole(/Failed to resolve registration request/);
    const cls = await makeClass();
    await seedStudent('xq-retry', 'Xq Retry');
    await seedFamily('xt-retry@example.com', 'Pat Retry', ['xq-retry']);
    await seedRequest({ email: 'xt-retry@example.com', contactName: 'Pat Retry', studentName: 'Xq Retry', classIds: [cls.id] });

    await openClasses(page, 'Registrations');
    await page.getByRole('button', { name: /Use Xq Retry/ }).click();
    const approve = page.getByRole('dialog', { name: 'Approve registration' });
    await expect(approve.getByText('What will happen')).toBeVisible();

    // Fail only the real approve (the dry run has already answered).
    let failed = 0;
    await page.route(callableRoute('resolveRegistrationRequest'), async (route) => {
      const isReal = route.request().method() === 'POST' && !(route.request().postData() || '').includes('"dryRun":true');
      if (isReal && failed === 0) {
        failed += 1;
        return route.abort('failed');
      }
      return route.continue();
    });
    await approve.getByRole('button', { name: 'Enroll', exact: true }).click();
    await expect(approve.getByRole('alert')).toBeVisible();
    await expect(approve.getByRole('button', { name: 'Enroll', exact: true })).toBeEnabled();
    expect((await db().collection('enrollments').get()).size).toBe(0);

    await approve.getByRole('button', { name: 'Enroll', exact: true }).click();
    await expect(page.getByText(`Xq Retry: enrolled in ${cls.name}.`)).toBeVisible();
    expect((await db().collection('enrollments').get()).size).toBe(1);
  });
});

test.describe('registration approval inbox: edge states', () => {
  test('approving a student who is already in the class changes nothing and says so', async ({ page }) => {
    const cls = await makeClass({ capacity: '2' });
    await seedStudent('xq-already', 'Xq Already');
    await seedFamily('xt-already@example.com', 'Pat Already', ['xq-already']);
    await api('enrollStudent', { classId: cls.id, studentId: 'xq-already', familyEmail: 'xt-already@example.com' });
    await seedRequest({ email: 'xt-already@example.com', contactName: 'Pat Already', studentName: 'Xq Already', classIds: [cls.id] });

    await openClasses(page, 'Registrations');
    await page.getByRole('button', { name: /Use Xq Already/ }).click();
    const approve = page.getByRole('dialog', { name: 'Approve registration' });
    await expect(approve.getByText('Xq Already is already in this class.')).toBeVisible();
    await approve.getByRole('button', { name: 'Enroll', exact: true }).click();
    await expect(page.getByText(`Xq Already: already in ${cls.name}.`)).toBeVisible();
    const klass = await db().collection('classes').doc(cls.id).get();
    expect(klass.data().seatsTaken).toBe(1);
  });

  test('the Classes nav count follows resolved registrations', async ({ page }) => {
    const cls = await makeClass();
    await seedRequest({ email: 'xt-nav1@example.com', studentName: 'Xq Nav One', classIds: [cls.id], reason: 'unknown_email' });
    await seedRequest({ email: 'xt-nav2@example.com', studentName: 'Xq Nav Two', classIds: [cls.id], reason: 'unknown_email' });
    await seedInvoice({ id: 'xt-nav-inv', fields: { familyEmail: 'xt-nav-inv@example.com', status: 'failed', lastError: 'x' } });
    await login(page);
    const nav = page.getByRole('button', { name: /^Classes/ });
    await expect(nav).toContainText('3');
    await nav.click();
    await page.getByRole('tab', { name: /^Registrations/ }).click();
    await page.getByRole('button', { name: 'Dismiss: Xq Nav One' }).click();
    await page.getByRole('dialog', { name: 'Dismiss this registration request?' }).getByRole('button', { name: 'Dismiss' }).click();
    await expect(page.getByText('Dismissed the request for Xq Nav One.')).toBeVisible();
    await expect(nav).toContainText('2');
    await expect(nav).not.toContainText('3');
  });

  test('a request left in "processing" by a server instance that died is not lost', async ({ page }) => {
    const cls = await makeClass();
    const id = await seedRequest({ email: 'xt-stuck@example.com', contactName: 'Pat Stuck', studentName: 'Xq Stuck', classIds: [cls.id], reason: 'unknown_email' });
    await db().collection('registrationRequests').doc(id).update({
      status: 'processing', claimedAt: new Date(Date.now() - 3 * 3_600_000).toISOString(), claimedBy: 'owner:e2e_test_owner'
    });
    await openClasses(page, 'Registrations');
    // Three hours later, staff must be able to see and act on it again.
    await expect(page.getByText('Xq Stuck')).toBeVisible();
  });
});

// =============================================================================
// 2. Waitlist, drop and re-enroll
// =============================================================================

test.describe('roster: waitlist, drop and reinstate', () => {
  test('fill capacity, waitlist the next student, drop frees the seat, promote with a preview', async ({ page }) => {
    const cls = await makeClass({ capacity: '1' });
    await seedStudent('xq-first', 'Xq First');
    await seedStudent('xq-second', 'Xq Second');

    await openClasses(page);
    const roster = await openRoster(page, cls.name);

    let enroll = await enrollViaUi(page, roster, 'Xq First', 'xt-first@example.com');
    await expect(enroll.getByText('Xq First would take seat 1 of 1.')).toBeVisible();
    await enroll.getByRole('button', { name: 'Enroll', exact: true }).click();
    await expect(roster.getByText('Xq First')).toBeVisible();
    await expect(roster.getByText('1 of 1 seats')).toBeVisible();
    await expect(roster.getByText('Full', { exact: true })).toBeVisible();

    enroll = await enrollViaUi(page, roster, 'Xq Second', 'xt-second@example.com');
    await expect(enroll.getByText('No seat is free, so this student would join the waitlist.')).toBeVisible();
    await expect(enroll.getByText('Nothing is invoiced until a seat opens.')).toBeVisible();
    await enroll.getByRole('button', { name: 'Add to waitlist' }).click();
    await expect(roster.getByText('On waitlist (1)')).toBeVisible();
    await expect(roster.getByText('1 on waitlist')).toBeVisible();

    const promote = roster.getByRole('button', { name: 'Promote Xq Second from the waitlist' });
    await expect(promote).toBeDisabled();
    await expect(roster.getByText('This class is full — free a seat before promoting.')).toBeVisible();

    await rowMenu(page, 'Xq First', 'Drop…');
    const drop = page.getByRole('dialog', { name: 'Drop Xq First?' });
    await expect(drop.getByText(/stops billing for sessions after today/)).toBeVisible();
    await drop.getByRole('button', { name: 'Drop Xq First' }).click();
    await expect(roster.getByText('Xq First was dropped from')).toBeVisible();
    await expect(roster.getByText('0 of 1 seats')).toBeVisible();

    await expect(promote).toBeEnabled();
    await promote.click();
    const confirm = page.getByRole('dialog', { name: 'Promote Xq Second?' });
    await expect(confirm.getByText(/Xq Second would take seat 1 of 1/)).toBeVisible();
    await confirm.getByRole('button', { name: /^(Enroll|Promote)/ }).click();
    await expect(roster.getByText('Xq Second was promoted from the waitlist.')).toBeVisible();
    await expect(roster.getByText('1 of 1 seats')).toBeVisible();
    await expect(roster.getByText('On waitlist')).toHaveCount(0);
    await shot(page, 'roster-after-promote');
  });

  test('over-registering a class puts the overflow on the waitlist and the seat meter stays truthful', async ({ page }) => {
    const cls = await makeClass({ capacity: '2' });
    const names = ['Xq Over A', 'Xq Over B', 'Xq Over C', 'Xq Over D'];
    for (const [index, name] of names.entries()) {
      await seedStudent(`xq-over-${index}`, name);
      await api('enrollStudent', { classId: cls.id, studentId: `xq-over-${index}`, familyEmail: `xt-over${index}@example.com` });
    }
    await openClasses(page);
    await expect(page.getByText('2 of 2 seats').first()).toBeVisible();
    await expect(page.getByText('2 on waitlist').first()).toBeVisible();
    const roster = await openRoster(page, cls.name);
    await expect(roster.getByText('Enrolled (2)')).toBeVisible();
    await expect(roster.getByText('On waitlist (2)')).toBeVisible();
    await expect(roster.getByRole('button', { name: /^Promote/ })).toHaveCount(2);
    await expect(roster.getByRole('button', { name: /^Promote/ }).first()).toBeDisabled();
    await expect(roster.getByRole('button', { name: /^Promote/ }).last()).toBeDisabled();

    await rowMenu(page, 'Xq Over A', 'Drop…');
    await page.getByRole('dialog', { name: 'Drop Xq Over A?' }).getByRole('button', { name: 'Drop Xq Over A' }).click();
    await expect(roster.getByText('1 of 2 seats')).toBeVisible();
    await roster.getByRole('button', { name: 'Promote Xq Over C from the waitlist' }).click();
    await page.getByRole('dialog', { name: 'Promote Xq Over C?' }).getByRole('button', { name: /^(Enroll|Promote)/ }).click();
    await expect(roster.getByText('2 of 2 seats')).toBeVisible();
    // The seat is taken again: the remaining waitlisted student is blocked.
    await expect(roster.getByRole('button', { name: 'Promote Xq Over D from the waitlist' })).toBeDisabled();
  });

  test('drop then re-enroll from the Dropped section restores the student; the toast matches the outcome', async ({ page }) => {
    const cls = await makeClass({ capacity: '2' });
    await seedStudent('xq-back', 'Xq Back');
    await api('enrollStudent', { classId: cls.id, studentId: 'xq-back', familyEmail: 'xt-back@example.com' });

    await openClasses(page);
    const roster = await openRoster(page, cls.name);
    await rowMenu(page, 'Xq Back', 'Drop…');
    await page.getByRole('dialog', { name: 'Drop Xq Back?' }).getByRole('button', { name: 'Drop Xq Back' }).click();
    await expect(roster.getByText('Dropped (1)')).toBeVisible();
    // Dropped is collapsed by default and must be expanded to act on it.
    await expect(roster.getByRole('button', { name: 'Re-enroll Xq Back' })).toHaveCount(0);
    await roster.getByRole('button', { name: /Dropped \(1\)/ }).click();
    await roster.getByRole('button', { name: 'Re-enroll Xq Back' }).click();
    const confirm = page.getByRole('dialog', { name: 'Re-enroll Xq Back?' });
    await expect(confirm).toBeVisible();
    await confirm.getByRole('button', { name: 'Re-enroll' }).click();
    await expect(roster.getByText('Xq Back was re-enrolled.')).toBeVisible();
    await expect(roster.getByText('Enrolled (1)')).toBeVisible();
    await expect(roster.getByText('Dropped (1)')).toHaveCount(0);
  });

  test('re-enrolling into a class that filled up in the meantime does not claim a seat it has not got', async ({ page }) => {
    const cls = await makeClass({ capacity: '1' });
    await seedStudent('xq-gone', 'Xq Gone');
    await seedStudent('xq-taker', 'Xq Taker');
    await api('enrollStudent', { classId: cls.id, studentId: 'xq-gone', familyEmail: 'xt-gone@example.com' });
    const enrollments = await db().collection('enrollments').get();
    await api('dropEnrollment', { enrollmentId: enrollments.docs[0].id });
    await api('enrollStudent', { classId: cls.id, studentId: 'xq-taker', familyEmail: 'xt-taker@example.com' });

    await openClasses(page);
    const roster = await openRoster(page, cls.name);
    await roster.getByRole('button', { name: /Dropped \(1\)/ }).click();
    await roster.getByRole('button', { name: 'Re-enroll Xq Gone' }).click();
    const confirm = page.getByRole('dialog', { name: 'Re-enroll Xq Gone?' });
    await expect(confirm.getByText('No seat is free, so this student would join the waitlist.')).toBeVisible();
    await confirm.getByRole('button', { name: 'Re-enroll' }).click();

    await expect(roster.getByText('On waitlist (1)')).toBeVisible();
    await expect(roster.getByText('1 of 1 seats')).toBeVisible();
    // Whatever the toast says, it must not claim a seat was granted.
    await expect(roster.getByText('Xq Gone was re-enrolled.')).toHaveCount(0);
  });

  test('Add student with a start date stores it, and an invalid or impossible date is rejected clearly', async ({ page }) => {
    const cls = await makeClass({ capacity: '3' });
    await seedStudent('xq-dated', 'Xq Dated');
    await openClasses(page);
    const roster = await openRoster(page, cls.name);
    const enroll = await enrollViaUi(page, roster, 'Xq Dated', 'xt-dated@example.com');

    await enroll.getByLabel('Start date (optional)').fill('2099-10-27');
    await expect(enroll.getByText('Xq Dated would take seat 1 of 3.')).toBeVisible();
    await enroll.getByRole('button', { name: 'Enroll', exact: true }).click();
    await expect(roster.getByText('Xq Dated')).toBeVisible();
    const enrollment = await db().collection('enrollments').doc(`${cls.id}__xq-dated`).get();
    expect(enrollment.data().startDate).toBe('2099-10-27');
  });

  test('Add student rejects an invalid family email inline and never calls the server', async ({ page }) => {
    const cls = await makeClass();
    await seedStudent('xq-bademail', 'Xq Bad Email');
    await openClasses(page);
    const roster = await openRoster(page, cls.name);
    const enroll = await enrollViaUi(page, roster, 'Xq Bad Email', 'not-an-email');
    const enrollCalls = callCount(page, 'enrollStudent');
    await enroll.getByLabel('Family email').blur();
    await expect(enroll.getByText('Enter a valid email address.')).toBeVisible();
    await expect(enroll.getByRole('button', { name: 'Enroll', exact: true })).toBeDisabled();
    await expect(enroll.getByText('Fix the email address.')).toBeVisible();
    expect(enrollCalls.length).toBe(0);
  });

  test('a dropped student can be added again through Add student without a duplicate row', async ({ page }) => {
    const cls = await makeClass({ capacity: '3' });
    await seedStudent('xq-again', 'Xq Again');
    await api('enrollStudent', { classId: cls.id, studentId: 'xq-again', familyEmail: 'xt-again@example.com' });
    const [first] = (await db().collection('enrollments').get()).docs;
    await api('dropEnrollment', { enrollmentId: first.id });

    await openClasses(page);
    const roster = await openRoster(page, cls.name);
    const enroll = await enrollViaUi(page, roster, 'Xq Again', 'xt-again@example.com');
    await expect(enroll.getByRole('group', { name: /What will happen/ })).toBeVisible();
    await enroll.getByRole('button', { name: /^(Enroll|Enroll & invoice)$/ }).click();
    await expect(roster.getByText('Enrolled (1)')).toBeVisible();
    await expect(roster.getByText('Dropped')).toHaveCount(0);
    expect((await db().collection('enrollments').get()).size).toBe(1);
  });

  test('closing the roster mid-flow and reopening shows fresh data; Escape closes only the top dialog', async ({ page }) => {
    const cls = await makeClass({ capacity: '3' });
    await seedStudent('xq-esc', 'Xq Esc');
    await openClasses(page);
    const roster = await openRoster(page, cls.name);
    const enroll = await enrollViaUi(page, roster, 'Xq Esc', 'xt-esc@example.com');
    await expect(enroll.getByText('Xq Esc would take seat 1 of 3.')).toBeVisible();
    await page.keyboard.press('Escape');
    // Unsaved selection: the discard guard appears first.
    const discard = page.getByRole('dialog', { name: 'Discard this enrollment?' });
    await expect(discard).toBeVisible();
    await discard.getByRole('button', { name: 'Keep editing' }).click();
    await expect(enroll).toBeVisible();
    await page.keyboard.press('Escape');
    await page.getByRole('dialog', { name: 'Discard this enrollment?' }).getByRole('button', { name: 'Discard', exact: true }).click();
    await expect(enroll).toHaveCount(0);
    await expect(roster).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(roster).toHaveCount(0);
    await expect(rosterButton(page, cls.name)).toBeFocused();
  });
});

// =============================================================================
// 3. Class form
// =============================================================================

test.describe('class form edge cases', () => {
  test('last date before first date flags the last-date field and moves focus to it', async ({ page }) => {
    allowConsole(REACT_STYLE_WARNING);
    await openClasses(page);
    const dialog = await openNewClassForm(page);
    await fillClassForm(dialog, { ...BASE_FORM, startDate: '2099-11-12', endDate: '2099-10-13' });
    await submitForm(dialog);
    const field = dialog.locator('#class-form-endDate');
    await expect(dialog.getByText('The last class date must be on or after the first.')).toBeVisible();
    await expect(field).toHaveAttribute('aria-invalid', 'true');
    await expect(field).toBeFocused();
    await expect(dialog.getByText('The class was not saved. Please fix the highlighted field.')).toBeVisible();
    await expect(dialog.locator('#class-form-name')).toHaveValue('XT Form Class');
    // Fixing the field clears its error.
    await field.fill('2099-12-01');
    await expect(dialog.getByText('The last class date must be on or after the first.')).toHaveCount(0);
  });

  test('meeting days that never fall inside the date range are reported on the days control', async ({ page }) => {
    await openClasses(page);
    const dialog = await openNewClassForm(page);
    // 2099-10-13 is a Tuesday and 2099-10-14 a Wednesday: no Saturday inside.
    await fillClassForm(dialog, { ...BASE_FORM, days: ['Saturday'], startDate: '2099-10-13', endDate: '2099-10-14' });
    await submitForm(dialog);
    await expect(dialog.getByText('No class meets on those days between the first and last date.')).toBeVisible();
    await expect(dialog.locator('#class-form-weekdays')).toBeFocused();
  });

  test('a class cannot be given a time span where the end is not after the start', async ({ page }) => {
    await openClasses(page);
    const dialog = await openNewClassForm(page);
    await fillClassForm(dialog, { ...BASE_FORM, startTime: '16:30', endTime: '15:30' });
    await submitForm(dialog);
    await expect(dialog.getByText('The end time must be after the start time.')).toBeVisible();
    await expect(dialog.locator('#class-form-endTime')).toHaveAttribute('aria-invalid', 'true');
  });

  test('price inputs: every accepted format is stored exactly; every rejected one explains itself', async ({ page }) => {
    allowConsole(REACT_STYLE_WARNING);
    await openClasses(page);
    const dialog = await openNewClassForm(page);
    await fillClassForm(dialog, BASE_FORM);

    const rejected = [
      ['12.345', 'must be a dollar amount like 75 or 75.00'],
      ['-5', 'must be a dollar amount'],
      ['abc', 'must be a dollar amount'],
      ['1e3', 'must be a dollar amount'],
      ['10000.01', 'sanity limit'],
      ['99999999999999999999', 'too large'],
      ['   ', 'Price is required']
    ];
    for (const [value, message] of rejected) {
      await dialog.locator('#class-form-amount').fill(value);
      await submitForm(dialog);
      await expect(dialog.getByText(message, { exact: false }).first(), `price "${value}"`).toBeVisible();
      await expect(dialog.locator('#class-form-amount')).toHaveAttribute('aria-invalid', 'true');
    }

    // Padding, a dollar sign and thousands separators are all fine.
    await dialog.locator('#class-form-amount').fill('  $1,250.5 ');
    await submitForm(dialog);
    await expect(page.getByText('XT Form Class created.')).toBeVisible();
    await expect(page.getByText('$1,250.50 per session').first()).toBeVisible();
  });

  test('price models: label, invoice-timing options and frequency control follow the chosen model', async ({ page }) => {
    await openClasses(page);
    const dialog = await openNewClassForm(page);
    const timing = dialog.locator('#class-form-timing');

    await dialog.getByRole('radio', { name: /One price for the class/ }).check();
    await expect(dialog.getByRole('textbox', { name: 'Price for the class' })).toBeVisible();
    await expect(timing.locator('option')).toHaveText(['When the student enrolls', 'After the class ends']);
    await expect(dialog.locator('#class-form-frequency')).toHaveCount(0);

    await dialog.getByRole('radio', { name: /Per month/ }).check();
    await expect(dialog.getByRole('textbox', { name: 'Price per month' })).toBeVisible();
    await expect(timing.locator('option')).toHaveText(['At the start of each month', 'At the end of each month']);

    await dialog.getByRole('radio', { name: /Per session/ }).check();
    await expect(dialog.getByRole('textbox', { name: 'Price per session' })).toBeVisible();
    await expect(timing.locator('option')).toHaveText(['In advance', 'After the class']);
    await expect(dialog.locator('#class-form-frequency option')).toHaveText(['Each class', 'Every week', 'Every two weeks']);
  });

  test('flat and monthly classes save and describe their billing in plain words', async ({ page }) => {
    await openClasses(page);
    for (const [name, model, amount, timing, expected] of [
      ['XT Flat Class', /One price/, '300', 'After the class ends', '$300.00 for the full class'],
      ['XT Monthly Class', /Per month/, '120.5', 'At the end of each month', '$120.50 per month']
    ]) {
      const dialog = await openNewClassForm(page);
      await fillClassForm(dialog, { ...BASE_FORM, name, model, amount, timing });
      await expect(dialog.getByRole('status').filter({ hasText: /sessions? ·/ })).toBeVisible();
      await submitForm(dialog);
      await expect(page.getByText(expected).first()).toBeVisible();
    }
    await expect(page.getByText('Invoiced once, after the class ends')).toBeVisible();
    await expect(page.getByText('Invoiced monthly, at the end of each month')).toBeVisible();
  });

  test('a free (0) class is allowed and shows as $0.00, not as missing', async ({ page }) => {
    await openClasses(page);
    const dialog = await openNewClassForm(page);
    await fillClassForm(dialog, { ...BASE_FORM, name: 'XT Free Class', amount: '0' });
    await submitForm(dialog);
    await expect(page.getByText('$0.00 per session').first()).toBeVisible();
  });

  test('names and descriptions: spaces are trimmed, emoji and CJK survive, a slash is refused, length is capped', async ({ page }) => {
    allowConsole(REACT_STYLE_WARNING);
    await openClasses(page);
    let dialog = await openNewClassForm(page);
    await fillClassForm(dialog, { ...BASE_FORM, name: 'bad/name' });
    await submitForm(dialog);
    await expect(dialog.getByText('Class name cannot contain "/".')).toBeVisible();

    await fillClassForm(dialog, { name: '   📚 Reading 日本語 ✨   ', description: '  line one\n\nline  three  ' });
    await submitForm(dialog);
    await expect(page.getByText('📚 Reading 日本語 ✨ created.')).toBeVisible();
    await expect(page.getByRole('button', { name: '📚 Reading 日本語 ✨', exact: true })).toBeVisible();

    // Search finds it by the emoji too.
    await page.getByLabel('Search classes').fill('日本語');
    await expect(rosterButton(page, '📚 Reading 日本語 ✨')).toBeVisible();
    await page.getByLabel('Search classes').fill('');

    // Edit reopens with the trimmed values.
    await moreButton(page, '📚 Reading 日本語 ✨').click();
    await page.getByRole('menuitem', { name: 'Edit' }).click();
    dialog = page.getByRole('dialog', { name: 'Edit class' });
    await expect(dialog.locator('#class-form-name')).toHaveValue('📚 Reading 日本語 ✨');
    await expect(dialog.locator('#class-form-description')).toHaveValue('line one\n\nline  three');

    // The name input stops at 100 characters; the counter flags >500 for the description.
    await dialog.locator('#class-form-name').fill('W'.repeat(140));
    await expect(dialog.locator('#class-form-name')).toHaveValue('W'.repeat(100));
    await dialog.locator('#class-form-description').fill('d'.repeat(600));
    await expect(dialog.getByText('600 / 500')).toBeVisible();
  });

  test('a 100-character unbroken name does not break the list or the roster at phone width', async ({ browser }) => {
    const name = `XT${'W'.repeat(98)}`;
    await makeClass({ name });
    const page = await newVisitor(browser, { viewport: { width: 375, height: 800 } });
    await page.goto('/');
    await enterPin(page, OWNER_PIN);
    await page.getByRole('button', { name: 'Admin', exact: true }).last().click();
    await page.getByRole('button', { name: /^Classes/ }).click();
    await expect(rosterButton(page, name)).toBeVisible();
    expect((await overflowOf(page)).main).toBeLessThanOrEqual(0);
    await rosterButton(page, name).click();
    await expect(page.getByRole('dialog').first()).toBeVisible();
    const overflow = await overflowOf(page);
    overflow.dialogs.forEach((value) => expect(value).toBeLessThanOrEqual(0));
  });

  test('past dates are accepted; an ended open class is not offered on the public page', async ({ page, browser }) => {
    await openClasses(page);
    const dialog = await openNewClassForm(page);
    await fillClassForm(dialog, {
      ...BASE_FORM, name: 'XT Long Gone', startDate: '2020-01-07', endDate: '2020-02-27', status: 'Open for registration'
    });
    await submitForm(dialog);
    await expect(page.getByText('XT Long Gone created.')).toBeVisible();
    await expect(rosterButton(page, 'XT Long Gone')).toBeVisible();

    const visitor = await newVisitor(browser);
    await visitor.goto('/register');
    await expect(visitor.getByText('Registration is closed right now')).toBeVisible({ timeout: 20_000 });
    await expect(visitor.getByText('XT Long Gone')).toHaveCount(0);
  });

  test('a class created as Closed is findable straight after saving', async ({ page }) => {
    await openClasses(page);
    const dialog = await openNewClassForm(page);
    await fillClassForm(dialog, { ...BASE_FORM, name: 'XT Closed On Create', status: 'Closed' });
    await submitForm(dialog);
    await expect(page.getByText('XT Closed On Create created.')).toBeVisible();
    // The default "Active" filter hides Closed classes: the new class must not
    // silently disappear from the list the owner is looking at.
    await expect(rosterButton(page, 'XT Closed On Create')).toBeVisible();
  });

  test('a deactivated instructor still shows by name, and saving points at the field to fix', async ({ page }) => {
    allowConsole(REACT_STYLE_WARNING);
    await db().collection('users').doc('xq-tutor-1').set({
      name: 'Xq Tutor One', role: 'employee', isActive: true, isTutor: true, createdAt: new Date().toISOString()
    });
    const cls = await makeClass({ instructorId: 'xq-tutor-1' });
    await db().collection('users').doc('xq-tutor-1').update({ isActive: false });

    await openClasses(page);
    await moreButton(page, cls.name).click();
    await page.getByRole('menuitem', { name: 'Edit' }).click();
    const dialog = page.getByRole('dialog', { name: 'Edit class' });
    await expect(dialog.locator('#class-form-instructorId')).toHaveValue('xq-tutor-1');
    await expect(dialog.locator('#class-form-instructorId option:checked')).toHaveText('Xq Tutor One');
    await dialog.locator('#class-form-capacity').fill('5');
    await submitForm(dialog);
    await expect(dialog.getByText('Choose an instructor from the list.')).toBeVisible();
    await expect(dialog.locator('#class-form-instructorId')).toBeFocused();
    await dialog.locator('#class-form-instructorId').selectOption('');
    await submitForm(dialog);
    await expect(page.getByText(`${cls.name} updated.`)).toBeVisible();
  });

  test('seats cannot drop below the students already seated, and the reason is shown', async ({ page }) => {
    const cls = await makeClass({ capacity: '3' });
    for (const n of [1, 2]) {
      await seedStudent(`xq-cap-${n}`, `Xq Cap ${n}`);
      await api('enrollStudent', { classId: cls.id, studentId: `xq-cap-${n}`, familyEmail: `xt-cap${n}@example.com` });
    }
    await openClasses(page);
    await moreButton(page, cls.name).click();
    await page.getByRole('menuitem', { name: 'Edit' }).click();
    const dialog = page.getByRole('dialog', { name: 'Edit class' });
    await dialog.locator('#class-form-capacity').fill('1');
    await submitForm(dialog);
    await expect(dialog.getByText(/already has 2 seats taken/)).toBeVisible();
    await expect(dialog).toBeVisible();
    // Leaving the field blank means unlimited and must be accepted.
    await dialog.locator('#class-form-capacity').fill('');
    await submitForm(dialog);
    await expect(page.getByText(`${cls.name} updated.`)).toBeVisible();
    await expect(page.getByText('2 enrolled').first()).toBeVisible();
  });

  test('capacity must be a whole number from 1 to 500', async ({ page }) => {
    allowConsole(REACT_STYLE_WARNING);
    await openClasses(page);
    const dialog = await openNewClassForm(page);
    for (const value of ['0', '501', '2.5']) {
      await fillClassForm(dialog, { ...BASE_FORM, capacity: value });
      await submitForm(dialog);
      await expect(dialog.getByText('Seats must be a whole number from 1 to 500', { exact: false }), `capacity ${value}`).toBeVisible();
    }
  });

  test('a student-holding class with locked billing explains what is locked and still saves allowed fields', async ({ page }) => {
    const cls = await makeClass({ capacity: '4' });
    await seedStudent('xq-lock', 'Xq Lock');
    await api('enrollStudent', { classId: cls.id, studentId: 'xq-lock', familyEmail: 'xt-lock@example.com' });
    await db().collection('classes').doc(cls.id).update({ billingLockedAt: new Date().toISOString() });

    await openClasses(page);
    await moreButton(page, cls.name).click();
    await page.getByRole('menuitem', { name: 'Edit' }).click();
    const dialog = page.getByRole('dialog', { name: 'Edit class' });
    await expect(dialog.getByText('Prices and schedule are locked because invoices have been created.')).toBeVisible();
    for (const selector of ['#class-form-startTime', '#class-form-endTime', '#class-form-startDate', '#class-form-endDate', '#class-form-amount', '#class-form-timing']) {
      await expect(dialog.locator(selector), selector).toBeDisabled();
    }
    await expect(dialog.getByRole('button', { name: 'Tuesday', exact: true })).toBeDisabled();
    await expect(dialog.getByRole('radio', { name: /Per session/ })).toBeDisabled();
    await expect(dialog.locator('#class-form-name')).toBeEnabled();
    await expect(dialog.locator('#class-form-capacity')).toBeEnabled();
    await dialog.locator('#class-form-name').fill(`${cls.name} renamed`);
    await submitForm(dialog);
    await expect(page.getByText(`${cls.name} renamed updated.`)).toBeVisible();
  });

  test('changing the first date of a class that already has students is explained on save', async ({ page }) => {
    const cls = await makeClass();
    await seedStudent('xq-start', 'Xq Start');
    await api('enrollStudent', { classId: cls.id, studentId: 'xq-start', familyEmail: 'xt-start@example.com' });
    await openClasses(page);
    await moreButton(page, cls.name).click();
    await page.getByRole('menuitem', { name: 'Edit' }).click();
    const dialog = page.getByRole('dialog', { name: 'Edit class' });
    await dialog.locator('#class-form-startDate').fill('2099-10-20');
    await submitForm(dialog);
    await expect(dialog.getByText(/start date can’t change once students are enrolled/)).toBeVisible();
    await expect(dialog.locator('#class-form-startDate')).toHaveValue('2099-10-20');
  });

  test('unsaved edits are guarded: Escape and the backdrop ask first, Keep editing keeps the text', async ({ page }) => {
    await openClasses(page);
    const dialog = await openNewClassForm(page);
    await dialog.locator('#class-form-name').fill('XT Guarded');
    await page.keyboard.press('Escape');
    const guard = page.getByRole('dialog', { name: 'Discard changes?' });
    await expect(guard).toBeVisible();
    await guard.getByRole('button', { name: 'Keep editing' }).click();
    await expect(dialog.locator('#class-form-name')).toHaveValue('XT Guarded');
    await page.mouse.click(5, 5);
    await expect(page.getByRole('dialog', { name: 'Discard changes?' })).toBeVisible();
    await page.getByRole('dialog', { name: 'Discard changes?' }).getByRole('button', { name: 'Discard', exact: true }).click();
    await expect(dialog).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'New class' })).toBeFocused();
    await expect(page.getByText('XT Guarded')).toHaveCount(0);
  });

  test('creating a class twice with a double-click on Create makes one class', async ({ page }) => {
    await openClasses(page);
    const calls = callCount(page, 'createClass');
    await delayCallable(page, 'createClass', 1500);
    const dialog = await openNewClassForm(page);
    await fillClassForm(dialog, { ...BASE_FORM, name: 'XT Single Create' });
    await dialog.getByRole('button', { name: 'Create class' }).dblclick();
    await expect(page.getByText('XT Single Create created.')).toBeVisible();
    expect(calls.length).toBe(1);
    const created = await db().collection('classes').where('name', '==', 'XT Single Create').get();
    expect(created.size).toBe(1);
  });
});

test.describe('class form error styling', () => {
  test('fixing an invalid field restores its normal border colour and logs no React warning', async ({ page }) => {
    await openClasses(page);
    const dialog = await openNewClassForm(page);
    await fillClassForm(dialog, { ...BASE_FORM, startDate: '2099-11-12', endDate: '2099-10-13' });
    const field = dialog.locator('#class-form-endDate');
    const normal = await field.evaluate((el) => getComputedStyle(el).borderTopColor);
    await submitForm(dialog);
    await expect(dialog.getByText('The last class date must be on or after the first.')).toBeVisible();
    await field.fill('2099-12-01');
    await expect(dialog.getByText('The last class date must be on or after the first.')).toHaveCount(0);
    // Measure unfocused, so the focus ring is not what is being compared.
    await field.evaluate((el) => el.blur());
    expect(await field.evaluate((el) => getComputedStyle(el).borderTopColor)).toBe(normal);
  });
});

// =============================================================================
// 4. Cancel a session
// =============================================================================

test.describe('cancel a session', () => {
  test('cancel and restore a meeting day; a non-meeting day is refused with a clear message', async ({ page }) => {
    const cls = await makeClass();
    await openClasses(page);
    await moreButton(page, cls.name).click();
    await page.getByRole('menuitem', { name: 'Cancel a session' }).click();
    const dialog = page.getByRole('dialog', { name: 'Cancel a session' });
    await expect(dialog.getByText('No sessions have been cancelled.')).toBeVisible();
    await expect(dialog.getByRole('button', { name: 'Cancel this session' })).toBeDisabled();

    // 2099-10-14 is a Wednesday: not a meeting day for a Tue/Thu class.
    await dialog.getByLabel('Session date').fill('2099-10-14');
    await dialog.getByRole('button', { name: 'Cancel this session' }).click();
    await expect(dialog.getByText('That date is not one of this class’s meeting days.')).toBeVisible();

    await dialog.getByLabel('Session date').fill('2099-10-15');
    await dialog.getByRole('button', { name: 'Cancel this session' }).click();
    await expect(dialog.getByText(/Cancelled the session on /)).toBeVisible();
    await expect(dialog.getByRole('button', { name: /^Restore the session on/ })).toHaveCount(1);
    await expect(dialog.getByLabel('Session date')).toHaveValue('');

    await dialog.getByRole('button', { name: /^Restore the session on/ }).click();
    await expect(dialog.getByText(/Restored the session on /)).toBeVisible();
    await expect(dialog.getByText('No sessions have been cancelled.')).toBeVisible();
    const stored = await db().collection('classes').doc(cls.id).get();
    expect(stored.data().cancelledDates).toEqual([]);
  });

  test('a date outside the class range and an already-invoiced session are refused', async ({ page }) => {
    const cls = await makeClass({ model: 'per_session', frequency: 'weekly' });
    const enrollmentId = `${cls.id}__xq-billed`;
    const periodKey = billingModule.getPeriodKeyForDate(
      { ...cls, schedule: cls.schedule, startDate: cls.startDate, endDate: cls.endDate, billing: cls.billing, pricing: { model: 'per_session' } },
      '2099-10-15'
    );
    expect(periodKey).toBeTruthy();
    await db().collection('classes').doc(cls.id).update({ billingLockedAt: new Date().toISOString() });
    await db().collection('enrollments').doc(enrollmentId).set({
      classId: cls.id, studentId: 'xq-billed', studentName: 'Xq Billed', status: 'active', familyEmail: 'xt-billed@example.com'
    });
    await db().collection('enrollments').doc(enrollmentId).collection('billedPeriods').doc(periodKey).set({
      invoiceId: 'xt-inv', lineId: 'l1', billedAt: new Date().toISOString()
    });

    await openClasses(page);
    await moreButton(page, cls.name).click();
    await page.getByRole('menuitem', { name: 'Cancel a session' }).click();
    const dialog = page.getByRole('dialog', { name: 'Cancel a session' });
    await dialog.getByLabel('Session date').fill('2099-10-15');
    await dialog.getByRole('button', { name: 'Cancel this session' }).click();
    await expect(dialog.getByText(/already been invoiced/)).toBeVisible();

    // Outside the class's date range the browser's own min/max validation
    // stops the submit; nothing is sent.
    const calls = callCount(page, 'cancelClassSession');
    await dialog.getByLabel('Session date').fill('2099-12-01');
    await dialog.getByRole('button', { name: 'Cancel this session' }).click();
    expect(await dialog.getByLabel('Session date').evaluate((input) => input.validity.rangeOverflow)).toBe(true);
    expect(calls.length).toBe(0);
    // Done returns focus to the menu button that opened it.
    await dialog.getByRole('button', { name: 'Done' }).click();
    await expect(moreButton(page, cls.name)).toBeFocused();
  });

  test('cancelled sessions show in the class list, and double-submitting cancels once', async ({ page }) => {
    const cls = await makeClass();
    await openClasses(page);
    await moreButton(page, cls.name).click();
    await page.getByRole('menuitem', { name: 'Cancel a session' }).click();
    const dialog = page.getByRole('dialog', { name: 'Cancel a session' });
    const calls = callCount(page, 'cancelClassSession');
    await delayCallable(page, 'cancelClassSession', 800);
    await dialog.getByLabel('Session date').fill('2099-10-13');
    await dialog.getByRole('button', { name: 'Cancel this session' }).dblclick();
    await expect(dialog.getByText(/Cancelled the session on /)).toBeVisible();
    expect(calls.length).toBe(1);
    const stored = await db().collection('classes').doc(cls.id).get();
    expect(stored.data().cancelledDates).toEqual(['2099-10-13']);
  });
});

// =============================================================================
// 5. Billing settings
// =============================================================================

test.describe('classes & invoicing settings', () => {
  test('fee levels: add, validate, save, default moves when the default is removed, last level cannot be removed', async ({ page }) => {
    await openSettings(page);
    const card = page.locator('#classes-invoicing-settings');
    await expect(card.getByText(/These are suggested fee levels/)).toBeVisible();
    // Saving the suggestions confirms them.
    await card.getByRole('button', { name: 'Save fee levels' }).click();
    await expect(page.getByText('Classes & invoicing settings saved.')).toBeVisible();
    await expect(card.getByText(/These are suggested fee levels/)).toHaveCount(0);

    await card.getByRole('button', { name: 'Add a fee level' }).click();
    await expect(card.getByLabel('Fee level 3 name')).toBeVisible();
    await card.getByRole('button', { name: 'Save class settings' }).click();
    await expect(card.getByText('Give every fee level a name and an amount, or remove the empty ones.')).toBeVisible();

    await card.getByLabel('Fee level 3 name').fill('Premium');
    await card.getByLabel('Fee level 3 amount in dollars').fill('200');
    await card.getByRole('button', { name: 'Save class settings' }).click();
    await expect(page.getByText('Classes & invoicing settings saved.')).toBeVisible();
    await expect(card.getByLabel('Fee level 3 amount in dollars')).toHaveValue('200.00');

    // The default is Standard; remove it and the default must move, not vanish.
    await expect(card.getByRole('radio', { name: 'Standard' })).toBeChecked();
    await card.getByRole('button', { name: 'Remove fee level Standard' }).click();
    await expect(card.getByRole('radio', { name: 'Standard' })).toHaveCount(0);
    await expect(card.getByRole('radio', { checked: true })).toHaveCount(1);
    await card.getByRole('button', { name: 'Save class settings' }).click();
    await expect(page.getByText('Classes & invoicing settings saved.')).toBeVisible();

    await card.getByRole('button', { name: 'Remove fee level Extended' }).click();
    await expect(card.getByRole('button', { name: /^Remove fee level/ }).first()).toBeDisabled();
  });

  test('an invalid fee amount is rejected with a message that says what is wrong', async ({ page }) => {
    allowConsole(/Error updating settings|Failed to save class billing settings/);
    await openSettings(page);
    const card = page.locator('#classes-invoicing-settings');
    await card.getByRole('button', { name: 'Add a fee level' }).click();
    await card.getByLabel('Fee level 3 name').fill('Premium');
    for (const [value, message] of [['12.345', /dollar amount/], ['-1', /dollar amount/], ['20000', /limit/], ['x', /dollar amount/]]) {
      await card.getByLabel('Fee level 3 amount in dollars').fill(value);
      await card.getByRole('button', { name: /^Save (class settings|fee levels)$/ }).click();
      await expect(card.getByRole('alert').filter({ hasText: message }), value).toBeVisible();
      await expect(card.getByText(/Invalid value for registrationFeeTiers/)).toHaveCount(0);
    }
  });

  test('a fee level that a class uses cannot be removed, and the message names the class', async ({ page }) => {
    allowConsole(/Error updating settings|Failed to save class billing settings/);
    await api('updateSettings', {
      registrationFeeTiers: [{ id: 'standard', label: 'Standard', amount: '75' }, { id: 'extended', label: 'Extended', amount: '150' }],
      defaultRegistrationFeeTier: 'standard'
    });
    const cls = await makeClass({ registrationFeeTier: 'extended' });
    await openSettings(page);
    const card = page.locator('#classes-invoicing-settings');
    await card.getByRole('button', { name: 'Remove fee level Extended' }).click();
    await card.getByRole('button', { name: 'Save class settings' }).click();
    await expect(card.getByText(`The fee level used by "${cls.name}" can't be removed.`)).toBeVisible();
  });

  test('days-before-class validation rejects out-of-range and fractional values', async ({ page }) => {
    await api('updateSettings', {
      registrationFeeTiers: [{ id: 'standard', label: 'Standard', amount: '75' }],
      defaultRegistrationFeeTier: 'standard'
    });
    await openSettings(page);
    const card = page.locator('#classes-invoicing-settings');
    const lead = card.getByLabel(/Days before each class to invoice/);
    for (const value of ['15', '-1', '1.5']) {
      await lead.fill(value);
      await card.getByRole('button', { name: 'Save class settings' }).click();
      await expect(card.getByText('Days before each class must be a whole number from 0 to 14.'), value).toBeVisible();
    }
    await lead.fill('5');
    await card.getByRole('button', { name: 'Save class settings' }).click();
    await expect(page.getByText('Classes & invoicing settings saved.')).toBeVisible();
    await expect(lead).toHaveValue('5');
  });

  test('school-year month is locked once registration fees exist, with the reason visible', async ({ page }) => {
    await db().collection('registrationFees').doc('xq-locked__2099-00').set({
      studentId: 'xq-locked', familyEmail: 'xt-locked@example.com', schoolYear: '2099-00', tierId: 'standard', status: 'invoiced', invoiceId: 'xt'
    });
    await openSettings(page);
    const card = page.locator('#classes-invoicing-settings');
    await expect(card.getByLabel('School year starts in')).toBeDisabled();
    await expect(card.getByText('The school year start month can’t change once registration fees exist.')).toBeVisible();
  });

  test('school-year month can change before any fee exists and the preview line follows it', async ({ page }) => {
    await api('updateSettings', {
      registrationFeeTiers: [{ id: 'standard', label: 'Standard', amount: '75' }],
      defaultRegistrationFeeTier: 'standard'
    });
    await openSettings(page);
    const card = page.locator('#classes-invoicing-settings');
    await card.getByLabel('School year starts in').selectOption('September');
    await expect(card.getByText('School year runs September 1 – August 31.')).toBeVisible();
    await card.getByRole('button', { name: 'Save class settings' }).click();
    await expect(page.getByText('Classes & invoicing settings saved.')).toBeVisible();
    const stored = await db().collection('settings').doc('appSettings').get();
    expect(stored.data().schoolYearStartMonth).toBe(9);
  });

  test('invoicing cannot be turned on while QuickBooks is disconnected, and says why', async ({ page }) => {
    await api('updateSettings', {
      registrationFeeTiers: [{ id: 'standard', label: 'Standard', amount: '75' }],
      defaultRegistrationFeeTier: 'standard'
    });
    await openSettings(page);
    const card = page.locator('#classes-invoicing-settings');
    await expect(card.getByText('Invoicing is OFF')).toBeVisible();
    await expect(card.getByRole('button', { name: 'Turn on invoicing…' })).toBeDisabled();
    await expect(card.getByText('Connect QuickBooks above before turning on invoicing.')).toBeVisible();
  });

  test('invoicing on/off with a connected QuickBooks: confirm text, state on the Invoices tab, off again, disconnect warning', async ({ page }) => {
    await api('updateSettings', {
      registrationFeeTiers: [{ id: 'standard', label: 'Standard', amount: '75' }],
      defaultRegistrationFeeTier: 'standard'
    });
    await setSettings({ hasQuickbooksConnection: true });
    await openSettings(page);
    const card = page.locator('#classes-invoicing-settings');

    await card.getByRole('button', { name: 'Turn on invoicing…' }).click();
    const confirm = page.getByRole('dialog', { name: 'Turn on invoicing?' });
    await expect(confirm.getByText(/Real invoices will be created in QuickBooks and emailed to families/)).toBeVisible();
    await confirm.getByRole('button', { name: 'Cancel' }).click();
    await expect(card.getByText('Invoicing is OFF')).toBeVisible();

    await card.getByRole('button', { name: 'Turn on invoicing…' }).click();
    await page.getByRole('dialog', { name: 'Turn on invoicing?' }).getByRole('button', { name: 'Turn on invoicing' }).click();
    await expect(page.getByText('Invoicing is now ON.')).toBeVisible();
    await expect(card.getByText('Invoicing is ON')).toBeVisible();

    // Elsewhere: QuickBooks gets disconnected while invoicing stays on.
    await setSettings({ hasQuickbooksConnection: false });
    await page.getByRole('button', { name: /^Classes/ }).click();
    await page.getByRole('tab', { name: /^Invoices/ }).click();
    await expect(page.getByText("Invoicing is on, but QuickBooks isn't connected, so nothing is being sent.")).toBeVisible();
    await expect(page.getByRole('button', { name: 'Run billing now' })).toBeDisabled();
    await expect(page.getByText(/Run billing now is unavailable: QuickBooks isn't connected\./)).toBeVisible();
    // A preview is still allowed and says why it cannot be run.
    await page.getByRole('button', { name: 'Preview next billing run' }).click();
    const preview = page.getByRole('dialog', { name: 'Billing run preview' });
    await expect(preview.getByText("QuickBooks isn't connected, so a real run is unavailable.")).toBeVisible();
    await preview.getByRole('button', { name: 'Close', exact: true }).click();

    // Turning it off requires a confirm and works even though QuickBooks is gone.
    await page.getByRole('button', { name: /^Settings/ }).click();
    await expect(card.getByText(/QuickBooks isn't connected, so nothing is being sent/)).toBeVisible();
    await card.getByRole('button', { name: 'Turn off invoicing' }).click();
    await page.getByRole('dialog', { name: 'Turn off invoicing?' }).getByRole('button', { name: 'Turn off invoicing' }).click();
    await expect(page.getByText('Invoicing is now OFF.')).toBeVisible();
    await expect(card.getByText('Invoicing is OFF')).toBeVisible();
  });

  test('invoicing cannot be enabled while there are unsaved fee-level edits', async ({ page }) => {
    await api('updateSettings', {
      registrationFeeTiers: [{ id: 'standard', label: 'Standard', amount: '75' }],
      defaultRegistrationFeeTier: 'standard'
    });
    await setSettings({ hasQuickbooksConnection: true });
    await openSettings(page);
    const card = page.locator('#classes-invoicing-settings');
    await card.getByLabel('Fee level 1 amount in dollars').fill('80');
    await expect(card.getByRole('button', { name: 'Turn on invoicing…' })).toBeDisabled();
    await expect(card.getByText('Save your changes first.')).toBeVisible();
  });
});

// =============================================================================
// 6. Invoices tab: every state
// =============================================================================

const seedInvoiceStates = async () => {
  const ids = {};
  ids.failed = await seedInvoice({
    id: 'xt-failed', fields: {
      familyEmail: 'xt-failed@example.com', status: 'failed', lastError: 'QuickBooks rejected the invoice: ItemRef is invalid.', attempts: 3
    }
  });
  ids.created = await seedInvoice({
    id: 'xt-created', fields: {
      familyEmail: 'xt-created@example.com', status: 'created', quickbooksInvoiceId: 'QB101', quickbooksDocNumber: '1043',
      lastError: 'Could not email yet.', payUrl: 'https://example.com/pay/101'
    }
  });
  ids.sent = await seedInvoice({
    id: 'xt-sent', fields: {
      familyEmail: 'xt-sent@example.com', status: 'sent', quickbooksInvoiceId: 'QB102', quickbooksDocNumber: '1044',
      payUrl: 'https://example.com/pay/102', sentAt: new Date().toISOString()
    }
  });
  ids.paid = await seedInvoice({
    id: 'xt-paid', fields: {
      familyEmail: 'xt-paid@example.com', status: 'paid', quickbooksInvoiceId: 'QB103', quickbooksDocNumber: '1045',
      paidAt: new Date().toISOString()
    }
  });
  ids.voidTuition = await seedInvoice({
    id: 'xt-void-tuition', fields: {
      familyEmail: 'xt-void@example.com', status: 'void', quickbooksInvoiceId: 'QB104', lastError: 'Voided in QuickBooks.'
    }
  });
  ids.voidMayExist = await seedInvoice({
    id: 'xt-void-mayexist', kind: 'registration', fields: {
      familyEmail: 'xt-mayexist@example.com', status: 'void', qbMayExist: true, lastError: 'Withdrawn while QuickBooks was being asked to create it.'
    }
  });
  ids.feeWaived = await seedInvoice({
    id: 'xt-fee-waived', kind: 'registration', fields: {
      familyEmail: 'xt-waived@example.com', status: 'sent', quickbooksInvoiceId: 'QB105', quickbooksDocNumber: '1046', feeWaived: true
    }
  });
  ids.mismatch = await seedInvoice({
    id: 'xt-mismatch', fields: {
      familyEmail: 'xt-mismatch@example.com', status: 'created', quickbooksInvoiceId: 'QB106', quickbooksDocNumber: '1047', amountMismatch: true
    }
  });
  return ids;
};

const invoiceRow = (page, email) => page.getByRole('listitem').filter({ hasText: email });

test.describe('invoices tab', () => {
  test('each invoice state shows the right badge, copy and actions', async ({ page }) => {
    await seedInvoiceStates();
    await openClasses(page, 'Invoices');
    await page.getByRole('button', { name: 'All', exact: true }).click();
    await shot(page, 'invoices-all-states');

    const failed = invoiceRow(page, 'xt-failed@example.com');
    await expect(failed.getByText('Needs attention')).toBeVisible();
    await expect(failed.getByText('Tuition', { exact: true })).toBeVisible();
    await expect(failed.getByText('QuickBooks rejected the invoice: ItemRef is invalid.')).toBeVisible();
    await expect(failed.getByText('$80.00')).toBeVisible();
    await expect(failed.getByRole('button', { name: 'Retry: xt-failed@example.com' })).toBeVisible();

    const created = invoiceRow(page, 'xt-created@example.com');
    await expect(created.getByText('Created, not emailed yet')).toBeVisible();
    await expect(created.getByText('QuickBooks #1043')).toBeVisible();
    await expect(created.getByRole('button', { name: 'Send: xt-created@example.com' })).toBeVisible();
    await expect(created.getByRole('link', { name: /Open in QuickBooks/ })).toHaveAttribute('href', /txnId=QB101/);
    await expect(created.getByRole('link', { name: /Open in QuickBooks/ })).toHaveAttribute('rel', /noopener/);

    const sent = invoiceRow(page, 'xt-sent@example.com');
    await expect(sent.getByText('Sent', { exact: true })).toBeVisible();
    await expect(sent.getByRole('button', { name: 'Resend: xt-sent@example.com' })).toBeVisible();

    const paid = invoiceRow(page, 'xt-paid@example.com');
    await expect(paid.getByText('Paid', { exact: true })).toBeVisible();
    await expect(paid.getByRole('button', { name: /^(Retry|Send|Resend|Bill again|Leave void)/ })).toHaveCount(0);

    const voidTuition = invoiceRow(page, 'xt-void@example.com');
    await expect(voidTuition.getByText('Void', { exact: true })).toBeVisible();
    await expect(voidTuition.getByText('Voided — not billed again yet.')).toBeVisible();
    await expect(voidTuition.getByRole('button', { name: 'Bill again: xt-void@example.com' })).toBeVisible();
    await expect(voidTuition.getByRole('button', { name: 'Leave void: xt-void@example.com' })).toBeVisible();

    const mayExist = invoiceRow(page, 'xt-mayexist@example.com');
    await expect(mayExist.getByText('Registration fee', { exact: true })).toBeVisible();
    await expect(mayExist.getByRole('button', { name: "I've checked QuickBooks: xt-mayexist@example.com" })).toBeVisible();

    const waived = invoiceRow(page, 'xt-waived@example.com');
    await expect(waived.getByText(/registration fee was waived after this invoice reached QuickBooks/)).toBeVisible();
    await expect(waived.getByRole('button', { name: 'Resend: xt-waived@example.com' })).toBeVisible();

    const mismatch = invoiceRow(page, 'xt-mismatch@example.com');
    await expect(mismatch.getByText(/QuickBooks shows a different total than ours/)).toBeVisible();
  });

  test('the tab badge counts exactly the rows the Needs attention filter shows', async ({ page }) => {
    await seedInvoiceStates();
    await openClasses(page, 'Invoices');
    await expect(page.getByRole('button', { name: 'Needs attention', exact: true })).toHaveAttribute('aria-pressed', 'true');
    const rows = await page.getByRole('listitem').filter({ hasText: /xt-.*@example\.com/ }).count();
    const badge = await page.getByRole('tab', { name: /^Invoices/ }).textContent();
    const counted = Number((badge || '').match(/\d+/)?.[0] || 0);
    // Every row the owner is asked to look at must be reflected in the badge.
    expect({ badge: counted, rows }).toEqual({ badge: rows, rows });
  });

  test('Retry on a failed invoice calls the server, shows the outcome and clears its busy label', async ({ page }) => {
    await seedInvoice({ id: 'xt-retry', fields: { familyEmail: 'xt-retry@example.com', status: 'failed', lastError: 'Bad item', attempts: 2 } });
    await openClasses(page, 'Invoices');
    const calls = callCount(page, 'retryClassInvoice');
    const row = invoiceRow(page, 'xt-retry@example.com');
    await row.getByRole('button', { name: 'Retry: xt-retry@example.com' }).click();
    await expect.poll(() => calls.length).toBe(1);
    expect(calls[0]).toContain('xt-retry');
    // Either a success or an error notice appears, and nothing stays "Retrying…".
    await expect(page.getByText(/Retrying the invoice in QuickBooks\.|Still failing|reconnected|QuickBooks/).first()).toBeVisible();
    await expect(page.getByText('Retrying…')).toHaveCount(0);
  });

  test('Resend on a sent invoice asks first; Cancel makes no call, confirm makes exactly one', async ({ page }) => {
    allowConsole(/Invoice action failed/);
    await seedInvoice({
      id: 'xt-resend', fields: { familyEmail: 'xt-resend@example.com', status: 'sent', quickbooksInvoiceId: 'QB201', quickbooksDocNumber: '2001' }
    });
    await openClasses(page, 'Invoices');
    await page.getByRole('button', { name: 'All', exact: true }).click();
    const calls = callCount(page, 'resendClassInvoice');
    const row = invoiceRow(page, 'xt-resend@example.com');
    await row.getByRole('button', { name: 'Resend: xt-resend@example.com' }).click();
    const confirm = page.getByRole('dialog', { name: 'Send this invoice?' });
    await expect(confirm.getByText('This emails the invoice to xt-resend@example.com again.')).toBeVisible();
    await confirm.getByRole('button', { name: 'Cancel' }).click();
    await expect(row.getByRole('button', { name: 'Resend: xt-resend@example.com' })).toBeFocused();
    expect(calls.length).toBe(0);

    await row.getByRole('button', { name: 'Resend: xt-resend@example.com' }).click();
    await page.getByRole('dialog', { name: 'Send this invoice?' }).getByRole('button', { name: 'Send invoice' }).click();
    await expect.poll(() => calls.length).toBe(1);
    await expect(page.getByText('Resending…')).toHaveCount(0);
    // With QuickBooks disconnected the call fails; the failure must be visible.
    await expect(page.getByRole('alert').filter({ hasText: /QuickBooks|invoice/ }).first()).toBeVisible();
  });

  test('a held (fee waived / amount mismatch) invoice names the reason in the Send confirmation', async ({ page }) => {
    await seedInvoice({
      id: 'xt-held-a', kind: 'registration', fields: {
        familyEmail: 'xt-held-a@example.com', status: 'created', quickbooksInvoiceId: 'QB301', feeWaived: true
      }
    });
    await seedInvoice({
      id: 'xt-held-b', fields: {
        familyEmail: 'xt-held-b@example.com', status: 'created', quickbooksInvoiceId: 'QB302', amountMismatch: true
      }
    });
    await openClasses(page, 'Invoices');
    await invoiceRow(page, 'xt-held-a@example.com').getByRole('button', { name: 'Send: xt-held-a@example.com' }).click();
    let confirm = page.getByRole('dialog', { name: 'Send this invoice?' });
    await expect(confirm.getByText('The registration fee for this invoice was waived. Send it anyway?')).toBeVisible();
    await confirm.getByRole('button', { name: 'Cancel' }).click();

    await invoiceRow(page, 'xt-held-b@example.com').getByRole('button', { name: 'Send: xt-held-b@example.com' }).click();
    confirm = page.getByRole('dialog', { name: 'Send this invoice?' });
    await expect(confirm.getByText(/QuickBooks shows a different total than ours/)).toBeVisible();
    await confirm.getByRole('button', { name: 'Cancel' }).click();
  });

  test('voided tuition: Leave void records the decision and the row stops asking', async ({ page }) => {
    await seedInvoice({ id: 'xt-leave', fields: { familyEmail: 'xt-leave@example.com', status: 'void', quickbooksInvoiceId: 'QB401' } });
    await openClasses(page, 'Invoices');
    const row = invoiceRow(page, 'xt-leave@example.com');
    await row.getByRole('button', { name: 'Leave void: xt-leave@example.com' }).click();
    await page.getByRole('dialog', { name: 'Leave this invoice void?' }).getByRole('button', { name: 'Leave void' }).click();
    await expect(page.getByText('Marked as handled. It will not be billed again.')).toBeVisible();
    const stored = await db().collection('invoices').doc('xt-leave').get();
    expect(stored.data().acknowledgedAt).toBeTruthy();
    // Gone from Needs attention, still reachable under All with its explanation.
    await expect(page.getByRole('listitem').filter({ hasText: 'xt-leave@example.com' })).toHaveCount(0);
    await page.getByRole('button', { name: 'All', exact: true }).click();
    await expect(invoiceRow(page, 'xt-leave@example.com').getByText(/won't be billed again unless you choose Bill again/)).toBeVisible();
  });

  test('voided tuition: Bill again releases the periods and says so', async ({ page }) => {
    const cls = await makeClass();
    const enrollmentId = `${cls.id}__xq-rebill`;
    await db().collection('enrollments').doc(enrollmentId).set({
      classId: cls.id, studentId: 'xq-rebill', studentName: 'Xq Rebill', status: 'active', familyEmail: 'xt-rebill@example.com', billingEnabled: true
    });
    await db().collection('enrollments').doc(enrollmentId).collection('billedPeriods').doc('weekly:2099-10-13:2099-10-19').set({
      invoiceId: 'xt-rebill', lineId: 'xt-rebill-l1', billedAt: new Date().toISOString()
    });
    await seedInvoice({
      id: 'xt-rebill', fields: {
        familyEmail: 'xt-rebill@example.com', status: 'void',
        lines: [{
          lineId: 'xt-rebill-l1', enrollmentId, classId: cls.id, periodKey: 'weekly:2099-10-13:2099-10-19',
          description: 'Rebill class', qty: 2, unitCents: 4000, amountCents: 8000
        }]
      }
    });
    await openClasses(page, 'Invoices');
    const row = invoiceRow(page, 'xt-rebill@example.com');
    await row.getByRole('button', { name: 'Bill again: xt-rebill@example.com' }).click();
    await page.getByRole('dialog', { name: 'Bill this period again?' }).getByRole('button', { name: 'Bill again' }).click();
    await expect(page.getByText('Released. The next billing run will invoice these periods again.')).toBeVisible();
    const marker = await db().collection('enrollments').doc(enrollmentId).collection('billedPeriods').doc('weekly:2099-10-13:2099-10-19').get();
    expect(marker.exists).toBe(false);
    await page.getByRole('button', { name: 'All', exact: true }).click();
    await expect(invoiceRow(page, 'xt-rebill@example.com').getByText('Released for billing again.')).toBeVisible();
  });

  test('void with "may exist in QuickBooks": the check button records it and removes the warning', async ({ page }) => {
    await seedInvoice({
      id: 'xt-may', kind: 'registration', fields: {
        familyEmail: 'xt-may@example.com', status: 'void', qbMayExist: true, lastError: 'Withdrawn during creation.'
      }
    });
    await openClasses(page, 'Invoices');
    const row = invoiceRow(page, 'xt-may@example.com');
    await expect(row.getByText('Withdrawn during creation.')).toBeVisible();
    await row.getByRole('button', { name: "I've checked QuickBooks: xt-may@example.com" }).click();
    await expect(page.getByText('Marked as checked.')).toBeVisible();
    const stored = await db().collection('invoices').doc('xt-may').get();
    expect(stored.data().acknowledgedAt).toBeTruthy();
  });

  test('history, copy pay link and search work from the row menu', async ({ page, context }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await seedInvoice({
      id: 'xt-menu', fields: {
        familyEmail: 'xt-menu@example.com', status: 'sent', quickbooksInvoiceId: 'QB501', payUrl: 'https://example.com/pay/501'
      }
    });
    await seedInvoice({ id: 'xt-other', fields: { familyEmail: 'xt-other@example.com', status: 'sent', quickbooksInvoiceId: 'QB502' } });
    await openClasses(page, 'Invoices');
    await page.getByRole('button', { name: 'Awaiting payment', exact: true }).click();
    await expect(page.getByRole('listitem').filter({ hasText: /@example\.com/ })).toHaveCount(2);

    await page.getByLabel('Search invoices by family email or student').fill('menu@');
    await expect(page.getByRole('listitem').filter({ hasText: /@example\.com/ })).toHaveCount(1);
    await page.getByLabel('Search invoices by family email or student').fill('no-such-family');
    await expect(page.getByText('No invoices match your filters')).toBeVisible();
    await page.getByRole('button', { name: 'Show all' }).click();
    await expect(page.getByRole('listitem').filter({ hasText: /@example\.com/ })).toHaveCount(2);

    await page.getByRole('button', { name: 'More actions for xt-menu@example.com' }).click();
    await page.getByRole('menuitem', { name: 'Copy pay link' }).click();
    await expect(page.getByText('Pay link copied.')).toBeVisible();
    await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe('https://example.com/pay/501');

    await page.getByRole('button', { name: 'More actions for xt-menu@example.com' }).click();
    await page.getByRole('menuitem', { name: 'History' }).click();
    const history = page.getByRole('dialog', { name: 'History — xt-menu@example.com' });
    await expect(history.getByText('No history yet')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('button', { name: 'More actions for xt-menu@example.com' })).toBeFocused();
  });

  test('Preview next billing run works with invoicing off and shows the off notice; Run billing now is disabled with the reason', async ({ page }) => {
    await openClasses(page, 'Invoices');
    await expect(page.getByText('Invoicing is OFF. Enrolling students and online registration still work')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Run billing now' })).toBeDisabled();
    await expect(page.getByText(/Run billing now is unavailable: QuickBooks isn't connected\./)).toBeVisible();
    const preview = page.getByRole('button', { name: 'Preview next billing run' });
    await preview.click();
    const dialog = page.getByRole('dialog', { name: 'Billing run preview' });
    await expect(dialog.getByText('This is a preview. Nothing has been created or sent.')).toBeVisible();
    await expect(dialog.getByText(/Invoicing is turned off\./)).toBeVisible();
    await expect(dialog.getByText('No invoices would be created.')).toBeVisible();
    await dialog.getByRole('button', { name: 'Close', exact: true }).click();
    await expect(preview).toBeFocused();
  });

  test('Refresh payment status reports the result and re-enables the button', async ({ page }) => {
    allowConsole(/Failed to refresh invoice statuses/);
    await seedInvoice({ id: 'xt-refresh', fields: { familyEmail: 'xt-refresh@example.com', status: 'sent', quickbooksInvoiceId: 'QB601' } });
    await openClasses(page, 'Invoices');
    const refresh = page.getByRole('button', { name: /Refresh payment status|Refreshing…/ });
    await refresh.click();
    await expect(page.getByText(/Payment status refreshed|QuickBooks/).first()).toBeVisible();
    await expect(page.getByRole('button', { name: 'Refresh payment status' })).toBeEnabled();
  });
});

// =============================================================================
// 7. Keyboard-only operation and focus return
// =============================================================================

test.describe('keyboard operation', () => {
  test('a class can be created with the keyboard alone, and focus returns to New class', async ({ page }) => {
    await openClasses(page);
    const newClass = page.getByRole('button', { name: 'New class' });
    await expect(newClass).toBeEnabled();
    await newClass.focus();
    await page.keyboard.press('Enter');
    const dialog = page.getByRole('dialog', { name: 'New class' });
    await expect(dialog).toBeVisible();
    // Focus lands inside the dialog, not behind it.
    expect(await dialog.evaluate((node) => node.contains(document.activeElement))).toBe(true);

    await dialog.locator('#class-form-name').focus();
    await page.keyboard.type('XT Keyboard Class');
    await page.keyboard.press('Tab'); // description
    await page.keyboard.press('Tab'); // subject
    await expect(dialog.locator('#class-form-subject')).toBeFocused();
    await page.keyboard.type('Writing');
    await dialog.getByRole('button', { name: 'Tuesday', exact: true }).focus();
    await page.keyboard.press('Space');
    await expect(dialog.getByRole('button', { name: 'Tuesday', exact: true })).toHaveAttribute('aria-pressed', 'true');
    await dialog.locator('#class-form-startTime').fill('15:30');
    await dialog.locator('#class-form-endTime').fill('16:30');
    await dialog.locator('#class-form-startDate').focus();
    await page.keyboard.type('10132099');
    await dialog.locator('#class-form-endDate').focus();
    await page.keyboard.type('11122099');
    await expect(dialog.locator('#class-form-startDate')).toHaveValue('2099-10-13');
    await dialog.getByRole('radio', { name: /One price for the class/ }).focus();
    await page.keyboard.press('ArrowDown');
    await expect(dialog.getByRole('radio', { name: /Per session/ })).toBeChecked();
    await dialog.locator('#class-form-amount').focus();
    await page.keyboard.type('35');
    await page.keyboard.press('Enter'); // implicit submit
    await expect(page.getByText('XT Keyboard Class created.')).toBeVisible();
    await expect(newClass).toBeFocused();
  });

  test('Tab is trapped inside the class form and Shift+Tab wraps backwards', async ({ page }) => {
    await openClasses(page);
    await page.getByRole('button', { name: 'New class' }).click();
    const dialog = page.getByRole('dialog', { name: 'New class' });
    await expect(dialog).toBeVisible();
    await dialog.getByRole('button', { name: 'Close dialog' }).focus();
    await page.keyboard.press('Shift+Tab');
    expect(await dialog.evaluate((node) => node.contains(document.activeElement))).toBe(true);
    await expect(dialog.getByRole('button', { name: 'Create class' })).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(dialog.getByRole('button', { name: 'Close dialog' })).toBeFocused();
  });

  test('every dialog opened from the keyboard returns focus to its opener on Escape', async ({ page }) => {
    const cls = await makeClass({ capacity: '2' });
    await seedStudent('xq-kb', 'Xq Kb');
    await api('enrollStudent', { classId: cls.id, studentId: 'xq-kb', familyEmail: 'xt-kb@example.com' });
    await seedInvoice({ id: 'xt-kb-inv', fields: { familyEmail: 'xt-kb-inv@example.com', status: 'sent', quickbooksInvoiceId: 'QB701' } });
    await openClasses(page);

    // Roster.
    const roster = rosterButton(page, cls.name);
    await roster.focus();
    await page.keyboard.press('Enter');
    await expect(page.getByRole('dialog', { name: cls.name })).toBeVisible();

    // Add student (over the roster).
    const add = page.getByRole('button', { name: 'Add student' });
    await add.focus();
    await page.keyboard.press('Enter');
    await expect(page.getByRole('dialog', { name: 'Add student' })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog', { name: 'Add student' })).toHaveCount(0);
    await expect(add).toBeFocused();

    // Row menu -> History drawer.
    const rowMore = page.getByRole('button', { name: 'More actions for Xq Kb' });
    await rowMore.focus();
    await page.keyboard.press('Enter');
    await expect(page.getByRole('menuitem', { name: 'History' })).toBeVisible();
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('ArrowDown');
    await expect(page.getByRole('menuitem', { name: 'History' })).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(page.getByRole('dialog', { name: 'History — Xq Kb' })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(rowMore).toBeFocused();

    // Row menu -> Drop confirm, Escape keeps the student.
    await page.keyboard.press('Enter');
    await page.getByRole('menuitem', { name: 'Drop…' }).focus();
    await page.keyboard.press('Enter');
    await expect(page.getByRole('dialog', { name: 'Drop Xq Kb?' })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog', { name: 'Drop Xq Kb?' })).toHaveCount(0);
    await expect(rowMore).toBeFocused();

    // Close the roster: focus goes back to the class's Roster button.
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog', { name: cls.name })).toHaveCount(0);
    await expect(roster).toBeFocused();

    // Cancel a session, via the class menu.
    const more = moreButton(page, cls.name);
    await more.focus();
    await page.keyboard.press('Enter');
    await page.getByRole('menuitem', { name: 'Cancel a session' }).focus();
    await page.keyboard.press('Enter');
    await expect(page.getByRole('dialog', { name: 'Cancel a session' })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(more).toBeFocused();

    // Edit, then Escape on a clean form.
    await page.keyboard.press('Enter');
    await page.getByRole('menuitem', { name: 'Edit' }).focus();
    await page.keyboard.press('Enter');
    await expect(page.getByRole('dialog', { name: 'Edit class' })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog', { name: 'Edit class' })).toHaveCount(0);
    await expect(more).toBeFocused();

    // Invoices: Resend confirm.
    await page.getByRole('tab', { name: /^Invoices/ }).click();
    await page.getByRole('button', { name: 'All', exact: true }).click();
    const resend = page.getByRole('button', { name: 'Resend: xt-kb-inv@example.com' });
    await resend.focus();
    await page.keyboard.press('Enter');
    await expect(page.getByRole('dialog', { name: 'Send this invoice?' })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(resend).toBeFocused();
  });

  test('the registration inbox is keyboard operable and focus returns to a stable place after a resolve', async ({ page }) => {
    const cls = await makeClass();
    await seedRequest({ email: 'xt-kbreq@example.com', contactName: 'Pat Kb', studentName: 'Xq Kb Req', classIds: [cls.id], reason: 'unknown_email' });
    await openClasses(page, 'Registrations');
    const dismiss = page.getByRole('button', { name: 'Dismiss: Xq Kb Req' });
    await dismiss.focus();
    await page.keyboard.press('Enter');
    await expect(page.getByRole('dialog', { name: 'Dismiss this registration request?' })).toBeVisible();
    // Enter on the focused confirm button confirms.
    await page.getByRole('dialog', { name: 'Dismiss this registration request?' }).getByRole('button', { name: 'Dismiss' }).focus();
    await page.keyboard.press('Enter');
    await expect(page.getByText('Dismissed the request for Xq Kb Req.')).toBeVisible();
    // The resolved row (and the focus it held) is gone: focus settles on the tab.
    await expect(page.getByRole('tab', { name: /^Registrations/ })).toBeFocused();
  });

  test('arrow keys, Home and End move between the three section tabs', async ({ page }) => {
    await openClasses(page);
    await page.getByRole('tab', { name: /^Classes/ }).focus();
    await page.keyboard.press('End');
    await expect(page.getByRole('tab', { name: /^Invoices/ })).toHaveAttribute('aria-selected', 'true');
    await page.keyboard.press('ArrowRight');
    await expect(page.getByRole('tab', { name: /^Classes/ })).toHaveAttribute('aria-selected', 'true');
    await page.keyboard.press('Home');
    await expect(page.getByRole('tab', { name: /^Classes/ })).toBeFocused();
  });
});

// =============================================================================
// 8. Phone layout
// =============================================================================

test.describe('375px layout', () => {
  test('every classes/invoices/registrations/settings screen and dialog fits a phone with 44px targets', async ({ browser }) => {
    test.setTimeout(240_000);
    const cls = await makeClass({ name: 'XT Phone Class With A Reasonably Long Title', capacity: '2' });
    await seedStudent('xq-phone-a', 'Xq Phone Student With A Long Name');
    await seedStudent('xq-phone-b', 'Xq Phone Second');
    await seedStudent('xq-phone-c', 'Xq Phone Third');
    await api('enrollStudent', { classId: cls.id, studentId: 'xq-phone-a', familyEmail: 'a.very.long.family.address.for.phone@example-long-domain.org' });
    await api('enrollStudent', { classId: cls.id, studentId: 'xq-phone-b', familyEmail: 'xt-phone-b@example.com' });
    await api('enrollStudent', { classId: cls.id, studentId: 'xq-phone-c', familyEmail: 'xt-phone-c@example.com' });
    await seedFamily('xt-phone-req@example.com', 'Pat Phone Requester With A Long Name', ['xq-phone-a']);
    await seedRequest({
      email: 'xt-phone-req@example.com', contactName: 'Pat Phone Requester With A Long Name', contactPhone: '555-555-5555',
      studentName: 'Xq Phone Student With A Long Name', classIds: [cls.id]
    });
    await seedInvoiceStates();

    const page = await newVisitor(browser, { viewport: { width: 375, height: 800 }, hasTouch: true });
    await page.goto('/');
    await enterPin(page, OWNER_PIN);
    await page.getByRole('button', { name: 'Admin', exact: true }).last().click();
    await page.getByRole('button', { name: /^Classes/ }).click();
    await expect(page.getByRole('heading', { name: 'Class Management' })).toBeVisible();

    const problems = [];
    const check = async (label, scope = 'main') => {
      const overflow = await overflowOf(page);
      if (overflow.main > 0) problems.push(`${label}: main scrolls sideways by ${overflow.main}px`);
      overflow.dialogs.forEach((value) => { if (value > 0) problems.push(`${label}: dialog scrolls sideways by ${value}px`); });
      const small = await smallTargets(page, scope);
      if (small.length) problems.push(`${label}: small targets ${small.join('; ')}`);
    };

    await expect(rosterButton(page, cls.name)).toBeVisible();
    await check('classes list');

    await rosterButton(page, cls.name).click();
    const roster = page.getByRole('dialog', { name: cls.name });
    await expect(roster.getByText('Enrolled (2)')).toBeVisible();
    await check('roster', '[role="dialog"]');
    await page.getByRole('button', { name: 'More actions for Xq Phone Student With A Long Name' }).click();
    await check('roster row menu', '[role="dialog"]');
    await page.keyboard.press('Escape');
    await roster.getByRole('button', { name: 'Add student' }).click();
    await check('add student', '[role="dialog"]:last-of-type');
    await page.keyboard.press('Escape');
    await page.keyboard.press('Escape');

    await moreButton(page, cls.name).click();
    await page.getByRole('menuitem', { name: 'Edit' }).click();
    await check('edit class', '[role="dialog"]');
    await page.getByRole('dialog', { name: 'Edit class' }).getByRole('button', { name: 'Cancel' }).click();

    await page.getByRole('tab', { name: /^Registrations/ }).click();
    await expect(page.getByText('Xq Phone Student With A Long Name').first()).toBeVisible();
    await check('registrations');
    await page.getByRole('button', { name: /Use Xq Phone Student With A Long Name/ }).click();
    await expect(page.getByRole('dialog', { name: 'Approve registration' }).getByText('What will happen')).toBeVisible();
    await check('approve dialog', '[role="dialog"]');
    await page.getByRole('dialog', { name: 'Approve registration' }).getByRole('button', { name: 'Cancel' }).click();

    await page.getByRole('tab', { name: /^Invoices/ }).click();
    await page.getByRole('button', { name: 'All', exact: true }).click();
    await expect(page.getByText('xt-failed@example.com')).toBeVisible();
    await check('invoices');
    await page.getByRole('button', { name: 'Preview next billing run' }).click();
    await expect(page.getByRole('dialog', { name: 'Billing run preview' })).toBeVisible();
    await check('billing preview', '[role="dialog"]');
    await page.getByRole('dialog', { name: 'Billing run preview' }).getByRole('button', { name: 'Close', exact: true }).click();

    await page.getByRole('button', { name: /^Settings/ }).click();
    await expect(page.getByRole('heading', { name: 'Classes & invoicing' })).toBeVisible();
    await check('settings', '#classes-invoicing-settings');
    await shot(page, 'phone-settings');

    expect(problems).toEqual([]);
  });
});

// =============================================================================
// 9. Back / refresh mid-flow
// =============================================================================

test.describe('refresh and back', () => {
  test('refreshing with the class form open returns cleanly with no stale dialog or error', async ({ page }) => {
    const cls = await makeClass();
    await openClasses(page);
    await moreButton(page, cls.name).click();
    await page.getByRole('menuitem', { name: 'Edit' }).click();
    await page.getByRole('dialog', { name: 'Edit class' }).locator('#class-form-name').fill('XT Typed Then Refreshed');

    // The browser asks first. Staying keeps what was typed.
    const asked = page.waitForEvent('dialog');
    await page.evaluate(() => { setTimeout(() => window.location.reload(), 0); });
    const question = await asked;
    expect(question.type()).toBe('beforeunload');
    await question.dismiss();
    await expect(page.getByRole('dialog', { name: 'Edit class' }).locator('#class-form-name')).toHaveValue('XT Typed Then Refreshed');

    page.on('dialog', (d) => d.accept().catch(() => {}));
    await page.reload();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    // The session survives a refresh: the owner lands back in a usable app.
    await expect(page.getByRole('button', { name: /Admin Panel|Admin/ }).first()).toBeVisible({ timeout: 20_000 });
    const stored = await db().collection('classes').doc(cls.id).get();
    expect(stored.data().name).toBe(cls.name);
  });

  test('browser back from the admin panel with a roster open leaves no half-open dialog on return', async ({ page }) => {
    const cls = await makeClass();
    await openClasses(page);
    await rosterButton(page, cls.name).click();
    await expect(page.getByRole('dialog', { name: cls.name })).toBeVisible();
    await page.goBack().catch(() => {});
    await page.goForward().catch(() => {});
    await page.waitForLoadState('domcontentloaded');
    const dialogs = await page.getByRole('dialog').count();
    // Either the app still shows its roster or nothing: never two stacked copies.
    expect(dialogs).toBeLessThanOrEqual(1);
  });

  test('a half-filled public registration warns before the page is closed and is silent when empty', async ({ browser }) => {
    await makeClass({ name: 'XT Public Guard' });
    const visitor = await newVisitor(browser);
    await visitor.goto('/register');
    await expect(visitor.getByRole('heading', { name: 'Register for a class' })).toBeVisible({ timeout: 20_000 });

    const warned = [];
    visitor.on('dialog', async (dialog) => {
      warned.push(dialog.type());
      await dialog.dismiss();
    });
    await visitor.getByLabel('Your full name *').fill('Pat Guard');
    await visitor.evaluate(() => {
      window.__beforeUnloadPrevented = false;
      const event = new Event('beforeunload', { cancelable: true });
      window.dispatchEvent(event);
      window.__beforeUnloadPrevented = event.defaultPrevented;
    });
    expect(await visitor.evaluate(() => window.__beforeUnloadPrevented)).toBe(true);

    await visitor.getByLabel('Your full name *').fill('');
    const quiet = await visitor.evaluate(() => {
      const event = new Event('beforeunload', { cancelable: true });
      window.dispatchEvent(event);
      return event.defaultPrevented;
    });
    expect(quiet).toBe(false);
  });
});

// =============================================================================
// 10. Slow and failed network
// =============================================================================

test.describe('slow and failed network', () => {
  test('class settings failing to load shows a retry that recovers, with New class disabled meanwhile', async ({ page }) => {
    allowConsole(/Failed to load class billing config/);
    await failCallable(page, 'getClassBillingConfig');
    await login(page);
    await page.getByRole('button', { name: /^Classes/ }).click();
    await expect(page.getByText(/Class settings \(fee levels and billing options\) haven’t loaded yet/)).toBeVisible();
    await expect(page.getByRole('button', { name: 'New class' })).toHaveCount(0);
    await page.unroute(callableRoute('getClassBillingConfig'));
    await page.getByRole('button', { name: 'Retry' }).first().click();
    await expect(page.getByRole('button', { name: 'New class' })).toBeVisible();
  });

  test('the class list failing to load shows an error with Retry and no endless skeleton', async ({ page }) => {
    allowConsole(/Failed to load classes/);
    await makeClass({ name: 'XT Retry List' });
    // Fails until Retry is pressed. The tab can load the list twice as it
    // opens, and a second load that worked would clear the error by itself.
    await failCallable(page, 'listClasses');
    await openClasses(page);
    await expect(page.getByRole('alert').filter({ hasText: /took too long|Something went wrong|try again/i }).first()).toBeVisible();
    await expect(page.getByRole('status', { name: 'Loading classes' })).toHaveCount(0);
    await page.unroute(callableRoute('listClasses'));
    await page.getByRole('button', { name: 'Retry' }).first().click();
    await expect(rosterButton(page, 'XT Retry List')).toBeVisible();
  });

  test('a failed class save keeps the form and its values, shows the error, and a retry saves exactly once', async ({ page }) => {
    await openClasses(page);
    await failCallable(page, 'createClass', { times: 1 });
    const dialog = await openNewClassForm(page);
    await fillClassForm(dialog, { ...BASE_FORM, name: 'XT Flaky Save' });
    await submitForm(dialog);
    await expect(dialog.getByRole('alert').first()).toBeVisible();
    await expect(dialog.getByRole('button', { name: 'Create class' })).toBeEnabled();
    await expect(dialog.locator('#class-form-name')).toHaveValue('XT Flaky Save');
    await submitForm(dialog);
    await expect(page.getByText('XT Flaky Save created.')).toBeVisible();
    const created = await db().collection('classes').where('name', '==', 'XT Flaky Save').get();
    expect(created.size).toBe(1);
  });

  test('a slow save shows "Saving…", disables Cancel, and never lets the dialog close early', async ({ page }) => {
    await openClasses(page);
    await delayCallable(page, 'createClass', 2500);
    const dialog = await openNewClassForm(page);
    await fillClassForm(dialog, { ...BASE_FORM, name: 'XT Slow Save' });
    await submitForm(dialog);
    await expect(dialog.getByRole('button', { name: 'Saving…' })).toBeDisabled();
    await expect(dialog.getByRole('button', { name: 'Cancel' })).toBeDisabled();
    await page.keyboard.press('Escape');
    await expect(dialog).toBeVisible();
    await expect(page.getByText('XT Slow Save created.')).toBeVisible({ timeout: 15_000 });
  });

  test('the roster failing to load offers Retry; a slow enroll cannot be submitted twice', async ({ page }) => {
    const cls = await makeClass({ capacity: '3' });
    await seedStudent('xq-slow', 'Xq Slow');
    await openClasses(page);
    await failCallable(page, 'listEnrollments');
    await rosterButton(page, cls.name).click();
    const roster = page.getByRole('dialog', { name: cls.name });
    await expect(roster.getByRole('alert')).toBeVisible();
    await page.unroute(callableRoute('listEnrollments'));
    await roster.getByRole('button', { name: 'Retry' }).click();
    await expect(roster.getByText('No students yet')).toBeVisible();

    const enroll = await enrollViaUi(page, roster, 'Xq Slow', 'xt-slow@example.com');
    await expect(enroll.getByText('Xq Slow would take seat 1 of 3.')).toBeVisible();
    const calls = callCount(page, 'enrollStudent');
    await delayCallable(page, 'enrollStudent', 1500);
    const submit = enroll.getByRole('button', { name: 'Enroll', exact: true });
    await submit.dblclick();
    await expect(roster.getByText('Xq Slow')).toBeVisible({ timeout: 15_000 });
    // One dry run (before) + exactly one real enroll.
    expect(calls.filter((body) => !body.includes('"dryRun":true')).length).toBe(1);
    expect((await db().collection('enrollments').get()).size).toBe(1);
  });

  test('a failed drop leaves the student enrolled, shows the error in the roster, and is not stuck busy', async ({ page }) => {
    const cls = await makeClass();
    await seedStudent('xq-nodrop', 'Xq Nodrop');
    await api('enrollStudent', { classId: cls.id, studentId: 'xq-nodrop', familyEmail: 'xt-nodrop@example.com' });
    await openClasses(page);
    const roster = await openRoster(page, cls.name);
    await failCallable(page, 'dropEnrollment', { times: 1 });
    await rowMenu(page, 'Xq Nodrop', 'Drop…');
    await page.getByRole('dialog', { name: 'Drop Xq Nodrop?' }).getByRole('button', { name: 'Drop Xq Nodrop' }).click();
    await expect(roster.getByRole('alert')).toBeVisible();
    await expect(roster.getByText('Enrolled (1)')).toBeVisible();
    await expect(roster.getByText('Dropping…')).toHaveCount(0);
    await rowMenu(page, 'Xq Nodrop', 'Drop…');
    await page.getByRole('dialog', { name: 'Drop Xq Nodrop?' }).getByRole('button', { name: 'Drop Xq Nodrop' }).click();
    await expect(roster.getByText('Dropped (1)')).toBeVisible();
  });

  test('invoice list failing to load shows an error with Retry; a failed preview re-enables its button', async ({ page }) => {
    allowConsole(/Failed to load class invoices/, /Billing preview failed/);
    await seedInvoice({ id: 'xt-net', fields: { familyEmail: 'xt-net@example.com', status: 'failed', lastError: 'x' } });
    await failCallable(page, 'listClassInvoices');
    await failCallable(page, 'runClassBillingNow', { times: 1 });
    await openClasses(page, 'Invoices');
    await expect(page.getByText(/Couldn't load invoices\./)).toBeVisible();
    await page.unroute(callableRoute('listClassInvoices'));
    await page.getByRole('button', { name: 'Retry' }).first().click();
    await expect(page.getByText('xt-net@example.com')).toBeVisible();

    const preview = page.getByRole('button', { name: 'Preview next billing run' });
    await preview.click();
    await expect(page.getByRole('alert').first()).toBeVisible();
    await expect(page.getByRole('button', { name: 'Checking…' })).toHaveCount(0);
    await expect(preview).toBeEnabled();
    await preview.click();
    await expect(page.getByRole('dialog', { name: 'Billing run preview' })).toBeVisible();
  });

  test('settings save failing keeps the typed values and the Save button usable', async ({ page }) => {
    allowConsole(/Failed to save class billing settings|Error updating settings/);
    await api('updateSettings', {
      registrationFeeTiers: [{ id: 'standard', label: 'Standard', amount: '75' }],
      defaultRegistrationFeeTier: 'standard'
    });
    await openSettings(page);
    const card = page.locator('#classes-invoicing-settings');
    await card.getByLabel('Fee level 1 amount in dollars').fill('95');
    await failCallable(page, 'updateSettings', { times: 1 });
    await card.getByRole('button', { name: 'Save class settings' }).click();
    await expect(card.getByRole('alert')).toBeVisible();
    await expect(card.getByLabel('Fee level 1 amount in dollars')).toHaveValue('95');
    await expect(card.getByRole('button', { name: 'Save class settings' })).toBeEnabled();
    await card.getByRole('button', { name: 'Save class settings' }).click();
    await expect(page.getByText('Classes & invoicing settings saved.')).toBeVisible();
  });

  test('public form: a failed submit keeps every typed value and the office contact, and a retry sends one request', async ({ browser }) => {
    allowConsole(/Failed to submit registration/);
    await makeClass({ name: 'XT Public Retry' });
    const visitor = await newVisitor(browser);
    await visitor.goto('/register');
    await expect(visitor.getByRole('heading', { name: 'Register for a class' })).toBeVisible({ timeout: 20_000 });
    await visitor.getByRole('checkbox', { name: /XT Public Retry/ }).check();
    await visitor.getByLabel('Your full name *').fill('Pat Retry');
    await visitor.getByLabel('Email *').fill(`xt-pubretry-${uniq()}@example.com`);
    await visitor.getByLabel("Student's full name *").fill('Xq Pub Retry');

    await failCallable(visitor, 'submitRegistration', { times: 1 });
    const calls = callCount(visitor, 'submitRegistration');
    await visitor.getByRole('button', { name: 'Submit registration' }).click();
    await expect(visitor.getByRole('alert')).toBeVisible();
    await expect(visitor.getByLabel("Student's full name *")).toHaveValue('Xq Pub Retry');
    await expect(visitor.getByRole('button', { name: 'Submit registration' })).toBeEnabled();

    await visitor.getByRole('button', { name: 'Submit registration' }).dblclick();
    await expect(visitor.getByRole('heading', { name: 'Registration received' })).toBeVisible();
    // 1 failed attempt + exactly 1 successful one (the double-click is guarded).
    expect(calls.length).toBe(2);
    const requests = await db().collection('registrationRequests').where('studentName', '==', 'Xq Pub Retry').get();
    expect(requests.size).toBe(1);
  });

  test('public class list failing shows a retry that recovers', async ({ browser }) => {
    allowConsole(/Failed to load open classes/);
    await makeClass({ name: 'XT Public List Retry' });
    const visitor = await newVisitor(browser);
    await failCallable(visitor, 'listOpenClasses', { times: 1 });
    await visitor.goto('/register');
    await expect(visitor.getByText(/couldn’t load the class list/)).toBeVisible({ timeout: 20_000 });
    await visitor.getByRole('button', { name: 'Retry' }).click();
    await expect(visitor.getByRole('checkbox', { name: /XT Public List Retry/ })).toBeVisible();
  });
});

// =============================================================================
// 11. Invoicing switched ON (QuickBooks marked connected, no real QuickBooks)
// =============================================================================

const enableInvoicing = async () => {
  await setSettings({
    hasQuickbooksConnection: true,
    classBillingEnabled: true,
    registrationFeeTiers: [
      { id: 'standard', label: 'Standard', amountCents: 7500 },
      { id: 'extended', label: 'Extended', amountCents: 15000 }
    ],
    defaultRegistrationFeeTier: 'standard'
  });
};

const enrollingStudent = async (cls, id, name, email, contactName = 'Pat Billing') => {
  await seedStudent(id, name);
  return api('enrollStudent', { classId: cls.id, studentId: id, familyEmail: email, contactName });
};

test.describe('with invoicing on', () => {
  test('Add student states the fee and invoice, and asks for a parent name when the family has none', async ({ page }) => {
    allowConsole(REACT_STYLE_WARNING);
    await enableInvoicing();
    const cls = await makeClass({ capacity: '4' });
    await seedStudent('xq-bill-new', 'Xq Bill New');
    await openClasses(page);
    const roster = await openRoster(page, cls.name);
    const enroll = await enrollViaUi(page, roster, 'Xq Bill New', 'xt-billnew@example.com');
    await expect(enroll.getByText(/A \$75\.00 registration fee for .* will be invoiced to xt-billnew@example\.com\./)).toBeVisible();
    await expect(enroll.getByText(/Tuition: invoiced weekly, in advance\./)).toBeVisible();
    await expect(enroll.getByLabel('Parent or guardian name')).toBeVisible();
    const submit = enroll.getByRole('button', { name: 'Enroll & invoice' });
    await submit.click();
    await expect(enroll.getByText('Enter the parent or guardian’s name so the invoice can be addressed.')).toBeVisible();
    await expect(enroll.getByLabel('Parent or guardian name')).toBeFocused();
    await expect(enroll.getByLabel('Parent or guardian name')).toHaveAttribute('aria-invalid', 'true');
    await enroll.getByLabel('Parent or guardian name').fill('Pat New');
    await submit.click();
    await expect(roster.getByText('Awaiting registration fee (1)')).toBeVisible();
    await expect(roster.getByText('Awaiting registration fee', { exact: true }).first()).toBeVisible();
    await shot(page, 'roster-awaiting-fee');
  });

  test('awaiting-fee row: Waive requires a reason, then the student becomes Enrolled', async ({ page }) => {
    await enableInvoicing();
    const cls = await makeClass({ capacity: '4' });
    await enrollingStudent(cls, 'xq-waive', 'Xq Waive', 'xt-waive@example.com');
    await openClasses(page);
    const roster = await openRoster(page, cls.name);
    await expect(roster.getByText('Awaiting registration fee (1)')).toBeVisible();

    await rowMenu(page, 'Xq Waive', 'Waive registration fee…');
    const prompt = page.getByRole('dialog', { name: 'Waive registration fee' });
    await expect(prompt.getByText(/waived for Xq Waive for the whole school year/)).toBeVisible();
    await prompt.getByRole('button', { name: 'Waive registration fee' }).click();
    await expect(prompt.getByText('Enter a reason so there is a record of why.')).toBeVisible();
    await expect(prompt.getByLabel('Reason')).toHaveAttribute('aria-invalid', 'true');
    await prompt.getByLabel('Reason').fill('   ');
    await prompt.getByRole('button', { name: 'Waive registration fee' }).click();
    await expect(prompt.getByText('Enter a reason so there is a record of why.')).toBeVisible();
    await prompt.getByLabel('Reason').fill('Scholarship family');
    await prompt.getByRole('button', { name: 'Waive registration fee' }).click();
    await expect(roster.getByText('Registration fee waived for Xq Waive.')).toBeVisible();
    await expect(roster.getByText('Enrolled (1)')).toBeVisible();
    await expect(roster.getByText('Awaiting registration fee')).toHaveCount(0);

    await rowMenu(page, 'Xq Waive', 'History');
    const history = page.getByRole('dialog', { name: 'History — Xq Waive' });
    await expect(history.getByText('Registration fee waived')).toBeVisible();
    await expect(history.getByText('Reason: Scholarship family')).toBeVisible();
  });

  test('awaiting-fee row: Activate without payment needs a reason and enrolls only this class', async ({ page }) => {
    await enableInvoicing();
    const cls = await makeClass({ capacity: '4' });
    await enrollingStudent(cls, 'xq-activate', 'Xq Activate', 'xt-activate@example.com');
    await openClasses(page);
    const roster = await openRoster(page, cls.name);
    await rowMenu(page, 'Xq Activate', 'Activate without payment…');
    const prompt = page.getByRole('dialog', { name: 'Activate without payment' });
    await prompt.getByRole('button', { name: 'Activate' }).click();
    await expect(prompt.getByText('Enter a reason so there is a record of why.')).toBeVisible();
    await prompt.getByLabel('Reason').fill('Paid by cash at the desk');
    await prompt.getByRole('button', { name: 'Activate' }).click();
    await expect(roster.getByText('Xq Activate was activated without payment.')).toBeVisible();
    await expect(roster.getByText('Enrolled (1)')).toBeVisible();
  });

  test('awaiting-fee row: Send invoice for a created invoice, and Re-issue for a voided fee', async ({ page }) => {
    await enableInvoicing();
    const cls = await makeClass({ capacity: '4' });
    await enrollingStudent(cls, 'xq-send', 'Xq Send', 'xt-send@example.com');
    await enrollingStudent(cls, 'xq-void', 'Xq Void', 'xt-void-fee@example.com');
    const enrollments = await db().collection('enrollments').get();
    const byStudent = Object.fromEntries(enrollments.docs.map((d) => [d.data().studentId, d.data()]));
    const sendFee = (await db().collection('registrationFees').doc(byStudent['xq-send'].registrationFeeKey).get()).data();
    await db().collection('invoices').doc(sendFee.invoiceId).update({
      status: 'created', quickbooksInvoiceId: 'QB900', quickbooksDocNumber: '9000'
    });
    await db().collection('registrationFees').doc(byStudent['xq-void'].registrationFeeKey).update({ status: 'void' });

    await openClasses(page);
    const roster = await openRoster(page, cls.name);
    await expect(roster.getByRole('button', { name: 'Send invoice to Xq Send' })).toBeVisible();
    await expect(roster.getByRole('button', { name: 'Re-issue fee invoice for Xq Void' })).toBeVisible();
    await expect(roster.getByText(/voided/i).first()).toBeVisible();

    await roster.getByRole('button', { name: 'Re-issue fee invoice for Xq Void' }).click();
    const confirm = page.getByRole('dialog', { name: 'Re-issue the fee invoice?' });
    await expect(confirm.getByText(/Send a new registration fee invoice to xt-void-fee@example\.com\?/)).toBeVisible();
    await confirm.getByRole('button', { name: 'Re-issue fee invoice' }).click();
    await expect(roster.getByText('A new registration fee invoice was queued for xt-void-fee@example.com.')).toBeVisible();
    await expect(roster.getByRole('button', { name: 'Re-issue fee invoice for Xq Void' })).toHaveCount(0);
  });

  test('preview and run billing: a due invoice is listed and the run asks with its count and total first', async ({ page }) => {
    allowConsole(/Billing run failed/);
    await enableInvoicing();
    const today = new Date();
    const iso = (offsetDays) => new Date(today.getTime() + offsetDays * 86_400_000).toISOString().slice(0, 10);
    const cls = await makeClass({
      weekdays: [1, 2, 3, 4, 5, 6, 7], startDate: iso(-3), endDate: iso(20), capacity: '5',
      model: 'per_session', frequency: 'weekly', timing: 'advance', amount: '25'
    });
    await enrollingStudent(cls, 'xq-due', 'Xq Due', 'xt-due@example.com', 'Pat Due');
    await enrollingStudent(cls, 'xq-unpaid', 'Xq Unpaid', 'xt-unpaid@example.com', 'Pat Unpaid');
    const due = (await db().collection('enrollments').doc(`${cls.id}__xq-due`).get()).data();
    await db().collection('registrationFees').doc(due.registrationFeeKey).update({ status: 'paid', paidAt: new Date().toISOString() });
    await db().collection('enrollments').doc(`${cls.id}__xq-due`).update({ status: 'active' });

    await openClasses(page, 'Invoices');
    await page.getByRole('button', { name: 'Preview next billing run' }).click();
    const preview = page.getByRole('dialog', { name: 'Billing run preview' });
    await expect(preview.getByText('xt-due@example.com')).toBeVisible();
    await expect(preview.getByText(/— Xq Due \(/)).toBeVisible();
    // Billed weekly in advance at $25.00 a class, meeting every day: this
    // week's invoice covers the enrollment date through Sunday, so the total
    // depends on the weekday the test runs on (Monday $175.00, Sunday $25.00).
    const startDay = new Date(`${due.startDate}T12:00:00Z`).getUTCDay();
    const classesThisWeek = startDay === 0 ? 1 : 8 - startDay;
    const weekTotal = `$${classesThisWeek * 25}.00`;
    await expect(preview.getByText(weekTotal, { exact: true })).toBeVisible();
    await expect(preview.getByText(`${classesThisWeek} ${classesThisWeek === 1 ? 'session' : 'sessions'})`)).toBeVisible();
    await expect(preview.getByRole('button', { name: 'Create these invoices' })).toHaveCount(0);
    await preview.getByRole('button', { name: 'Close', exact: true }).click();

    const calls = callCount(page, 'runClassBillingNow');
    await page.getByRole('button', { name: 'Run billing now' }).click();
    const run = page.getByRole('dialog', { name: 'Billing run preview' });
    await expect(run.getByText('xt-due@example.com')).toBeVisible();
    await run.getByRole('button', { name: 'Create these invoices' }).click();
    const confirm = page.getByRole('dialog', { name: 'Create 1 invoice?' });
    await expect(confirm.getByText(`This will create 1 invoice totalling ${weekTotal} in QuickBooks`)).toBeVisible();
    await confirm.getByRole('button', { name: 'Cancel' }).click();
    expect(calls.filter((body) => !body.includes('"dryRun":true')).length).toBe(0);

    await run.getByRole('button', { name: 'Create these invoices' }).click();
    await page.getByRole('dialog', { name: 'Create 1 invoice?' }).getByRole('button', { name: 'Create invoice' }).click();
    // The run reaches the server exactly once and reports a result, even though
    // QuickBooks itself cannot be reached from the emulator.
    await expect.poll(() => calls.filter((body) => !body.includes('"dryRun":true')).length).toBe(1);
    await expect(page.getByText(/Created \d+ invoices?\./).or(page.getByRole('alert').first())).toBeVisible();
    await expect(page.getByRole('button', { name: 'Creating invoices…' })).toHaveCount(0);
  });

  test('a failed billing run keeps the preview open with the error and does not allow an immediate re-run', async ({ page }) => {
    allowConsole(/Billing run failed/);
    await enableInvoicing();
    const today = new Date();
    const iso = (offsetDays) => new Date(today.getTime() + offsetDays * 86_400_000).toISOString().slice(0, 10);
    const cls = await makeClass({
      weekdays: [1, 2, 3, 4, 5, 6, 7], startDate: iso(-3), endDate: iso(20), capacity: '5', amount: '25'
    });
    await enrollingStudent(cls, 'xq-due2', 'Xq Due Two', 'xt-due2@example.com', 'Pat Due');
    const due = (await db().collection('enrollments').doc(`${cls.id}__xq-due2`).get()).data();
    await db().collection('registrationFees').doc(due.registrationFeeKey).update({ status: 'paid', paidAt: new Date().toISOString() });
    await db().collection('enrollments').doc(`${cls.id}__xq-due2`).update({ status: 'active' });

    await openClasses(page, 'Invoices');
    await page.getByRole('button', { name: 'Run billing now' }).click();
    const run = page.getByRole('dialog', { name: 'Billing run preview' });
    await expect(run.getByText('xt-due2@example.com')).toBeVisible();
    await page.route(callableRoute('runClassBillingNow'), async (route) => {
      const body = route.request().postData() || '';
      if (route.request().method() === 'POST' && !body.includes('"dryRun":true')) return route.abort('failed');
      return route.continue();
    });
    await run.getByRole('button', { name: 'Create these invoices' }).click();
    await page.getByRole('dialog', { name: /^Create \d+ invoices?\?$/ }).getByRole('button', { name: /^Create invoices?$/ }).click();
    await expect(run.getByText(/The billing run didn.t complete\./)).toBeVisible();
    await expect(run.getByRole('button', { name: 'Create these invoices' })).toBeDisabled();
    await expect(run.getByRole('button', { name: 'Creating invoices…' })).toHaveCount(0);
  });

  test('turning student billing on while invoicing is off explains what to do', async ({ page }) => {
    const cls = await makeClass({ capacity: '4' });
    await enrollingStudent(cls, 'xq-offbill', 'Xq Offbill', 'xt-offbill@example.com');
    await openClasses(page);
    const roster = await openRoster(page, cls.name);
    await expect(roster.getByText('Invoicing is turned off, so nothing is being billed.')).toBeVisible();
    await rowMenu(page, 'Xq Offbill', 'Turn billing on');
    await page.getByRole('dialog', { name: 'Turn billing on for Xq Offbill?' }).getByRole('button', { name: 'Turn billing on' }).click();
    await expect(roster.getByText('Turn invoicing on in Settings first, then switch billing on for this student.')).toBeVisible();
    await expect(roster.getByText('Saving…')).toHaveCount(0);
  });
});

// =============================================================================
// 12. Class menu, filters, history, settings guard, public limits
// =============================================================================

test.describe('class list management', () => {
  test('open / close / reopen / archive from the row menu, with the list following the status', async ({ page }) => {
    const cls = await makeClass({ status: 'draft' });
    await openClasses(page);
    await expect(rosterButton(page, cls.name)).toBeVisible();

    await moreButton(page, cls.name).click();
    await page.getByRole('menuitem', { name: 'Open registration' }).click();
    await expect(page.getByText(`Registration opened for ${cls.name}.`)).toBeVisible();

    await moreButton(page, cls.name).click();
    await page.getByRole('menuitem', { name: 'Close registration' }).click();
    await expect(page.getByText(`Registration closed for ${cls.name}. Enrolled students are still invoiced.`)).toBeVisible();
    // Closed classes leave the Active list but are one click away.
    await expect(rosterButton(page, cls.name)).toHaveCount(0);
    await page.getByRole('button', { name: 'Closed', exact: true }).click();
    await expect(rosterButton(page, cls.name)).toBeVisible();
    await moreButton(page, cls.name).click();
    await page.getByRole('menuitem', { name: 'Reopen registration' }).click();
    await expect(page.getByText(`Registration reopened for ${cls.name}.`)).toBeVisible();

    await page.getByRole('button', { name: 'Active', exact: true }).click();
    await moreButton(page, cls.name).click();
    await page.getByRole('menuitem', { name: 'Archive' }).click();
    const confirm = page.getByRole('dialog', { name: 'Archive class?' });
    await expect(confirm.getByText(/Students already enrolled are still invoiced/)).toBeVisible();
    await confirm.getByRole('button', { name: 'Cancel' }).click();
    await expect(rosterButton(page, cls.name)).toBeVisible();
    await moreButton(page, cls.name).click();
    await page.getByRole('menuitem', { name: 'Archive' }).click();
    await page.getByRole('dialog', { name: 'Archive class?' }).getByRole('button', { name: 'Archive', exact: true }).click();
    await expect(page.getByText(`${cls.name} archived.`)).toBeVisible();
    await page.getByRole('button', { name: 'Archived', exact: true }).click();
    await expect(rosterButton(page, cls.name)).toBeVisible();
    await moreButton(page, cls.name).click();
    await expect(page.getByRole('menuitem', { name: 'Archive' })).toHaveCount(0);
  });

  test('term filter appears only when a class has a term and drops itself when that term disappears', async ({ page }) => {
    const fall = await makeClass({ term: 'Fall 2099' });
    const spring = await makeClass({ term: 'Spring 2100' });
    const none = await makeClass();
    await openClasses(page);
    const termSelect = page.getByLabel('Filter by term');
    await expect(termSelect).toBeVisible();
    await termSelect.selectOption('Fall 2099');
    await expect(rosterButton(page, fall.name)).toBeVisible();
    await expect(rosterButton(page, spring.name)).toHaveCount(0);
    await expect(rosterButton(page, none.name)).toHaveCount(0);
    await page.getByLabel('Search classes').fill('zzzz-no-match');
    await expect(page.getByText('No classes match your filters.')).toBeVisible();
    await page.getByLabel('Search classes').fill('');
    await termSelect.selectOption('');
    await expect(rosterButton(page, none.name)).toBeVisible();
  });

  test('recount seats asks first and reports the refresh', async ({ page }) => {
    const cls = await makeClass();
    await openClasses(page);
    await moreButton(page, cls.name).click();
    await page.getByRole('menuitem', { name: 'Recount seats' }).click();
    const confirm = page.getByRole('dialog', { name: 'Recount seats?' });
    await confirm.getByRole('button', { name: 'Cancel' }).click();
    await expect(moreButton(page, cls.name)).toBeFocused();
    await moreButton(page, cls.name).click();
    await page.getByRole('menuitem', { name: 'Recount seats' }).click();
    await page.getByRole('dialog', { name: 'Recount seats?' }).getByRole('button', { name: 'Recount' }).click();
    await expect(page.getByText('Seat count refreshed.')).toBeVisible();
  });

  test('student history lists what happened, in words, with who did it', async ({ page }) => {
    const cls = await makeClass({ capacity: '3' });
    await seedStudent('xq-hist', 'Xq Hist');
    await api('enrollStudent', { classId: cls.id, studentId: 'xq-hist', familyEmail: 'xt-hist@example.com' });
    const [enrollment] = (await db().collection('enrollments').get()).docs;
    await api('dropEnrollment', { enrollmentId: enrollment.id });
    await openClasses(page);
    const roster = await openRoster(page, cls.name);
    await roster.getByRole('button', { name: /Dropped \(1\)/ }).click();
    await roster.getByRole('button', { name: 'History for Xq Hist' }).click();
    const history = page.getByRole('dialog', { name: 'History — Xq Hist' });
    await expect(history.getByText('Enrolled', { exact: true })).toBeVisible();
    await expect(history.getByText('Dropped', { exact: true })).toBeVisible();
    await expect(history.getByText(/^Staff ·/).first()).toBeVisible();
    // No internal codes leak into the text.
    await expect(history.getByText(/enrollment_|_changed|status_/)).toHaveCount(0);
  });
});

test.describe('keyboard focus after server checks', () => {
  test('Promote and Re-enroll return focus to their button once the preview dialog is dismissed', async ({ page }) => {
    const cls = await makeClass({ capacity: '1' });
    await seedStudent('xq-p1', 'Xq P One');
    await seedStudent('xq-p2', 'Xq P Two');
    await api('enrollStudent', { classId: cls.id, studentId: 'xq-p1', familyEmail: 'xt-p1@example.com' });
    await api('enrollStudent', { classId: cls.id, studentId: 'xq-p2', familyEmail: 'xt-p2@example.com' });
    const first = await db().collection('enrollments').doc(`${cls.id}__xq-p1`).get();
    await api('dropEnrollment', { enrollmentId: first.id });
    await openClasses(page);
    const roster = await openRoster(page, cls.name);
    const promote = roster.getByRole('button', { name: 'Promote Xq P Two from the waitlist' });
    await promote.focus();
    await page.keyboard.press('Enter');
    await expect(page.getByRole('dialog', { name: 'Promote Xq P Two?' })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog', { name: 'Promote Xq P Two?' })).toHaveCount(0);
    await expect(promote).toBeFocused();
  });

  test('after an invoice row action finishes, focus is still on a control of that row', async ({ page }) => {
    allowConsole(/Invoice action failed/);
    await seedInvoice({
      id: 'xt-focus', fields: { familyEmail: 'xt-focus@example.com', status: 'created', quickbooksInvoiceId: 'QB950' }
    });
    await openClasses(page, 'Invoices');
    const send = page.getByRole('button', { name: 'Send: xt-focus@example.com' });
    await send.focus();
    await page.keyboard.press('Enter');
    await expect(page.getByRole('alert').first()).toBeVisible();
    await expect(page.getByRole('button', { name: /^(Send|Resend|Retry)/ }).first()).toBeFocused();
  });
});

test.describe('settings navigation guard', () => {
  test('leaving Settings with unsaved fee levels asks first and Keep editing stays put', async ({ page }) => {
    await api('updateSettings', {
      registrationFeeTiers: [{ id: 'standard', label: 'Standard', amount: '75' }],
      defaultRegistrationFeeTier: 'standard'
    });
    await openSettings(page);
    const card = page.locator('#classes-invoicing-settings');
    await card.getByLabel('Fee level 1 amount in dollars').fill('99');
    await page.getByRole('button', { name: /^Classes/ }).click();
    const guard = page.getByRole('dialog', { name: 'Discard settings changes?' });
    await expect(guard).toBeVisible();
    await guard.getByRole('button', { name: 'Keep editing' }).click();
    await expect(card.getByLabel('Fee level 1 amount in dollars')).toHaveValue('99');
    await page.getByRole('button', { name: /^Classes/ }).click();
    await page.getByRole('dialog', { name: 'Discard settings changes?' }).getByRole('button', { name: 'Discard', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Class Management' })).toBeVisible();
  });
});

test.describe('public registration limits', () => {
  test('at most five classes can be chosen; the sixth is disabled and the page says why', async ({ browser }) => {
    for (let i = 0; i < 6; i += 1) await makeClass({ name: `XT Many ${i} ${uniq()}`, capacity: i === 0 ? '1' : '3' });
    const first = (await db().collection('classes').where('capacity', '==', 1).get()).docs[0];
    await seedStudent('xq-full', 'Xq Full');
    await api('enrollStudent', { classId: first.id, studentId: 'xq-full', familyEmail: 'xt-full@example.com' });

    const visitor = await newVisitor(browser);
    await visitor.goto('/register');
    await expect(visitor.getByRole('heading', { name: 'Register for a class' })).toBeVisible({ timeout: 20_000 });
    await expect(visitor.getByText('Full — join the waitlist')).toBeVisible();
    const boxes = visitor.getByRole('checkbox');
    await expect(boxes).toHaveCount(6);
    for (let i = 0; i < 5; i += 1) await boxes.nth(i).check();
    await expect(boxes.nth(5)).toBeDisabled();
    await expect(visitor.getByText(/You’ve chosen 5 classes, the most you can register for at once/)).toBeVisible();
    await expect(visitor.getByText('5 classes selected')).toBeVisible();
    await boxes.nth(0).uncheck();
    await expect(boxes.nth(5)).toBeEnabled();
  });

  test('field errors name the field, keep typed values and move focus to the first problem', async ({ browser }) => {
    await makeClass({ name: 'XT Field Errors' });
    const visitor = await newVisitor(browser);
    await visitor.goto('/register');
    await expect(visitor.getByRole('heading', { name: 'Register for a class' })).toBeVisible({ timeout: 20_000 });
    await visitor.getByRole('checkbox', { name: /XT Field Errors/ }).check();
    await visitor.getByLabel('Your full name *').fill('Pat Errors');
    await visitor.getByLabel('Email *').fill('not-an-email');
    await visitor.getByRole('button', { name: 'Submit registration' }).click();
    await expect(visitor.getByText('Enter a valid email address.')).toBeVisible();
    await expect(visitor.getByText('Enter the student’s name.')).toBeVisible();
    await expect(visitor.getByLabel('Email *')).toBeFocused();
    await expect(visitor.getByLabel('Email *')).toHaveAttribute('aria-invalid', 'true');
    await expect(visitor.getByLabel('Your full name *')).toHaveValue('Pat Errors');
  });
});
