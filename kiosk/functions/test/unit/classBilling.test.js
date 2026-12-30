'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const billing = require('../../classBilling');

// 2026-10-13 is a Tuesday. Tue/Thu class, ten sessions:
//   Oct 13 15 20 22 27 29 · Nov 3 5 10 12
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

test('getSchoolYearKey uses the class start date and the configured start month', () => {
  assert.equal(billing.getSchoolYearKey('2026-09-01'), '2026-27');
  assert.equal(billing.getSchoolYearKey('2026-08-01'), '2026-27');
  assert.equal(billing.getSchoolYearKey('2026-07-31'), '2025-26');
  // Registered in July for a September class: the class decides the year.
  assert.equal(billing.getSchoolYearKey('2026-09-14', 8), '2026-27');
  assert.equal(billing.getSchoolYearKey('2026-02-01', 9), '2025-26');
  assert.equal(billing.getSchoolYearKey('2099-12-31', 8), '2099-00');
  assert.throws(() => billing.getSchoolYearKey('nope'));
  assert.throws(() => billing.getSchoolYearKey('2026-09-01', 13));
});

test('getRegistrationFeeKey is deterministic per student and school year', () => {
  assert.equal(billing.getRegistrationFeeKey('ava-lee', '2026-27'), 'ava-lee__2026-27');
});

test('getScheduledSessions lists non-cancelled meeting dates in the range', () => {
  const cls = makeClass();
  assert.deepEqual(billing.getScheduledSessions(cls), [
    '2026-10-13', '2026-10-15', '2026-10-20', '2026-10-22', '2026-10-27',
    '2026-10-29', '2026-11-03', '2026-11-05', '2026-11-10', '2026-11-12'
  ]);
  const cancelled = makeClass({ cancelledDates: ['2026-10-20'] });
  assert.equal(billing.getScheduledSessions(cancelled).length, 9);
  assert.deepEqual(
    billing.getScheduledSessions(cls, { start: '2026-10-28', end: '2026-11-04' }),
    ['2026-10-29', '2026-11-03']
  );
  assert.deepEqual(billing.getScheduledSessions(cls, { start: '2027-01-01', end: '2027-01-31' }), []);
});

test('monthly periods follow calendar months with advance/arrears bill dates', () => {
  const advance = billing.getBillablePeriods(makeClass({
    pricing: { model: 'monthly', amountCents: 15000 },
    billing: { frequency: 'monthly', timing: 'advance' }
  }));
  assert.deepEqual(advance.map((p) => [p.periodKey, p.billOn, p.sessionDates.length]), [
    ['monthly:2026-10-01:2026-10-31', '2026-10-01', 6],
    ['monthly:2026-11-01:2026-11-30', '2026-11-01', 4]
  ]);
  const arrears = billing.getBillablePeriods(makeClass({
    pricing: { model: 'monthly', amountCents: 15000 },
    billing: { frequency: 'monthly', timing: 'arrears' }
  }));
  assert.deepEqual(arrears.map((p) => p.billOn), ['2026-11-01', '2026-12-01']);
});

test('weekly periods are Monday–Sunday and biweekly windows anchor on the first week', () => {
  const weekly = billing.getBillablePeriods(makeClass());
  assert.deepEqual(weekly.map((p) => [p.periodStart, p.periodEnd, p.billOn]), [
    ['2026-10-12', '2026-10-18', '2026-10-12'],
    ['2026-10-19', '2026-10-25', '2026-10-19'],
    ['2026-10-26', '2026-11-01', '2026-10-26'],
    ['2026-11-02', '2026-11-08', '2026-11-02'],
    ['2026-11-09', '2026-11-15', '2026-11-09']
  ]);
  const weeklyArrears = billing.getBillablePeriods(makeClass({ billing: { frequency: 'weekly', timing: 'arrears' } }));
  assert.deepEqual(weeklyArrears.map((p) => p.billOn), ['2026-10-19', '2026-10-26', '2026-11-02', '2026-11-09', '2026-11-16']);

  const biweekly = billing.getBillablePeriods(makeClass({ billing: { frequency: 'biweekly', timing: 'advance' } }));
  assert.deepEqual(biweekly.map((p) => [p.periodStart, p.periodEnd, p.sessionDates.length]), [
    ['2026-10-12', '2026-10-25', 4],
    ['2026-10-26', '2026-11-08', 4],
    ['2026-11-09', '2026-11-22', 2]
  ]);
});

