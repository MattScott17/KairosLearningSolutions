'use strict';

// Regression tests written from a mutation-testing pass over classBilling.js:
// each block kills mutants the pre-existing suite let survive.

const test = require('node:test');
const assert = require('node:assert/strict');
const { DateTime } = require('luxon');
const billing = require('../../classBilling');

const makeClass = (overrides = {}) => ({
  name: 'Writing Lab',
  schedule: { weekdays: [2, 4], startTime: '15:30', endTime: '16:30' },
  startDate: '2026-10-13',
  endDate: '2026-11-12',
  cancelledDates: [],
  capacity: 10,
  seatsTaken: 0,
  pricing: { model: 'per_session', amountCents: 4000 },
  billing: { frequency: 'weekly', timing: 'advance' },
  ...overrides
});

const makeEnrollment = (overrides = {}) => ({
  id: 'class1__ava',
  classId: 'class1',
  studentName: 'Ava Lee',
  status: 'active',
  billingEnabled: true,
  startDate: '2026-10-13',
  droppedOn: null,
  ...overrides
});

const OPTIONS = {
  allowedSubjects: ['Math'],
  roomIds: ['room1'],
  gradeLevels: ['K', '1', '2', '3'],
  tierIds: ['standard']
};

const validInput = (overrides = {}) => ({
  name: 'Writing Lab',
  description: '',
  schedule: { weekdays: [2, 4], startTime: '15:30', endTime: '16:30' },
  startDate: '2026-10-13',
  endDate: '2026-11-12',
  capacity: '10',
  pricing: { model: 'per_session', amount: '40' },
  billing: { frequency: 'weekly', timing: 'advance' },
  ...overrides
});

const addDaysIso = (start, days) => DateTime.fromISO(start, { zone: 'utc' }).plus({ days }).toISODate();

// ---------------------------------------------------------------- dates ---

test('parseRegistrationFeeKey refuses a key that starts with the separator', () => {
  assert.equal(billing.parseRegistrationFeeKey('__2026-27'), null);
  assert.equal(billing.parseRegistrationFeeKey('nosep'), null);
  assert.deepEqual(billing.parseRegistrationFeeKey('a__2026-27'), { studentId: 'a', schoolYear: '2026-27' });
});

test('getScheduledSessions accepts a span up to 800 days and refuses one beyond it', () => {
  const start = '2026-01-05'; // a Monday
  const ok = makeClass({ schedule: { weekdays: [1] }, startDate: start, endDate: addDaysIso(start, 800) });
  assert.ok(billing.getScheduledSessions(ok).length > 100);
  const tooLong = makeClass({ schedule: { weekdays: [1] }, startDate: start, endDate: addDaysIso(start, 801) });
  assert.throws(() => billing.getScheduledSessions(tooLong), /too long/);
});

// -------------------------------------------------------------- periods ---

test('a monthly price is bucketed by month whatever billing.frequency says', () => {
  const cls = makeClass({
    pricing: { model: 'monthly', amountCents: 20000 },
    billing: { frequency: 'weekly', timing: 'arrears' }
  });
  const periods = billing.getBillablePeriods(cls);
  assert.deepEqual(periods.map((p) => p.periodKey), [
    'monthly:2026-10-01:2026-10-31',
    'monthly:2026-11-01:2026-11-30'
  ]);
});

test('invoice descriptions pluralise sessions and write a week that spans two months in full', () => {
  // Weekly buckets Mon 2026-10-26 .. Sun 2026-11-01 (crosses a month end).
  const cls = makeClass({
    schedule: { weekdays: [1, 3] },
    startDate: '2026-10-26',
    endDate: '2026-11-04',
    billing: { frequency: 'weekly', timing: 'arrears' }
  });
  const lines = billing.getDueLines({
    cls, enrollment: makeEnrollment({ startDate: '2026-10-28' }), todayStr: '2026-11-30'
  });
  // Wed Oct 28 only in the first week: one session, singular.
  assert.equal(lines[0].description, 'Writing Lab — Ava Lee (Oct 26 – Nov 1, 1 session)');
  assert.equal(lines[0].qty, 1);
  // Mon Nov 2 + Wed Nov 4: two sessions, plural, same month.
  assert.equal(lines[1].description, 'Writing Lab — Ava Lee (Nov 2–8, 2 sessions)');
  assert.equal(lines[1].qty, 2);
});

