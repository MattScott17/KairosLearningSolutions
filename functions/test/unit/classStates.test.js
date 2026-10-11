'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const states = require('../../classStates');

const { ENROLLMENT_EVENTS: E, INVOICE_EVENTS: V } = states;

const seat = { seatAvailable: true, billingEnabled: true, feeState: 'none' };
const noSeat = { ...seat, seatAvailable: false };

// ------------------------------------------------------------ enrollment ---

test('enrollment: ENROLL outcomes by seat, billing and fee state', () => {
  assert.deepEqual(states.transitionEnrollmentStatus(null, E.ENROLL, noSeat),
    { status: 'waitlisted', seatDelta: 0, waitlistDelta: 1 });
  assert.deepEqual(states.transitionEnrollmentStatus(null, E.ENROLL, seat),
    { status: 'pending_payment', seatDelta: 1, waitlistDelta: 0 });
  assert.equal(states.transitionEnrollmentStatus(null, E.ENROLL, { ...seat, billingEnabled: false }).status, 'active');
  assert.equal(states.transitionEnrollmentStatus(null, E.ENROLL, { ...seat, feeState: 'paid' }).status, 'active');
  assert.equal(states.transitionEnrollmentStatus(null, E.ENROLL, { ...seat, feeState: 'waived' }).status, 'active');
  assert.equal(states.transitionEnrollmentStatus(null, E.ENROLL, { ...seat, feeState: 'invoiced' }).status, 'pending_payment');
  assert.equal(states.transitionEnrollmentStatus(null, E.ENROLL, { ...seat, feeState: 'void' }).status, 'pending_payment');
});

test('enrollment: PROMOTE needs a free seat and applies the same fee rule', () => {
  assert.deepEqual(states.transitionEnrollmentStatus('waitlisted', E.PROMOTE, seat),
    { status: 'pending_payment', seatDelta: 1, waitlistDelta: -1 });
  assert.equal(states.transitionEnrollmentStatus('waitlisted', E.PROMOTE, { ...seat, feeState: 'paid' }).status, 'active');
  assert.throws(() => states.transitionEnrollmentStatus('waitlisted', E.PROMOTE, noSeat), states.InvalidTransition);
});

test('enrollment: fee paid, fee waived and override activate only awaiting-fee enrollments', () => {
  for (const event of [E.FEE_PAID, E.FEE_WAIVED, E.OVERRIDE_ACTIVATE]) {
    assert.deepEqual(states.transitionEnrollmentStatus('pending_payment', event, seat),
      { status: 'active', seatDelta: 0, waitlistDelta: 0 });
  }
});

test('enrollment: DROP releases the held seat or waitlist spot', () => {
  assert.deepEqual(states.transitionEnrollmentStatus('active', E.DROP, seat), { status: 'dropped', seatDelta: -1, waitlistDelta: 0 });
  assert.deepEqual(states.transitionEnrollmentStatus('pending_payment', E.DROP, seat), { status: 'dropped', seatDelta: -1, waitlistDelta: 0 });
  assert.deepEqual(states.transitionEnrollmentStatus('waitlisted', E.DROP, seat), { status: 'dropped', seatDelta: 0, waitlistDelta: -1 });
});

test('enrollment: REINSTATE re-applies the seat and fee rules', () => {
  assert.deepEqual(states.transitionEnrollmentStatus('dropped', E.REINSTATE, { ...seat, feeState: 'paid' }),
    { status: 'active', seatDelta: 1, waitlistDelta: 0 });
  assert.deepEqual(states.transitionEnrollmentStatus('dropped', E.REINSTATE, noSeat),
    { status: 'waitlisted', seatDelta: 0, waitlistDelta: 1 });
});

test('enrollment: turning billing on/off moves an active/awaiting-fee student correctly', () => {
  assert.equal(states.transitionEnrollmentStatus('active', E.BILLING_ENABLED, seat).status, 'pending_payment');
  assert.equal(states.transitionEnrollmentStatus('active', E.BILLING_ENABLED, { ...seat, feeState: 'paid' }).status, 'active');
  assert.equal(states.transitionEnrollmentStatus('pending_payment', E.BILLING_DISABLED, seat).status, 'active');
  assert.equal(states.transitionEnrollmentStatus('waitlisted', E.BILLING_ENABLED, seat).status, 'waitlisted');
  assert.equal(states.transitionEnrollmentStatus('dropped', E.BILLING_DISABLED, seat).status, 'dropped');
  assert.deepEqual(states.transitionEnrollmentStatus('active', E.BILLING_ENABLED, seat), { status: 'pending_payment', seatDelta: 0, waitlistDelta: 0 });
});