test('per-session periods bill lead days before, or the morning after, each class', () => {
  const before = billing.getBillablePeriods(makeClass({ billing: { frequency: 'per_session', timing: 'advance' } }), { leadDays: 3 });
  assert.equal(before.length, 10);
  assert.equal(before[0].periodKey, 'per_session:2026-10-13:2026-10-13');
  assert.equal(before[0].billOn, '2026-10-10');
  const after = billing.getBillablePeriods(makeClass({ billing: { frequency: 'per_session', timing: 'arrears' } }));
  assert.equal(after[0].billOn, '2026-10-14');
});

test('a flat price is one period: due at enrollment (advance) or after the class ends', () => {
  const advance = billing.getBillablePeriods(makeClass({
    pricing: { model: 'flat', amountCents: 60000 },
    billing: { frequency: 'once', timing: 'advance' }
  }));
  assert.equal(advance.length, 1);
  assert.equal(advance[0].billOn, null);
  assert.equal(advance[0].periodKey, 'once:2026-10-13:2026-11-12');
  const arrears = billing.getBillablePeriods(makeClass({
    pricing: { model: 'flat', amountCents: 60000 },
    billing: { frequency: 'once', timing: 'arrears' }
  }));
  assert.equal(arrears[0].billOn, '2026-11-13');
});

test('monthly price is prorated by remaining sessions, using integer cents', () => {
  const cls = makeClass({
    pricing: { model: 'monthly', amountCents: 15000 },
    billing: { frequency: 'monthly', timing: 'advance' }
  });
  const [october] = billing.getBillablePeriods(cls);
  // A whole October has 9 Tuesdays and Thursdays. The class starts Oct 13, so
  // 6 are held: 15000 * 6 / 9 = 10000
  const partMonth = billing.priceEnrollmentPeriod({ cls, enrollment: makeEnrollment(), period: october });
  assert.equal(partMonth.amountCents, 10000);
  assert.equal(partMonth.label, 'October 2026, 6 of 9 sessions');

  const joined = billing.priceEnrollmentPeriod({
    cls, enrollment: makeEnrollment({ startDate: '2026-10-20' }), period: october
  });
  // 4 of 9 sessions: 15000 * 4 / 9 = 6666.67 -> 6667
  assert.equal(joined.amountCents, 6667);
  assert.equal(joined.qty, 1);
  assert.equal(joined.unitCents, 6667);
  assert.equal(joined.label, 'October 2026, 4 of 9 sessions');

  const odd = billing.priceEnrollmentPeriod({
    cls, enrollment: makeEnrollment({ startDate: '2026-10-22' }), period: october
  });
  // 3 of 9: 5000
  assert.equal(odd.amountCents, 5000);
});

// Decided by Matthew 2026-12-30: a month the class only partly runs is charged
// by the classes held, for day-one students too. Mon and Wed, $200.00 a month,
// Jan 27 to May 5, 2027:
//   Jan: 1 of 8 (27)                       $25.00
//   Feb, Mar, Apr: every class             $200.00 each
//   May: 2 of 9 (3, 5) = 44.444...         $44.44
test('a monthly class that starts or ends mid-month charges only for the classes held', () => {
  const cls = makeClass({
    schedule: { weekdays: [1, 3], startTime: '15:30', endTime: '16:30' },
    startDate: '2027-01-27',
    endDate: '2027-05-05',
    pricing: { model: 'monthly', amountCents: 20000 },
    billing: { frequency: 'monthly', timing: 'advance' }
  });
  const enrollment = makeEnrollment({ startDate: '2027-01-27' });
  const lines = billing.getDueLines({ cls, enrollment, todayStr: '2027-06-01' });
  assert.deepEqual(lines.map((line) => line.amountCents), [2500, 20000, 20000, 20000, 4444]);
  assert.equal(billing.previewClassBilling(cls).firstInvoice.amountCents, 2500);

  // Cancelling a class in a full month does not change that month's price.
  const cancelled = billing.getDueLines({
    cls: { ...cls, cancelledDates: ['2027-02-15'] }, enrollment, todayStr: '2027-02-28'
  });
  assert.deepEqual(cancelled.map((line) => line.amountCents), [2500, 20000]);
});

