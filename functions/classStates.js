'use strict';

// Explicit state machines for enrollments and invoices. Pure functions: no
// Firebase, no clock. Nothing else in the codebase assigns an enrollment or
// invoice status directly — classStore applies the result of these
// transitions (and their seat/audit side effects) in one transaction.

const { describeBilling } = require('./classBilling');

class InvalidTransition extends Error {
  constructor(message) {
    super(message);
    this.name = 'InvalidTransition';
    this.code = 'invalid_transition';
  }
}

// ----------------------------------------------------------- enrollment ---

const ENROLLMENT_STATUSES = ['waitlisted', 'pending_payment', 'active', 'dropped'];

const ENROLLMENT_EVENTS = {
  ENROLL: 'ENROLL',
  PROMOTE: 'PROMOTE',
  FEE_PAID: 'FEE_PAID',
  FEE_WAIVED: 'FEE_WAIVED',
  OVERRIDE_ACTIVATE: 'OVERRIDE_ACTIVATE',
  DROP: 'DROP',
  REINSTATE: 'REINSTATE',
  BILLING_ENABLED: 'BILLING_ENABLED',
  BILLING_DISABLED: 'BILLING_DISABLED'
};

// Seats are held by `active` and `pending_payment`; the waitlist by
// `waitlisted`; `dropped` holds nothing.
const holdsSeat = (status) => status === 'active' || status === 'pending_payment';

const feeAllowsActive = (feeState) => feeState === 'paid' || feeState === 'waived';

// What a student who gets a seat becomes: active when there is nothing to
// pay (billing off, or the fee for the school year is already settled),
// otherwise awaiting the registration fee.
const statusForSeatedStudent = (ctx) => (
  !ctx.billingEnabled || feeAllowsActive(ctx.feeState) ? 'active' : 'pending_payment'
);

const result = (status, seatDelta, waitlistDelta) => ({ status, seatDelta, waitlistDelta });

// current: null for a brand-new enrollment, else one of ENROLLMENT_STATUSES.
// ctx: { seatAvailable: boolean, billingEnabled: boolean,
//        feeState: 'none'|'invoiced'|'paid'|'waived'|'void' }
const transitionEnrollmentStatus = (current, event, ctx = {}) => {
  const fail = () => {
    throw new InvalidTransition(`Cannot apply ${event} to an enrollment that is ${current === null || current === undefined ? 'new' : current}.`);
  };

  switch (event) {
    case ENROLLMENT_EVENTS.ENROLL:
      if (current !== null && current !== undefined) return fail();
      return ctx.seatAvailable
        ? result(statusForSeatedStudent(ctx), 1, 0)
        : result('waitlisted', 0, 1);

    case ENROLLMENT_EVENTS.PROMOTE:
      if (current !== 'waitlisted') return fail();
      if (!ctx.seatAvailable) {
        throw new InvalidTransition('There is no free seat to promote this student into.');
      }
      return result(statusForSeatedStudent(ctx), 1, -1);

    case ENROLLMENT_EVENTS.FEE_PAID:
    case ENROLLMENT_EVENTS.FEE_WAIVED:
    case ENROLLMENT_EVENTS.OVERRIDE_ACTIVATE:
      if (current !== 'pending_payment') return fail();
      return result('active', 0, 0);

    case ENROLLMENT_EVENTS.DROP:
      if (current === 'waitlisted') return result('dropped', 0, -1);
      if (current === 'active' || current === 'pending_payment') return result('dropped', -1, 0);
      return fail();

    case ENROLLMENT_EVENTS.REINSTATE:
      if (current !== 'dropped') return fail();
      return ctx.seatAvailable
        ? result(statusForSeatedStudent(ctx), 1, 0)
        : result('waitlisted', 0, 1);

    // Staff turn invoicing on for a student who was enrolled while it was
    // off: an active student with no settled fee now owes one first.
    case ENROLLMENT_EVENTS.BILLING_ENABLED:
      if (current === 'active') {
        return result(feeAllowsActive(ctx.feeState) ? 'active' : 'pending_payment', 0, 0);
      }
      if (current === 'pending_payment' || current === 'waitlisted' || current === 'dropped') {
        return result(current, 0, 0);
      }
      return fail();

    // Staff turn invoicing off for a student: nothing is owed any more, so
    // an awaiting-fee student is simply enrolled.
    case ENROLLMENT_EVENTS.BILLING_DISABLED:
      if (current === 'pending_payment') return result('active', 0, 0);
      if (current === 'active' || current === 'waitlisted' || current === 'dropped') {
        return result(current, 0, 0);
      }
      return fail();

    default:
      throw new InvalidTransition(`Unknown enrollment event: ${event}`);
  }
};