test('enrollment: every (status, event) pair not listed above is forbidden', () => {
  const allowed = new Set([
    'null:ENROLL',
    'waitlisted:PROMOTE',
    'pending_payment:FEE_PAID', 'pending_payment:FEE_WAIVED', 'pending_payment:OVERRIDE_ACTIVATE',
    'waitlisted:DROP', 'active:DROP', 'pending_payment:DROP',
    'dropped:REINSTATE',
    'active:BILLING_ENABLED', 'pending_payment:BILLING_ENABLED', 'waitlisted:BILLING_ENABLED', 'dropped:BILLING_ENABLED',
    'active:BILLING_DISABLED', 'pending_payment:BILLING_DISABLED', 'waitlisted:BILLING_DISABLED', 'dropped:BILLING_DISABLED'
  ]);
  const statuses = [null, ...states.ENROLLMENT_STATUSES];
  for (const status of statuses) {
    for (const event of Object.values(E)) {
      const key = `${status}:${event}`;
      const call = () => states.transitionEnrollmentStatus(status, event, seat);
      if (allowed.has(key)) {
        assert.doesNotThrow(call, key);
      } else {
        assert.throws(call, states.InvalidTransition, `${key} must be forbidden`);
      }
    }
  }
  assert.throws(() => states.transitionEnrollmentStatus('active', 'EXPLODE', seat), states.InvalidTransition);
});

test('enrollment: seat bookkeeping never goes negative along any chain', () => {
  let seats = 0;
  let waitlist = 0;
  let status = null;
  const apply = (event, ctx) => {
    const next = states.transitionEnrollmentStatus(status, event, ctx);
    seats += next.seatDelta;
    waitlist += next.waitlistDelta;
    status = next.status;
    assert.ok(seats >= 0 && waitlist >= 0);
  };
  apply(E.ENROLL, noSeat); // waitlisted
  apply(E.PROMOTE, seat); // pending_payment
  apply(E.FEE_PAID, seat); // active
  apply(E.DROP, seat); // dropped
  apply(E.REINSTATE, { ...seat, feeState: 'paid' }); // active
  assert.equal(seats, 1);
  assert.equal(waitlist, 0);
});

// --------------------------------------------------------------- invoice ---

test('invoice: the happy path pending → syncing → created → sent → paid', () => {
  let status = 'pending';
  for (const [event, expected] of [
    [V.CLAIM, 'syncing'], [V.QB_CREATED, 'created'], [V.QB_SENT, 'sent'], [V.BALANCE_ZERO, 'paid']
  ]) {
    status = states.transitionInvoiceStatus(status, event).status;
    assert.equal(status, expected);
  }
});

test('invoice: transient and expired claims go back to pending; validation errors fail', () => {
  assert.equal(states.transitionInvoiceStatus('syncing', V.TRANSIENT_ERROR).status, 'pending');
  assert.equal(states.transitionInvoiceStatus('syncing', V.CLAIM_EXPIRED).status, 'pending');
  assert.equal(states.transitionInvoiceStatus('syncing', V.VALIDATION_ERROR).status, 'failed');
});

test('invoice: a failed send keeps the invoice created until attempts run out', () => {
  assert.deepEqual(states.transitionInvoiceStatus('created', V.SEND_FAILED, { sendAttempts: 0 }),
    { status: 'created', generationDelta: 0, sendAttemptsDelta: 1, resetSendAttempts: false });
  assert.equal(states.transitionInvoiceStatus('created', V.SEND_FAILED, { sendAttempts: 3 }).status, 'created');
  assert.equal(states.transitionInvoiceStatus('created', V.SEND_FAILED, { sendAttempts: states.MAX_SEND_ATTEMPTS - 1 }).status, 'failed');
  assert.equal(states.transitionInvoiceStatus('created', V.EMAIL_ALREADY_SENT).status, 'sent');
});

test('invoice: paid and void can be reached from created or sent, never from earlier states', () => {
  for (const from of ['created', 'sent']) {
    assert.equal(states.transitionInvoiceStatus(from, V.BALANCE_ZERO).status, 'paid');
    assert.equal(states.transitionInvoiceStatus(from, V.VOIDED).status, 'void');
    assert.equal(states.transitionInvoiceStatus(from, V.MISSING_IN_QUICKBOOKS).status, 'void');
  }
  for (const from of ['pending', 'syncing', 'failed']) {
    assert.throws(() => states.transitionInvoiceStatus(from, V.BALANCE_ZERO), states.InvalidTransition);
  }
});