test('a monthly class starting after the 1st still charges in full when no class was missed', () => {
  // The first Monday of January 2027 is the 4th.
  const cls = makeClass({
    schedule: { weekdays: [1], startTime: '15:30', endTime: '16:30' },
    startDate: '2027-01-04',
    endDate: '2027-01-25',
    pricing: { model: 'monthly', amountCents: 20000 },
    billing: { frequency: 'monthly', timing: 'advance' }
  });
  const [line] = billing.getDueLines({ cls, enrollment: makeEnrollment({ startDate: '2027-01-04' }), todayStr: '2027-01-04' });
  assert.equal(line.amountCents, 20000);
  assert.match(line.description, /\(January 2027\)$/);
});

test('a cancelled session inside a prorated month changes both numerator and denominator', () => {
  const cls = makeClass({
    pricing: { model: 'monthly', amountCents: 15000 },
    billing: { frequency: 'monthly', timing: 'advance' },
    cancelledDates: ['2026-10-20']
  });
  const [october] = billing.getBillablePeriods(cls);
  assert.equal(october.sessionDates.length, 5);
  const priced = billing.priceEnrollmentPeriod({
    cls, enrollment: makeEnrollment({ startDate: '2026-10-22' }), period: october
  });
  // 22, 27, 29 → 3 of the 8 left in a whole October: 5625
  assert.equal(priced.amountCents, 5625);
});

test('per-session pricing multiplies the eligible sessions', () => {
  const cls = makeClass();
  const [week1, week2] = billing.getBillablePeriods(cls);
  const priced = billing.priceEnrollmentPeriod({ cls, enrollment: makeEnrollment(), period: week1 });
  assert.equal(priced.qty, 2);
  assert.equal(priced.unitCents, 4000);
  assert.equal(priced.amountCents, 8000);
  assert.equal(priced.label, 'Oct 12–18, 2 sessions');
  const midWeek = billing.priceEnrollmentPeriod({
    cls, enrollment: makeEnrollment({ startDate: '2026-10-22' }), period: week2
  });
  assert.equal(midWeek.qty, 1);
  assert.equal(midWeek.amountCents, 4000);
});

test('a free class (price 0) produces no lines', () => {
  const cls = makeClass({ pricing: { model: 'per_session', amountCents: 0 } });
  const lines = billing.getDueLines({
    cls, enrollment: makeEnrollment(), todayStr: '2026-12-31', billedPeriodKeys: []
  });
  assert.deepEqual(lines, []);
});

test('getDueLines returns only periods whose bill date has been reached and are not yet billed', () => {
  const cls = makeClass({
    pricing: { model: 'monthly', amountCents: 15000 },
    billing: { frequency: 'monthly', timing: 'arrears' }
  });
  const base = { cls, enrollment: makeEnrollment(), billedPeriodKeys: [] };
  assert.deepEqual(billing.getDueLines({ ...base, todayStr: '2026-10-31' }), []);
  const nov1 = billing.getDueLines({ ...base, todayStr: '2026-11-01' });
  assert.equal(nov1.length, 1);
  assert.equal(nov1[0].periodKey, 'monthly:2026-10-01:2026-10-31');
  assert.equal(nov1[0].amountCents, 10000); // 6 of the 9 classes in a whole October
  assert.equal(nov1[0].lineId, 'class1__ava:monthly:2026-10-01:2026-10-31');
  assert.equal(nov1[0].description, 'Writing Lab — Ava Lee (October 2026, 6 of 9 sessions)');

  // already billed → nothing (idempotent re-run)
  assert.deepEqual(billing.getDueLines({
    ...base, todayStr: '2026-11-01', billedPeriodKeys: ['monthly:2026-10-01:2026-10-31']
  }), []);

  // catch-up: both periods due and unbilled
  assert.equal(billing.getDueLines({ ...base, todayStr: '2026-12-15' }).length, 2);
});