// -------------------------------------------------------------- invoice ---

const INVOICE_STATUSES = ['pending', 'syncing', 'created', 'sent', 'paid', 'void', 'failed'];

const INVOICE_EVENTS = {
  CLAIM: 'CLAIM',
  CLAIM_EXPIRED: 'CLAIM_EXPIRED',
  QB_CREATED: 'QB_CREATED',
  TRANSIENT_ERROR: 'TRANSIENT_ERROR',
  VALIDATION_ERROR: 'VALIDATION_ERROR',
  QB_SENT: 'QB_SENT',
  EMAIL_ALREADY_SENT: 'EMAIL_ALREADY_SENT',
  SEND_FAILED: 'SEND_FAILED',
  // The email could not be attempted because QuickBooks (or its token) is
  // unavailable. Unlike SEND_FAILED it is not counted against the budget.
  SEND_DEFERRED: 'SEND_DEFERRED',
  BALANCE_ZERO: 'BALANCE_ZERO',
  VOIDED: 'VOIDED',
  MISSING_IN_QUICKBOOKS: 'MISSING_IN_QUICKBOOKS',
  STAFF_RETRY: 'STAFF_RETRY',
  // The fee this invoice was for was settled another way (waived) before it
  // ever reached QuickBooks, so it must not be sent.
  SUPERSEDED: 'SUPERSEDED'
};

const MAX_SEND_ATTEMPTS = 5;

const invoiceResult = (status, extra = {}) => ({
  status,
  generationDelta: 0,
  sendAttemptsDelta: 0,
  resetSendAttempts: false,
  ...extra
});

// ctx: { sendAttempts: number (attempts so far), hasQuickbooksInvoice: boolean }
const transitionInvoiceStatus = (current, event, ctx = {}) => {
  const fail = () => {
    throw new InvalidTransition(`Cannot apply ${event} to an invoice that is ${current}.`);
  };
  if (!INVOICE_STATUSES.includes(current)) {
    throw new InvalidTransition(`Unknown invoice status: ${current}`);
  }

  switch (event) {
    case INVOICE_EVENTS.CLAIM:
      if (current !== 'pending') return fail();
      return invoiceResult('syncing');

    case INVOICE_EVENTS.CLAIM_EXPIRED:
    case INVOICE_EVENTS.TRANSIENT_ERROR:
      if (current !== 'syncing') return fail();
      return invoiceResult('pending');

    case INVOICE_EVENTS.QB_CREATED:
      if (current !== 'syncing') return fail();
      return invoiceResult('created');

    case INVOICE_EVENTS.VALIDATION_ERROR:
      if (current !== 'syncing') return fail();
      return invoiceResult('failed');

    case INVOICE_EVENTS.QB_SENT:
    case INVOICE_EVENTS.EMAIL_ALREADY_SENT:
      if (current !== 'created') return fail();
      return invoiceResult('sent');

    case INVOICE_EVENTS.SEND_FAILED: {
      if (current !== 'created') return fail();
      const attemptsAfter = (ctx.sendAttempts || 0) + 1;
      return attemptsAfter >= MAX_SEND_ATTEMPTS
        ? invoiceResult('failed', { sendAttemptsDelta: 1 })
        : invoiceResult('created', { sendAttemptsDelta: 1 });
    }

    case INVOICE_EVENTS.SEND_DEFERRED:
      if (current !== 'created') return fail();
      return invoiceResult('created');

    case INVOICE_EVENTS.BALANCE_ZERO:
      if (current !== 'created' && current !== 'sent') return fail();
      return invoiceResult('paid');

    case INVOICE_EVENTS.VOIDED:
    case INVOICE_EVENTS.MISSING_IN_QUICKBOOKS:
      if (current !== 'created' && current !== 'sent') return fail();
      return invoiceResult('void');

    case INVOICE_EVENTS.SUPERSEDED:
      if (current !== 'pending' && current !== 'failed') return fail();
      return invoiceResult('void');

    case INVOICE_EVENTS.STAFF_RETRY:
      if (current !== 'failed') return fail();
      // A failure that happened after QuickBooks already created the
      // invoice only needs re-sending; creating again would duplicate it.
      return ctx.hasQuickbooksInvoice
        ? invoiceResult('created', { resetSendAttempts: true })
        : invoiceResult('pending', { generationDelta: 1 });

    default:
      throw new InvalidTransition(`Unknown invoice event: ${event}`);
  }
};