test('invoice: staff retry creates a fresh generation only when QuickBooks has no invoice yet', () => {
  assert.deepEqual(states.transitionInvoiceStatus('failed', V.STAFF_RETRY, { hasQuickbooksInvoice: false }),
    { status: 'pending', generationDelta: 1, sendAttemptsDelta: 0, resetSendAttempts: false });
  assert.deepEqual(states.transitionInvoiceStatus('failed', V.STAFF_RETRY, { hasQuickbooksInvoice: true }),
    { status: 'created', generationDelta: 0, sendAttemptsDelta: 0, resetSendAttempts: true });
});

test('invoice: every (status, event) pair not listed is forbidden; paid and void are terminal', () => {
  const allowed = new Set([
    'pending:CLAIM',
    'syncing:CLAIM_EXPIRED', 'syncing:TRANSIENT_ERROR', 'syncing:QB_CREATED', 'syncing:VALIDATION_ERROR',
    'created:QB_SENT', 'created:EMAIL_ALREADY_SENT', 'created:SEND_FAILED',
    'created:SEND_DEFERRED',
    'created:BALANCE_ZERO', 'sent:BALANCE_ZERO',
    'created:VOIDED', 'sent:VOIDED', 'created:MISSING_IN_QUICKBOOKS', 'sent:MISSING_IN_QUICKBOOKS',
    'failed:STAFF_RETRY',
    'pending:SUPERSEDED', 'failed:SUPERSEDED'
  ]);
  for (const status of states.INVOICE_STATUSES) {
    for (const event of Object.values(V)) {
      const key = `${status}:${event}`;
      const call = () => states.transitionInvoiceStatus(status, event, {});
      if (allowed.has(key)) {
        assert.doesNotThrow(call, key);
      } else {
        assert.throws(call, states.InvalidTransition, `${key} must be forbidden`);
      }
    }
  }
  assert.throws(() => states.transitionInvoiceStatus('mystery', V.CLAIM), states.InvalidTransition);
});

// --------------------------------------------------------------- explain ---

test('explainEnrollmentBilling gives a stable code and a plain-English reason', () => {
  const cls = {
    pricing: { model: 'per_session', amountCents: 4000 },
    billing: { frequency: 'weekly', timing: 'advance' }
  };
  const settings = { classBillingEnabled: true };
  const base = { cls, settings, quickbooksConnected: true, fee: { status: 'paid' } };
  const enrollment = { status: 'active', billingEnabled: true };

  const explain = (overrides) => states.explainEnrollmentBilling({ ...base, ...overrides });

  assert.equal(explain({ enrollment: { ...enrollment, status: 'waitlisted' } }).code, 'waitlisted');
  assert.equal(explain({ enrollment: { ...enrollment, status: 'dropped' } }).code, 'dropped');
  assert.equal(explain({ enrollment: { ...enrollment, status: 'dropped', billingSettledAt: 'x' } }).code, 'dropped_settled');
  assert.equal(explain({ enrollment: { ...enrollment, billingEnabled: false } }).code, 'billing_off_student');
  assert.equal(explain({ enrollment, settings: { classBillingEnabled: false } }).code, 'billing_off_studio');
  assert.equal(explain({ enrollment, quickbooksConnected: false }).code, 'quickbooks_disconnected');
  assert.equal(explain({ enrollment: { ...enrollment, status: 'pending_payment' }, fee: { status: 'invoiced' } }).code, 'awaiting_fee');
  const awaiting = { enrollment: { ...enrollment, status: 'pending_payment' }, fee: { status: 'invoiced' } };
  assert.equal(explain({ ...awaiting, feeInvoice: { status: 'sent' } }).code, 'awaiting_fee');
  assert.equal(explain({ ...awaiting, feeInvoice: { status: 'pending' } }).code, 'fee_queued');
  assert.equal(explain({ ...awaiting, feeInvoice: { status: 'failed' } }).code, 'fee_invoice_failed');
  assert.equal(explain({ ...awaiting, feeInvoice: { status: 'created' } }).code, 'fee_invoice_held');
  assert.equal(explain({ ...awaiting, feeInvoice: { status: 'sent', feeWaived: true } }).code, 'fee_invoice_held');
  assert.equal(explain({ enrollment: { ...enrollment, status: 'pending_payment' }, fee: null }).code, 'fee_queued');
  assert.equal(explain({ enrollment: { ...enrollment, status: 'pending_payment' }, fee: { status: 'void' } }).code, 'fee_void');

  const ok = explain({ enrollment });
  assert.equal(ok.code, 'billing');
  assert.equal(ok.blocked, false);
  assert.equal(ok.message, 'Registration fee paid · invoiced weekly, in advance');
  assert.equal(explain({ enrollment, fee: { status: 'waived' } }).message, 'Registration fee waived · invoiced weekly, in advance');
});