test('advance billing catches up immediately for a mid-period joiner', () => {
  const cls = makeClass({
    pricing: { model: 'monthly', amountCents: 15000 },
    billing: { frequency: 'monthly', timing: 'advance' }
  });
  const lines = billing.getDueLines({
    cls,
    enrollment: makeEnrollment({ startDate: '2026-10-20' }),
    todayStr: '2026-10-18',
    billedPeriodKeys: []
  });
  assert.equal(lines.length, 1);
  assert.equal(lines[0].amountCents, 6667); // Oct 20, 22, 27, 29 = 4 of 9
});

test('waitlisted, pending, billing-off and unknown statuses are never billed', () => {
  const cls = makeClass();
  for (const status of ['waitlisted', 'pending_payment']) {
    assert.deepEqual(billing.getDueLines({
      cls, enrollment: makeEnrollment({ status }), todayStr: '2026-12-31'
    }), []);
  }
  assert.deepEqual(billing.getDueLines({
    cls, enrollment: makeEnrollment({ billingEnabled: false }), todayStr: '2026-12-31'
  }), []);
});

test('a dropped enrollment still bills earned arrears periods, up to the drop date only', () => {
  const cls = makeClass({
    pricing: { model: 'monthly', amountCents: 15000 },
    billing: { frequency: 'monthly', timing: 'arrears' }
  });
  const dropped = makeEnrollment({ status: 'dropped', droppedOn: '2026-10-20' });
  const lines = billing.getDueLines({ cls, enrollment: dropped, todayStr: '2026-11-01', billedPeriodKeys: [] });
  assert.equal(lines.length, 1);
  // sessions Oct 13, 15, 20 → 3 of 9 = 5000; November has none eligible
  assert.equal(lines[0].amountCents, 5000);
  assert.deepEqual(billing.getDueLines({ cls, enrollment: dropped, todayStr: '2027-01-01', billedPeriodKeys: [lines[0].periodKey] }), []);
  assert.equal(billing.hasRemainingBillable({ cls, enrollment: dropped, billedPeriodKeys: [] }), true);
  assert.equal(billing.hasRemainingBillable({ cls, enrollment: dropped, billedPeriodKeys: [lines[0].periodKey] }), false);
});

test('a dropped enrollment is never newly billed for a flat price', () => {
  const cls = makeClass({
    pricing: { model: 'flat', amountCents: 60000 },
    billing: { frequency: 'once', timing: 'arrears' }
  });
  const dropped = makeEnrollment({ status: 'dropped', droppedOn: '2026-10-20' });
  assert.deepEqual(billing.getDueLines({ cls, enrollment: dropped, todayStr: '2026-12-01' }), []);
  const active = makeEnrollment();
  assert.equal(billing.getDueLines({ cls, enrollment: active, todayStr: '2026-11-13' }).length, 1);
  assert.equal(billing.getDueLines({ cls, enrollment: active, todayStr: '2026-11-12' }).length, 0);
});

test('a flat price in advance is due as soon as the enrollment is active', () => {
  const cls = makeClass({
    pricing: { model: 'flat', amountCents: 60000 },
    billing: { frequency: 'once', timing: 'advance' }
  });
  const lines = billing.getDueLines({ cls, enrollment: makeEnrollment(), todayStr: '2026-09-01' });
  assert.equal(lines.length, 1);
  assert.equal(lines[0].amountCents, 60000);
  assert.equal(lines[0].description, 'Writing Lab — Ava Lee (Full class)');
});

test('periods spanning the US daylight-saving change keep exact boundaries', () => {
  const cls = makeClass({
    startDate: '2026-10-26',
    endDate: '2026-11-09',
    schedule: { weekdays: [1], startTime: '15:00', endTime: '16:00' },
    billing: { frequency: 'weekly', timing: 'arrears' }
  });
  const periods = billing.getBillablePeriods(cls);
  assert.deepEqual(periods.map((p) => [p.periodStart, p.periodEnd]), [
    ['2026-10-26', '2026-11-01'],
    ['2026-11-02', '2026-11-08'],
    ['2026-11-09', '2026-11-15']
  ]);
});

