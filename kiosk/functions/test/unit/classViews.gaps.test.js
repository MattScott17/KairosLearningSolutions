'use strict';

// View behaviours the mutation pass found untested: which invoices need staff
// attention, held-fee flags, QuickBooks links, notices and the consequence
// text staff confirm an enrollment against.

const test = require('node:test');
const assert = require('node:assert/strict');
const views = require('../../classViews');
const billing = require('../../classBilling');

const cls = {
  id: 'c1',
  name: 'Writing Lab',
  schedule: { weekdays: [2, 4], startTime: '15:30', endTime: '16:30' },
  startDate: '2026-10-13',
  endDate: '2026-11-12',
  cancelledDates: [],
  capacity: 5,
  seatsTaken: 1,
  waitlistCount: 0,
  status: 'open',
  pricing: { model: 'per_session', amountCents: 4000 },
  billing: { frequency: 'weekly', timing: 'advance' },
  registrationFeeTier: null
};

const invoice = (overrides = {}) => ({
  id: 'i1',
  kind: 'registration',
  familyEmail: 'fam@example.com',
  status: 'sent',
  lines: [{ lineId: 'l1', description: 'Fee', qty: 1, unitCents: 7500, amountCents: 7500 }],
  createdAt: '2026-10-12T00:00:00.000Z',
  ...overrides
});

test('needsAttention: created invoices, held fee invoices and undecided voids need staff; handled ones do not', () => {
  const attention = (overrides) => views.invoiceView(invoice(overrides)).needsAttention;
  assert.equal(attention({ status: 'failed' }), true);
  assert.equal(attention({ status: 'created' }), true);
  assert.equal(attention({ status: 'sent' }), false);

  assert.equal(attention({ status: 'sent', feeWaived: true }), true);
  assert.equal(attention({ status: 'void', feeWaived: true }), false);
  assert.equal(attention({ status: 'paid', feeWaived: true }), false);

  assert.equal(attention({ kind: 'tuition', status: 'void' }), true);
  assert.equal(attention({ kind: 'tuition', status: 'void', acknowledgedAt: '2026-10-13T00:00:00.000Z' }), false);
  assert.equal(attention({ kind: 'tuition', status: 'void', rebilledAt: '2026-10-13T00:00:00.000Z' }), false);

  assert.equal(attention({ status: 'void', qbMayExist: true }), true);
  assert.equal(attention({ status: 'void', qbMayExist: true, acknowledgedAt: '2026-10-13T00:00:00.000Z' }), false);
});

test('invoiceView encodes the QuickBooks id into the link', () => {
  const view = views.invoiceView(invoice({ quickbooksInvoiceId: 'a b&c' }), { quickbooksAppBaseUrl: 'https://qbo.test' });
  assert.equal(view.quickbooksUrl, 'https://qbo.test/app/invoice?txnId=a%20b%26c');
});

test('enrollmentView: no fee reads as "none", and a held fee invoice is flagged for either reason', () => {
  const enrollment = {
    id: 'e1', classId: 'c1', className: 'Writing Lab', studentId: 's1', studentName: 'Ava', familyEmail: 'f@x.co',
    status: 'pending_payment', startDate: '2026-10-13', billingEnabled: true, source: 'admin'
  };
  assert.equal(views.enrollmentView(enrollment, null).feeStatus, 'none');
  const fee = { status: 'invoiced', invoiceId: 'i1' };
  assert.equal(views.enrollmentView(enrollment, null, fee, { status: 'sent' }).feeInvoiceHeld, false);
  assert.equal(views.enrollmentView(enrollment, null, fee, { status: 'sent', amountMismatch: true }).feeInvoiceHeld, true);
  assert.equal(views.enrollmentView(enrollment, null, fee, { status: 'sent', feeWaived: true }).feeInvoiceHeld, true);
});

test('dryRunView passes the count of students with billing off', () => {
  assert.equal(views.dryRunView({ billingOffEnrollments: 3, invoices: [], blocked: [] }).billingOffEnrollments, 3);
  assert.equal(views.dryRunView({ invoices: [], blocked: [] }).billingOffEnrollments, 0);
});

test('requestView falls back to a generic reason text', () => {
  const view = views.requestView({ id: 'r1', email: 'a@b.co', studentName: 'Ava', reason: 'something_new', status: 'new' });
  assert.equal(view.reasonText, 'Needs a staff decision.');
});

test('consequenceView: an invoiced fee, a free level and a reinstated waitlisted student read correctly', () => {
  const base = { studentName: 'Ava', cls, billingEnabled: true, schoolYear: '2026-27', familyEmail: 'f@x.co' };
  const enrolled = { outcome: 'enrolled', enrollment: { status: 'pending_payment' }, seatsTaken: 2 };

  const invoiced = views.consequenceView({ ...base, result: { ...enrolled, feeState: 'invoiced' }, tier: null });
  assert.ok(invoiced.lines.some((line) => /already waiting to be paid/.test(line)));
  assert.equal(invoiced.primaryLabel, 'Enroll');

  const voided = views.consequenceView({ ...base, result: { ...enrolled, feeState: 'void' }, tier: null });
  assert.ok(voided.lines.some((line) => /was voided/.test(line)));

  const free = views.consequenceView({
    ...base, result: { ...enrolled, feeState: 'none' }, tier: { id: 'free', amountCents: 0 }
  });
  assert.ok(free.lines.some((line) => /No registration fee at this fee level/.test(line)));
  assert.equal(free.primaryLabel, 'Enroll');
  assert.ok(!free.lines.some((line) => /\$0\.00/.test(line)));

  const reinstated = views.consequenceView({
    ...base,
    result: { outcome: 'reinstated', enrollment: { status: 'waitlisted' }, feeState: 'none' },
    tier: { id: 'standard', amountCents: 7500 }
  });
  assert.ok(reinstated.lines.some((line) => /join the waitlist/.test(line)));
  assert.equal(reinstated.primaryLabel, 'Add to waitlist');
});

test('publicClassView never advertises a free level as a fee', () => {
  const settings = billing.normalizeBillingSettings({
    registrationFeeTiers: [{ id: 'free', label: 'Free', amountCents: 0 }, { id: 'standard', label: 'Standard', amountCents: 7500 }],
    defaultRegistrationFeeTier: 'free'
  });
  assert.equal(views.publicClassView(cls, settings).registrationFee, null);
  assert.equal(views.publicClassView({ ...cls, registrationFeeTier: 'standard' }, settings).registrationFee, '$75.00');
});