test('hasRemainingBillable is false for an enrollment with billing off, even with sessions unbilled', () => {
  const cls = makeClass();
  assert.equal(billing.hasRemainingBillable({ cls, enrollment: makeEnrollment(), billedPeriodKeys: [] }), true);
  assert.equal(
    billing.hasRemainingBillable({ cls, enrollment: makeEnrollment({ billingEnabled: false }), billedPeriodKeys: [] }),
    false
  );
});

// ---------------------------------------------------------- invoice text ---

test('safeLabel bounds length and strips control characters', () => {
  assert.equal(billing.safeLabel('x'.repeat(200)).length, 80);
  assert.equal(billing.safeLabel('x'.repeat(200), 100).length, 100);
  assert.equal(billing.safeLabel('a\u0000b\u001fc\u007fd'), 'a b c d');
  assert.equal(billing.safeLabel('  two   words\nhere '), 'two words here');
});

test('buildRegistrationFeeLine only accepts a whole, non-negative cent amount', () => {
  const base = { feeKey: 'ava__2026-27', schoolYear: '2026-27', studentName: 'Ava Lee' };
  assert.equal(billing.buildRegistrationFeeLine({ ...base, amountCents: 0 }).amountCents, 0);
  assert.throws(() => billing.buildRegistrationFeeLine({ ...base, amountCents: -1 }));
  assert.throws(() => billing.buildRegistrationFeeLine({ ...base, amountCents: 75.5 }));
});

// ------------------------------------------------------------- settings ---

test('invoice lead days accept 0 through 14 and fall back to the default outside it', () => {
  const lead = (value) => billing.normalizeBillingSettings({ invoiceLeadDays: value }).invoiceLeadDays;
  assert.equal(lead(0), 0);
  assert.equal(lead(14), 14);
  assert.equal(lead(15), billing.DEFAULT_LEAD_DAYS);
  assert.equal(lead(-1), billing.DEFAULT_LEAD_DAYS);
  assert.equal(lead(2.5), billing.DEFAULT_LEAD_DAYS);
});

test('buildRequestId accepts exactly 50 characters and refuses 51', () => {
  const id48 = 'x'.repeat(48);
  assert.equal(billing.buildRequestId(id48, 0).length, 50);
  assert.throws(() => billing.buildRequestId('x'.repeat(49), 0), billing.BillingDataError);
});

test('the QuickBooks body allows online card and ACH payment', () => {
  const invoice = {
    id: 'inv1',
    familyEmail: 'parent@example.com',
    lines: [billing.buildRegistrationFeeLine({ feeKey: 'ava__2026-27', schoolYear: '2026-27', studentName: 'Ava', amountCents: 7500 })]
  };
  const { body } = billing.buildQuickbooksInvoicePayload({
    invoice, customerId: '58', itemIds: { tuition: '11', registration: '12' }, requestId: 'inv1-0'
  });
  assert.equal(body.AllowOnlineCreditCardPayment, true);
  assert.equal(body.AllowOnlineACHPayment, true);
});

test('a blank student name never matches a blank known student', () => {
  assert.equal(billing.recognizeStudentForFamily('', [{ id: 'x', name: '' }]), null);
  assert.equal(billing.recognizeStudentForFamily('  ', [{ id: 'x', name: ' ' }]), null);
  assert.equal(billing.recognizeStudentForFamily('...', [{ id: 'x', name: '.' }]), null);
});

// ----------------------------------------------------------- validation ---

test('validateClassInput: text length limits are inclusive', () => {
  const ok = (overrides) => billing.validateClassInput(validInput(overrides), OPTIONS);
  assert.equal(ok({ name: 'n'.repeat(100) }).errors, undefined);
  assert.ok(ok({ name: 'n'.repeat(101) }).errors.name);
  assert.ok(ok({ name: 'Writing/Lab' }).errors.name);
  assert.equal(ok({ description: 'd'.repeat(2000) }).errors, undefined);
  assert.ok(ok({ description: 'd'.repeat(2001) }).errors.description);
});