test('getPeriodKeyForDate finds the period a date belongs to, even when it is cancelled', () => {
  const cls = makeClass({ cancelledDates: ['2026-10-20'] });
  assert.equal(billing.getPeriodKeyForDate(cls, '2026-10-20'), 'weekly:2026-10-19:2026-10-25');
  assert.equal(billing.getPeriodKeyForDate(cls, '2026-10-21'), null);
});

test('validateClassInput normalizes a good payload', () => {
  const { value, errors } = billing.validateClassInput({
    name: '  Writing Lab ',
    description: 'Essays',
    subject: 'Writing',
    gradeMin: '3',
    gradeMax: '5',
    roomId: 'room1',
    schedule: { weekdays: [4, 2, 2], startTime: '15:30', endTime: '16:30' },
    startDate: '2026-10-13',
    endDate: '2026-11-12',
    capacity: '10',
    status: 'open',
    pricing: { model: 'per_session', amount: '$40' },
    billing: { frequency: 'weekly', timing: 'advance' },
    registrationFeeTier: 'standard'
  }, {
    allowedSubjects: ['Math', 'Writing'],
    roomIds: ['room1'],
    gradeLevels: ['K', '1', '2', '3', '4', '5'],
    tierIds: ['standard', 'extended']
  });
  assert.equal(errors, undefined);
  assert.equal(value.name, 'Writing Lab');
  assert.deepEqual(value.schedule.weekdays, [2, 4]);
  assert.equal(value.capacity, 10);
  assert.deepEqual(value.pricing, { model: 'per_session', amountCents: 4000 });
  assert.deepEqual(value.billing, { frequency: 'weekly', timing: 'advance' });
});

test('validateClassInput forces the billing frequency implied by the price model', () => {
  const base = {
    name: 'X', schedule: { weekdays: [2], startTime: '10:00', endTime: '11:00' },
    startDate: '2026-10-13', endDate: '2026-11-12'
  };
  const flat = billing.validateClassInput({
    ...base, pricing: { model: 'flat', amount: '100' }, billing: { frequency: 'weekly', timing: 'arrears' }
  });
  assert.equal(flat.value.billing.frequency, 'once');
  const monthly = billing.validateClassInput({
    ...base, pricing: { model: 'monthly', amount: '100' }, billing: { frequency: 'per_session', timing: 'advance' }
  });
  assert.equal(monthly.value.billing.frequency, 'monthly');
});

test('validateClassInput reports a field-level message for each problem', () => {
  const { errors } = billing.validateClassInput({
    name: '',
    schedule: { weekdays: [], startTime: '9', endTime: '' },
    startDate: '2026-11-12',
    endDate: '2026-10-13',
    capacity: 0,
    pricing: { model: 'whatever', amount: '-5' },
    billing: { frequency: 'weekly', timing: 'later' },
    registrationFeeTier: 'nope'
  }, { tierIds: ['standard'] });
  for (const field of ['name', 'schedule.weekdays', 'schedule.startTime', 'schedule.endTime', 'endDate', 'capacity', 'pricing.model', 'pricing.amount', 'billing.timing', 'registrationFeeTier']) {
    assert.ok(errors[field], `expected an error for ${field}`);
  }
});

test('validateClassInput rejects schedules with no sessions, bad times and over-long classes', () => {
  const none = billing.validateClassInput({
    name: 'X', schedule: { weekdays: [1], startTime: '10:00', endTime: '11:00' },
    startDate: '2026-10-13', endDate: '2026-10-14',
    pricing: { model: 'flat', amount: '1' }, billing: { timing: 'advance' }
  });
  assert.ok(none.errors['schedule.weekdays']);

  const reversed = billing.validateClassInput({
    name: 'X', schedule: { weekdays: [2], startTime: '11:00', endTime: '10:00' },
    startDate: '2026-10-13', endDate: '2026-11-12',
    pricing: { model: 'flat', amount: '1' }, billing: { timing: 'advance' }
  });
  assert.ok(reversed.errors['schedule.endTime']);

  const long = billing.validateClassInput({
    name: 'X', schedule: { weekdays: [2], startTime: '10:00', endTime: '11:00' },
    startDate: '2026-01-06', endDate: '2027-12-31',
    pricing: { model: 'flat', amount: '1' }, billing: { timing: 'advance' }
  });
  assert.ok(long.errors.endDate);
});