// ------------------------------------------------------------- explain ---

// Plain-English "why is / isn't this student being billed" for the roster.
// code is stable for the UI/tests; message is what staff read.
const explainEnrollmentBilling = ({ cls, enrollment, fee, feeInvoice = null, settings, quickbooksConnected }) => {
  const feeState = fee ? fee.status : 'none';

  if (enrollment.status === 'waitlisted') {
    return { code: 'waitlisted', blocked: true, message: 'On the waitlist — not billed until a seat opens.' };
  }
  if (enrollment.status === 'dropped') {
    if (enrollment.billingSettledAt || !enrollment.billingEnabled) {
      return { code: 'dropped_settled', blocked: false, message: 'Dropped — nothing left to bill.' };
    }
    return { code: 'dropped', blocked: false, message: 'Dropped — sessions up to the drop date are still invoiced when due.' };
  }
  if (!settings || !settings.classBillingEnabled) {
    // Informational, not a problem: invoicing is off by design until the
    // owner turns it on, so this must not read as something to fix.
    return { code: 'billing_off_studio', blocked: false, message: 'Invoicing is turned off, so nothing is being billed.' };
  }
  if (!enrollment.billingEnabled) {
    return { code: 'billing_off_student', blocked: false, message: 'Billing is off for this student.' };
  }
  if (!quickbooksConnected) {
    return { code: 'quickbooks_disconnected', blocked: true, message: 'QuickBooks is not connected, so nothing can be invoiced.' };
  }
  if (enrollment.status === 'pending_payment') {
    if (feeState === 'void') {
      return { code: 'fee_void', blocked: true, message: 'The registration fee invoice was voided — waive the fee or activate this enrollment manually.' };
    }
    if (feeState === 'invoiced') {
      // Say what has really happened to the invoice, not just that a fee exists.
      const status = feeInvoice ? feeInvoice.status : null;
      if (status === 'failed') {
        return { code: 'fee_invoice_failed', blocked: true, message: 'The registration fee invoice could not be sent — see the Invoices tab.' };
      }
      if (status === 'pending' || status === 'syncing') {
        return { code: 'fee_queued', blocked: false, message: 'The registration fee invoice is queued to be sent.' };
      }
      if (status === 'created' || (feeInvoice && (feeInvoice.amountMismatch || feeInvoice.feeWaived))) {
        return { code: 'fee_invoice_held', blocked: true, message: 'The registration fee invoice exists in QuickBooks but has not been emailed — see the Invoices tab.' };
      }
      return { code: 'awaiting_fee', blocked: true, message: 'Waiting on the registration fee — the invoice has been sent.' };
    }
    return { code: 'fee_queued', blocked: true, message: 'The registration fee invoice is queued to be sent.' };
  }
  if (feeState !== 'paid' && feeState !== 'waived') {
    // Enrolled, but tuition is not billed until the year's fee is settled.
    return {
      code: 'fee_not_settled',
      blocked: true,
      message: 'Tuition is not billed until the registration fee is paid or waived.'
    };
  }
  const feeText = feeState === 'waived' ? 'Registration fee waived' : 'Registration fee paid';
  const sentence = describeBilling(cls.pricing, cls.billing);
  return {
    code: 'billing',
    blocked: false,
    message: `${feeText} · ${sentence.charAt(0).toLowerCase()}${sentence.slice(1)}`
  };
};

module.exports = {
  InvalidTransition,
  ENROLLMENT_STATUSES,
  ENROLLMENT_EVENTS,
  INVOICE_STATUSES,
  INVOICE_EVENTS,
  MAX_SEND_ATTEMPTS,
  holdsSeat,
  transitionEnrollmentStatus,
  transitionInvoiceStatus,
  explainEnrollmentBilling
};
