'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const views = require('../../classViews');
const billing = require('../../classBilling');

const cls = {
  id: 'c1',
  name: 'Writing Lab',
  description: 'Essays',
  schedule: { weekdays: [2, 4], startTime: '15:30', endTime: '16:30' },
  startDate: '2026-10-13',
  endDate: '2026-11-12',
  cancelledDates: [],
  capacity: 2,
  seatsTaken: 2,
  waitlistCount: 1,
  status: 'open',
  gradeMin: '3',
  gradeMax: '5',
  instructorId: 'tutor1',
  instructorName: 'Ms. Rivera',
  pricing: { model: 'per_session', amountCents: 4000 },
  billing: { frequency: 'weekly', timing: 'advance' },
  registrationFeeTier: null,
  billingLockedAt: null
};

test('classView carries money views and pre-formatted summaries, not raw arithmetic inputs', () => {
  const view = views.classView(cls);
  assert.deepEqual(view.pricing.amount, { cents: 4000, display: '$40.00', input: '40.00' });
  assert.equal(view.summary.pricing, '$40.00 per session');
  assert.equal(view.summary.seats, '2 of 2 seats');
  assert.equal(view.isFull, true);
  assert.equal(view.billingLocked, false);
});

test('invoiceView derives the total from the lines and exposes only money views', () => {
  const invoice = {
    id: 'i1', kind: 'tuition', familyEmail: 'a@b.co', status: 'sent',
    lines: [
      { lineId: 'l1', description: 'A', qty: 2, unitCents: 4000, amountCents: 8000 },
      { lineId: 'l2', description: 'B', qty: 1, unitCents: 7500, amountCents: 7500 }
    ]
  };
  const view = views.invoiceView(invoice);
  assert.deepEqual(view.total, { cents: 15500, display: '$155.00', input: '155.00' });
  assert.equal(view.lines[0].amount.display, '$80.00');
  assert.equal('totalCents' in view, false);
});

test('dryRunView formats each invoice and keeps blocked reasons', () => {
  const view = views.dryRunView({
    dryRun: true, todayStr: '2026-10-12', created: 0, remaining: 0,
    invoices: [{ familyEmail: 'a@b.co', requestId: 'NEW-0', totalCents: 8000, lines: [{ lineId: 'l', description: 'd', qty: 2, unitCents: 4000, amountCents: 8000 }] }],
    blocked: [{ enrollmentId: 'e', studentName: 'Ava', className: 'W', code: 'fee_not_settled', message: 'Registration fee not paid yet.' }]
  });
  assert.equal(view.invoices[0].total.display, '$80.00');
  assert.equal(view.total.display, '$80.00');
  assert.equal(view.blocked[0].code, 'fee_not_settled');
});

test('publicClassView hides instructors, seat counts and billing internals', () => {
  const settings = billing.normalizeBillingSettings({
    registrationFeeTiers: [
      { id: 'standard', label: 'Standard', amountCents: 7500 },
      { id: 'extended', label: 'Extended', amountCents: 15000 }
    ],
    defaultRegistrationFeeTier: 'standard'
  });
  const view = views.publicClassView(cls, settings);
  assert.equal(view.registrationFee, '$75.00');

  // Suggested defaults the owner never saved are not advertised.
  assert.equal(views.publicClassView(cls, billing.normalizeBillingSettings({})).registrationFee, null);
  assert.equal(view.isFull, true);
  for (const hidden of ['instructorId', 'instructorName', 'seatsTaken', 'waitlistCount', 'capacity', 'billingLockedAt', 'createdBy']) {
    assert.equal(hidden in view, false, `${hidden} must not be exposed publicly`);
  }
  const tiered = views.publicClassView({ ...cls, registrationFeeTier: 'extended' }, settings);
  assert.equal(tiered.registrationFee, '$150.00');
  const gone = views.publicClassView({ ...cls, registrationFeeTier: 'missing' }, settings);
  assert.equal(gone.registrationFee, null);
});

test('normalizeBillingSettings applies defaults and ignores malformed values', () => {
  const defaults = billing.normalizeBillingSettings({});
  assert.equal(defaults.classBillingEnabled, false);
  assert.equal(defaults.schoolYearStartMonth, 8);
  assert.equal(defaults.invoiceLeadDays, 3);
  assert.equal(defaults.defaultRegistrationFeeTier, 'standard');
  assert.equal(defaults.registrationFeeTiers.length, 2);

  const messy = billing.normalizeBillingSettings({
    classBillingEnabled: 'yes',
    registrationFeeTiers: [{ id: 'a', label: 'A', amountCents: 1000 }, { id: 'bad', label: 'B', amountCents: -5 }, null],
    defaultRegistrationFeeTier: 'zzz',
    schoolYearStartMonth: 13,
    invoiceLeadDays: 99
  });
  assert.equal(messy.classBillingEnabled, false);
  assert.deepEqual(messy.registrationFeeTiers, [{ id: 'a', label: 'A', amountCents: 1000 }]);
  assert.equal(messy.defaultRegistrationFeeTier, 'a');
  assert.equal(messy.schoolYearStartMonth, 8);
  assert.equal(messy.invoiceLeadDays, 3);
});