test('validateClassInput allows a free class and rejects a missing price', () => {
  const free = billing.validateClassInput({
    name: 'X', schedule: { weekdays: [2], startTime: '10:00', endTime: '11:00' },
    startDate: '2026-10-13', endDate: '2026-11-12',
    pricing: { model: 'flat', amount: '0' }, billing: { timing: 'advance' }
  });
  assert.equal(free.value.pricing.amountCents, 0);
  const missing = billing.validateClassInput({
    name: 'X', schedule: { weekdays: [2], startTime: '10:00', endTime: '11:00' },
    startDate: '2026-10-13', endDate: '2026-11-12',
    pricing: { model: 'flat' }, billing: { timing: 'advance' }
  });
  assert.ok(missing.errors['pricing.amount']);
});

test('buildQuickbooksInvoicePayload converts cents to dollars once and maps items', () => {
  const invoice = {
    id: 'inv123',
    familyEmail: 'parent@example.com',
    lines: [
      billing.buildRegistrationFeeLine({ feeKey: 'ava__2026-27', schoolYear: '2026-27', studentName: 'Ava Lee', amountCents: 7500 }),
      {
        lineId: 'e:p', enrollmentId: 'e', classId: 'c', periodKey: 'weekly:2026-10-12:2026-10-18',
        description: 'Writing Lab — Ava Lee (Oct 12–18, 2 sessions)', qty: 2, unitCents: 4000, amountCents: 8000
      }
    ]
  };
  const requestId = billing.buildRequestId('inv123', 0);
  const payload = billing.buildQuickbooksInvoicePayload({
    invoice, customerId: 58, itemIds: { tuition: '11', registration: '12' }, requestId
  });
  assert.equal(payload.requestId, 'inv123-0');
  assert.equal(payload.totalCents, 15500);
  assert.equal(payload.body.CustomerRef.value, '58');
  assert.equal(payload.body.BillEmail.Address, 'parent@example.com');
  assert.equal(payload.body.AllowOnlineCreditCardPayment, true);
  assert.equal(payload.body.PrivateNote, 'kairos-invoice:inv123');
  assert.equal(payload.body.Line[0].Amount, 75);
  assert.equal(payload.body.Line[0].SalesItemLineDetail.ItemRef.value, '12');
  assert.equal(payload.body.Line[1].Amount, 80);
  assert.equal(payload.body.Line[1].SalesItemLineDetail.Qty, 2);
  assert.equal(payload.body.Line[1].SalesItemLineDetail.UnitPrice, 40);
  assert.equal(payload.body.Line[1].SalesItemLineDetail.ItemRef.value, '11');
});

test('buildQuickbooksInvoicePayload refuses inconsistent or unconfigured input', () => {
  const line = {
    lineId: 'l', enrollmentId: 'e', classId: 'c', periodKey: 'p',
    description: 'd', qty: 2, unitCents: 4000, amountCents: 7999
  };
  assert.throws(() => billing.buildQuickbooksInvoicePayload({
    invoice: { id: 'i', familyEmail: 'a@b.co', lines: [line] },
    customerId: '1', itemIds: { tuition: '1', registration: '2' }, requestId: 'i-0'
  }), /inconsistent/);
  assert.throws(() => billing.buildQuickbooksInvoicePayload({
    invoice: { id: 'i', familyEmail: 'a@b.co', lines: [{ ...line, amountCents: 8000 }] },
    customerId: '1', itemIds: { registration: '2' }, requestId: 'i-0'
  }), /not configured/);
  assert.throws(() => billing.buildQuickbooksInvoicePayload({
    invoice: { id: 'i', familyEmail: 'a@b.co', lines: [] },
    customerId: '1', itemIds: { tuition: '1', registration: '2' }, requestId: 'i-0'
  }), /at least one line/);
});