test('validateClassInput: capacity runs from 1 to 500 inclusive', () => {
  const ok = (capacity) => billing.validateClassInput(validInput({ capacity }), OPTIONS);
  assert.equal(ok('1').value.capacity, 1);
  assert.equal(ok('500').value.capacity, 500);
  assert.ok(ok('501').errors.capacity);
  assert.ok(ok('0').errors.capacity);
  assert.equal(ok('').value.capacity, null);
});

test('validateClassInput: time and date boundaries', () => {
  const run = (overrides) => billing.validateClassInput(validInput(overrides), OPTIONS);
  // end time must be strictly after start time
  assert.ok(run({ schedule: { weekdays: [2], startTime: '15:30', endTime: '15:30' } }).errors['schedule.endTime']);
  assert.equal(run({ schedule: { weekdays: [2], startTime: '15:30', endTime: '15:31' } }).errors, undefined);
  // a one-day class is allowed
  const oneDay = run({ startDate: '2026-10-13', endDate: '2026-10-13' });
  assert.equal(oneDay.errors, undefined);
  assert.equal(billing.getScheduledSessions(oneDay.value).length, 1);
  // a class may span exactly 400 days, not 401
  const start = '2026-01-05'; // Monday
  const weekdays = [1];
  assert.equal(run({ schedule: { weekdays, startTime: '15:30', endTime: '16:30' }, startDate: start, endDate: addDaysIso(start, 400) }).errors, undefined);
  assert.ok(run({ schedule: { weekdays, startTime: '15:30', endTime: '16:30' }, startDate: start, endDate: addDaysIso(start, 401) }).errors.endDate);
});

test('validateClassInput: at most 400 sessions', () => {
  const everyDay = { weekdays: [1, 2, 3, 4, 5, 6, 7], startTime: '09:00', endTime: '10:00' };
  const start = '2026-01-01';
  const run = (endOffset) => billing.validateClassInput(
    validInput({ schedule: everyDay, startDate: start, endDate: addDaysIso(start, endOffset) }),
    OPTIONS
  );
  const at400 = run(399);
  assert.equal(at400.errors, undefined);
  assert.equal(billing.getScheduledSessions(at400.value).length, 400);
  assert.match(run(400).errors.endDate, /too many sessions/);
});

test('validateClassInput: weekdays must be 1 to 7', () => {
  const run = (weekdays) => billing.validateClassInput(
    validInput({ schedule: { weekdays, startTime: '15:30', endTime: '16:30' } }),
    OPTIONS
  );
  assert.ok(run([0, 2]).errors['schedule.weekdays']);
  assert.ok(run([2, 8]).errors['schedule.weekdays']);
  assert.equal(run([1, 7]).errors, undefined);
});

test('validateClassInput: one grade may be both first and last; status defaults to draft', () => {
  const same = billing.validateClassInput(validInput({ gradeMin: '2', gradeMax: '2' }), OPTIONS);
  assert.equal(same.errors, undefined);
  assert.equal(same.value.status, 'draft');
  const backwards = billing.validateClassInput(validInput({ gradeMin: '3', gradeMax: '2' }), OPTIONS);
  assert.ok(backwards.errors.gradeMax);
});

// -------------------------------------------------------------- display ---

test('summaries format noon, midnight and unsorted meeting days', () => {
  const summary = (overrides) => billing.summarizeClass(makeClass(overrides));
  assert.equal(
    summary({ schedule: { weekdays: [4, 2], startTime: '00:30', endTime: '12:00' } }).schedule,
    'Tue & Thu · 12:30 am–12:00 pm'
  );
  assert.equal(
    summary({ schedule: { weekdays: [1, 3, 5], startTime: '13:05', endTime: '23:59' } }).schedule,
    'Mon, Wed & Fri · 1:05 pm–11:59 pm'
  );
});

test('summaries describe one-day classes, single grades and per-session invoicing', () => {
  const one = billing.summarizeClass(makeClass({
    startDate: '2026-10-13', endDate: '2026-10-13', gradeMin: '3', gradeMax: '3',
    billing: { frequency: 'per_session', timing: 'advance' }
  }));
  assert.equal(one.dates, 'Oct 13, 2026');
  assert.equal(one.grades, 'Grade 3');
  assert.equal(one.billing, 'Invoiced before each class');
  const arrears = billing.summarizeClass(makeClass({
    billing: { frequency: 'per_session', timing: 'arrears' }
  }));
  assert.equal(arrears.billing, 'Invoiced the morning after each class');
});