test('consequenceView explains the seat, the fee and the tuition before staff confirm', () => {
  const base = {
    studentName: 'Ava Lee',
    cls: { ...cls, seatsTaken: 0 },
    billingEnabled: true,
    schoolYear: '2026-27',
    tier: { id: 'standard', label: 'Standard', amountCents: 7500 },
    familyEmail: 'parent@example.com'
  };
  const fresh = views.consequenceView({
    ...base, result: { outcome: 'enrolled', feeState: 'none', seatsTaken: 1, enrollment: { status: 'pending_payment' } }
  });
  assert.deepEqual(fresh.lines, [
    'Ava Lee would take seat 1 of 2.',
    'A $75.00 registration fee for 2026-27 will be invoiced to parent@example.com.',
    'Tuition: invoiced weekly, in advance.'
  ]);
  assert.equal(fresh.primaryLabel, 'Enroll & invoice');

  const paid = views.consequenceView({
    ...base, result: { outcome: 'enrolled', feeState: 'paid', seatsTaken: 1, enrollment: { status: 'active' } }
  });
  assert.match(paid.lines[1], /already paid — no new fee/);
  assert.equal(paid.primaryLabel, 'Enroll');

  const waitlist = views.consequenceView({
    ...base, result: { outcome: 'waitlisted', feeState: 'none', seatsTaken: 2, enrollment: { status: 'waitlisted' } }
  });
  assert.equal(waitlist.primaryLabel, 'Add to waitlist');
  assert.match(waitlist.lines[1], /Nothing is invoiced until a seat opens/);

  const off = views.consequenceView({
    ...base, billingEnabled: false, result: { outcome: 'enrolled', feeState: 'none', seatsTaken: 1, enrollment: { status: 'active' } }
  });
  assert.match(off.lines[1], /Invoicing is turned off/);
  assert.equal(off.lines.length, 2);

  const free = views.consequenceView({
    ...base,
    cls: { ...cls, pricing: { model: 'per_session', amountCents: 0 } },
    result: { outcome: 'enrolled', feeState: 'paid', seatsTaken: 1, enrollment: { status: 'active' } }
  });
  assert.match(free.lines[2], /free — no tuition/);

  const noTier = views.consequenceView({
    ...base, tier: null, result: { outcome: 'enrolled', feeState: 'none', seatsTaken: 1, enrollment: { status: 'pending_payment' } }
  });
  assert.match(noTier.lines[1], /No registration fee level is configured/);
});

test('requestView names the reason in plain English and lists the family students', () => {
  const view = views.requestView(
    { id: 'r1', email: 'a@b.co', contactName: 'Pat', studentName: 'Sophie', classIds: ['c1'], reason: 'unknown_student', status: 'new', createdAt: 'x' },
    { knownStudents: [{ id: 'sofie-lee', name: 'Sofie Lee' }], classes: [{ id: 'c1', name: 'Writing Lab' }] }
  );
  assert.equal(view.reasonText, 'This name doesn’t match a student on this family.');
  assert.deepEqual(view.knownStudents, [{ id: 'sofie-lee', name: 'Sofie Lee' }]);
  assert.deepEqual(view.classes, [{ id: 'c1', name: 'Writing Lab' }]);
});

test('enrollmentView exposes the fee invoice so staff can resend it; invoiceView links to QuickBooks', () => {
  const enrollment = {
    id: 'e1', classId: 'c1', className: 'W', studentId: 's', studentName: 'Ava', familyEmail: 'a@b.co',
    status: 'pending_payment', billingEnabled: true, source: 'public', createdAt: 'x'
  };
  const view = views.enrollmentView(enrollment, { code: 'awaiting_fee', message: 'm', blocked: true }, {
    status: 'invoiced', invoiceId: 'inv9'
  });
  assert.equal(view.feeInvoiceId, 'inv9');
  assert.equal(view.feeStatus, 'invoiced');
  assert.equal(views.enrollmentView(enrollment, null).feeInvoiceId, null);

  const invoice = {
    id: 'i1', kind: 'tuition', familyEmail: 'a@b.co', status: 'void', quickbooksInvoiceId: '501',
    lines: [{ lineId: 'l', description: 'd', qty: 1, unitCents: 100, amountCents: 100 }]
  };
  const withLink = views.invoiceView(invoice, { quickbooksAppBaseUrl: 'https://app.qbo.intuit.com' });
  assert.equal(withLink.quickbooksUrl, 'https://app.qbo.intuit.com/app/invoice?txnId=501');
  assert.equal(withLink.rebillable, true);
  assert.equal(views.invoiceView({ ...invoice, rebilledAt: 'x' }).rebillable, false);
  assert.equal(views.invoiceView({ ...invoice, kind: 'registration' }).rebillable, false);
  assert.equal(views.invoiceView(invoice).quickbooksUrl, null);
});