test('buildRequestId stays within QuickBooks limits and carries the generation', () => {
  assert.equal(billing.buildRequestId('abc', 2), 'abc-2');
  assert.ok(billing.buildRequestId('x'.repeat(20), 12).length <= 50);
  assert.throws(() => billing.buildRequestId('x'.repeat(60), 0));
  assert.throws(() => billing.buildRequestId('bad id!', 0));
});

test('recognizeStudentForFamily matches normalized names exactly and never fuzzily', () => {
  const known = [{ id: 'sofie-lee', name: 'Sofie Lee' }, { id: 'max-lee', name: 'Max Lee' }];
  assert.equal(billing.recognizeStudentForFamily('  sofie   LEE ', known).id, 'sofie-lee');
  assert.equal(billing.recognizeStudentForFamily('Sofíe Lee', known).id, 'sofie-lee');
  assert.equal(billing.recognizeStudentForFamily('Sophie Lee', known), null);
  assert.equal(billing.recognizeStudentForFamily('', known), null);
  assert.equal(billing.recognizeStudentForFamily('Max', known), null);
  assert.equal(billing.normalizeStudentName("O'Brien-Smith, Jr."), 'obrien-smith jr');
});

test('summarizeClass pre-formats schedule, dates, price, invoicing and seats', () => {
  const summary = billing.summarizeClass(makeClass({ gradeMin: '3', gradeMax: '5', seatsTaken: 8 }));
  assert.equal(summary.schedule, 'Tue & Thu · 3:30 pm–4:30 pm');
  assert.equal(summary.dates, 'Oct 13 – Nov 12, 2026');
  assert.equal(summary.grades, 'Grades 3–5');
  assert.equal(summary.pricing, '$40.00 per session');
  assert.equal(summary.billing, 'Invoiced weekly, in advance');
  assert.equal(summary.seats, '8 of 10 seats');
  assert.equal(billing.summarizeClass(makeClass({ capacity: null, seatsTaken: 3 })).seats, '3 enrolled');
});

test('previewClassBilling reports sessions and the first invoice for a day-one student', () => {
  const preview = billing.previewClassBilling(makeClass());
  assert.equal(preview.sessionCount, 10);
  assert.equal(preview.firstSession, '2026-10-13');
  assert.equal(preview.lastSession, '2026-11-12');
  assert.equal(preview.firstInvoice.billOn, '2026-10-12');
  assert.equal(preview.firstInvoice.billOnLabel, 'Mon Oct 12');
  assert.equal(preview.firstInvoice.sessionCount, 2);
  assert.equal(preview.firstInvoice.amountCents, 8000);

  const flat = billing.previewClassBilling(makeClass({
    pricing: { model: 'flat', amountCents: 60000 },
    billing: { frequency: 'once', timing: 'advance' }
  }));
  assert.equal(flat.firstInvoice.billOnLabel, 'when the student enrolls');
});

test('a reinstated student keeps earned sessions and skips only the gap', () => {
  const cls = makeClass({
    pricing: { model: 'monthly', amountCents: 15000 },
    billing: { frequency: 'monthly', timing: 'arrears' }
  });
  const [october] = billing.getBillablePeriods(cls);
  // October: Oct 13, 15, 20, 22, 27, 29. Dropped on the 15th, reinstated on
  // the 27th — the 20th and 22nd fall in the gap and are never billed.
  const enrollment = makeEnrollment({
    startDate: '2026-10-13',
    gaps: [{ from: '2026-10-16', to: '2026-10-26' }]
  });
  const priced = billing.priceEnrollmentPeriod({ cls, enrollment, period: october });
  // 13, 15, 27, 29 = 4 of 9 sessions → 6667
  assert.equal(priced.amountCents, 6667);
  assert.equal(priced.label, 'October 2026, 4 of 9 sessions');

  const perSession = makeClass({ billing: { frequency: 'per_session', timing: 'arrears' } });
  const dueLines = billing.getDueLines({
    cls: perSession, enrollment, todayStr: '2026-12-01', billedPeriodKeys: []
  });
  const billedDates = dueLines.map((line) => line.periodKey.split(':')[1]);
  assert.deepEqual(billedDates, ['2026-10-13', '2026-10-15', '2026-10-27', '2026-10-29',
    '2026-11-03', '2026-11-05', '2026-11-10', '2026-11-12']);
});

test('parseRegistrationFeeKey splits on the last separator so ids may contain "__"', () => {
  assert.deepEqual(billing.parseRegistrationFeeKey('ava-lee__2026-27'), { studentId: 'ava-lee', schoolYear: '2026-27' });
  assert.deepEqual(billing.parseRegistrationFeeKey('ava__lee__2026-27'), { studentId: 'ava__lee', schoolYear: '2026-27' });
  assert.equal(billing.parseRegistrationFeeKey('nope'), null);
  assert.equal(billing.parseRegistrationFeeKey(billing.getRegistrationFeeKey('x__y', '2026-27')).studentId, 'x__y');
});

test('isOpenForRegistration needs an open class that has not finished', () => {
  const cls = makeClass({ status: 'open' });
  assert.equal(billing.isOpenForRegistration(cls, '2026-11-12'), true);
  assert.equal(billing.isOpenForRegistration(cls, '2026-11-13'), false);
  assert.equal(billing.isOpenForRegistration({ ...cls, status: 'closed' }, '2026-10-01'), false);
  assert.equal(billing.isOpenForRegistration({ ...cls, status: 'draft' }, '2026-10-01'), false);
});

test('fee levels are only "configured" once real tiers are saved', () => {
  assert.equal(billing.normalizeBillingSettings({}).tiersConfigured, false);
  assert.equal(billing.normalizeBillingSettings({
    registrationFeeTiers: [{ id: 'a', label: 'A', amountCents: 5000 }]
  }).tiersConfigured, true);
  assert.equal(billing.normalizeBillingSettings({
    registrationFeeTiers: [{ id: 'a', label: 'A', amountCents: -1 }]
  }).tiersConfigured, false);
});

test('summarizeClass gives cancelled sessions a display label', () => {
  const summary = billing.summarizeClass(makeClass({ cancelledDates: ['2026-10-20'] }));
  assert.deepEqual(summary.cancelledSessions, [{ date: '2026-10-20', label: 'Tue, Oct 20' }]);
});

test('an invalid stored timezone falls back to the default, and an invalid "today" is refused', () => {
  assert.equal(billing.normalizeBillingSettings({ timezone: 'Mars/Phobos' }).timezone, 'America/New_York');
  assert.equal(billing.normalizeBillingSettings({ timezone: 'America/Los_Angeles' }).timezone, 'America/Los_Angeles');
  assert.equal(billing.normalizeBillingSettings({}).timezone, 'America/New_York');
  assert.throws(
    () => billing.getDueLines({ cls: makeClass(), enrollment: makeEnrollment(), todayStr: null }),
    billing.BillingDataError
  );
  assert.throws(
    () => billing.getDueLines({ cls: makeClass(), enrollment: makeEnrollment(), todayStr: 'tomorrow' }),
    billing.BillingDataError
  );
});

test('turning billing back on bills only sessions from that date forward', () => {
  const cls = makeClass({ billing: { frequency: 'per_session', timing: 'arrears' } });
  const lines = billing.getDueLines({
    cls,
    enrollment: makeEnrollment({ billingFrom: '2026-10-27' }),
    todayStr: '2026-12-01',
    billedPeriodKeys: []
  });
  assert.deepEqual(lines.map((line) => line.periodKey.split(':')[1]), [
    '2026-10-27', '2026-10-29', '2026-11-03', '2026-11-05', '2026-11-10', '2026-11-12'
  ]);
});

test('our own data problems are BillingDataError so a sync does not retry them', () => {
  assert.throws(() => billing.buildRequestId('x'.repeat(60), 0), billing.BillingDataError);
  assert.throws(() => billing.buildQuickbooksInvoicePayload({
    invoice: { id: 'i', familyEmail: 'a@b.co', lines: [] }, customerId: '1', itemIds: {}, requestId: 'i-0'
  }), billing.BillingDataError);
});
