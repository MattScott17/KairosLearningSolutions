'use strict';

// Builds the objects Cloud Functions return to the client. Every money
// amount leaves the server as a money view ({cents, display, input}) and
// every date/schedule/price sentence is pre-formatted, so the client does no
// money arithmetic and never builds a Date from a yyyy-MM-dd string.
//
// Pure: no Firebase, no clock.

const billing = require('./classBilling');
const money = require('./money');
const { sameValue } = require('./shared/merge-edits.mjs');

const classView = (cls) => ({
  id: cls.id,
  name: cls.name,
  description: cls.description || '',
  subject: cls.subject || '',
  gradeMin: cls.gradeMin || null,
  gradeMax: cls.gradeMax || null,
  instructorId: cls.instructorId || null,
  instructorName: cls.instructorName || null,
  roomId: cls.roomId || null,
  schedule: cls.schedule,
  startDate: cls.startDate,
  endDate: cls.endDate,
  cancelledDates: cls.cancelledDates || [],
  capacity: cls.capacity === undefined ? null : cls.capacity,
  status: cls.status,
  term: cls.term || null,
  registrationFeeTier: cls.registrationFeeTier || null,
  pricing: { model: cls.pricing.model, amount: money.moneyView(cls.pricing.amountCents) },
  billing: cls.billing,
  seatsTaken: cls.seatsTaken || 0,
  waitlistCount: cls.waitlistCount || 0,
  isFull: cls.capacity !== null && cls.capacity !== undefined && (cls.seatsTaken || 0) >= cls.capacity,
  billingLocked: Boolean(cls.billingLockedAt),
  summary: billing.summarizeClass(cls)
});

// What the class form edits, and what to call it.
const FORM_FIELDS = {
  name: 'name',
  description: 'description',
  subject: 'subject',
  gradeMin: 'grades',
  gradeMax: 'grades',
  instructorId: 'instructor',
  roomId: 'room',
  schedule: 'days or times',
  startDate: 'start date',
  endDate: 'end date',
  capacity: 'seats',
  status: 'status',
  term: 'term',
  registrationFeeTier: 'registration fee',
  pricing: 'price',
  billing: 'invoicing'
};

// The parts of the form that are saved differently now than in `seen`, the
// class as it looked when the form was opened.
const changedFormFields = (seen, cls) => {
  if (!seen || typeof seen !== 'object') return [];
  const now = classView(cls);
  return [...new Set(Object.keys(FORM_FIELDS).filter((key) => key in seen && !sameValue(seen[key], now[key])).map((key) => FORM_FIELDS[key]))];
};

const enrollmentView = (enrollment, explanation, fee = null, feeInvoice = null) => ({
  id: enrollment.id,
  classId: enrollment.classId,
  className: enrollment.className,
  studentId: enrollment.studentId,
  studentName: enrollment.studentName,
  familyEmail: enrollment.familyEmail,
  status: enrollment.status,
  startDate: enrollment.startDate,
  droppedOn: enrollment.droppedOn || null,
  billingEnabled: Boolean(enrollment.billingEnabled),
  source: enrollment.source,
  activatedReason: enrollment.activatedReason || null,
  createdAt: enrollment.createdAt,
  // The registration-fee invoice this enrollment is waiting on, so staff can
  // resend it from the roster.
  feeStatus: fee ? fee.status : 'none',
  feeInvoiceId: fee ? fee.invoiceId || null : null,
  // What has actually happened to that invoice, so the roster only offers
  // Resend when there is something in QuickBooks to re-send.
  feeInvoiceStatus: feeInvoice ? feeInvoice.status : null,
  feeInvoiceHeld: Boolean(feeInvoice && (feeInvoice.amountMismatch || feeInvoice.feeWaived)),
  explanation: explanation
    ? { code: explanation.code, message: explanation.message, blocked: explanation.blocked }
    : null
});

const lineView = (line) => ({
  lineId: line.lineId,
  description: line.description,
  qty: line.qty,
  unit: money.moneyView(line.unitCents),
  amount: money.moneyView(line.amountCents)
});

const invoiceView = (invoice, { quickbooksAppBaseUrl = null } = {}) => ({
  id: invoice.id,
  kind: invoice.kind,
  familyEmail: invoice.familyEmail,
  status: invoice.status,
  lines: invoice.lines.map(lineView),
  total: money.moneyView(money.sumCents(invoice.lines.map((line) => line.amountCents))),
  quickbooksInvoiceId: invoice.quickbooksInvoiceId || null,
  quickbooksDocNumber: invoice.quickbooksDocNumber || null,
  quickbooksUrl: invoice.quickbooksInvoiceId && quickbooksAppBaseUrl
    ? `${quickbooksAppBaseUrl}/app/invoice?txnId=${encodeURIComponent(invoice.quickbooksInvoiceId)}`
    : null,
  // A void tuition invoice keeps its periods marked billed; staff can
  // release them with "Bill again".
  rebillable: invoice.kind === 'tuition' && invoice.status === 'void' && !invoice.rebilledAt,
  rebilledAt: invoice.rebilledAt || null,
  acknowledgedAt: invoice.acknowledgedAt || null,
  feeWaived: Boolean(invoice.feeWaived),
  qbMayExist: Boolean(invoice.qbMayExist),
  // Work for staff: failed / not-yet-emailed invoices, and voided tuition
  // that nobody has decided about (bill again, or leave void).
  needsAttention: invoice.status === 'failed' || invoice.status === 'created'
    // a fee was waived but its invoice is still open in QuickBooks
    || (invoice.feeWaived && invoice.status !== 'void' && invoice.status !== 'paid')
    || (invoice.kind === 'tuition' && invoice.status === 'void' && !invoice.rebilledAt && !invoice.acknowledgedAt)
    // withdrawn after a create attempt: QuickBooks may still hold it
    || (invoice.status === 'void' && invoice.qbMayExist === true && !invoice.acknowledgedAt),
  payUrl: invoice.payUrl || null,
  lastError: invoice.lastError || null,
  sendAttempts: invoice.sendAttempts || 0,
  amountMismatch: Boolean(invoice.amountMismatch),
  createdAt: invoice.createdAt,
  sentAt: invoice.sentAt || null,
  paidAt: invoice.paidAt || null,
  lastSyncedAt: invoice.lastSyncedAt || null
});

const dryRunView = (run) => ({
  dryRun: Boolean(run.dryRun),
  skipped: run.skipped || null,
  todayStr: run.todayStr,
  // Why the preview may not match a real run: 'billing_disabled' (invoicing
  // is switched off) / 'quickbooks_disconnected'.
  notices: run.notices || [],
  // Students enrolled while invoicing was off are not billed unless staff
  // turn billing on for them individually.
  billingOffEnrollments: run.billingOffEnrollments || 0,
  created: run.created || 0,
  remaining: run.remaining || 0,
  // The grand total of the invoices in this run, so the confirmation can
  // state it without any arithmetic on the client.
  total: money.moneyView(money.sumCents((run.invoices || []).map((item) => item.totalCents))),
  invoices: (run.invoices || []).map((item) => ({
    familyEmail: item.familyEmail,
    invoiceId: item.invoiceId || null,
    requestId: item.requestId || null,
    total: money.moneyView(item.totalCents),
    lines: item.lines.map((line) => ({
      lineId: line.lineId,
      description: line.description,
      qty: line.qty,
      unit: money.moneyView(line.unitCents),
      amount: money.moneyView(line.amountCents)
    }))
  })),
  blocked: (run.blocked || []).map((item) => ({
    enrollmentId: item.enrollmentId,
    studentName: item.studentName,
    className: item.className,
    code: item.code,
    message: item.message
  }))
});

const feeTiersView = (tiers) => tiers.map((tier) => ({
  id: tier.id,
  label: tier.label,
  amount: money.moneyView(tier.amountCents)
}));

const auditView = (event) => ({
  id: event.id,
  at: event.at,
  actor: event.actor,
  type: event.type,
  reason: event.reason || null,
  quickbooksRequestId: event.quickbooksRequestId || null,
  quickbooksInvoiceId: event.quickbooksInvoiceId || null,
  detail: event.detail || {}
});

const REQUEST_REASON_TEXT = {
  awaiting_approval: 'Recognised family — waiting for your approval.',
  unknown_email: 'We don’t have this email on file.',
  unknown_student: 'This name doesn’t match a student on this family.',
  previously_dropped: 'This student was dropped from a class before.',
  class_unavailable: 'A class they asked for isn’t open for registration.'
};

const requestView = (request, { knownStudents = [], classes = [] } = {}) => ({
  id: request.id,
  email: request.email,
  contactName: request.contactName,
  contactPhone: request.contactPhone || '',
  studentName: request.studentName,
  classIds: request.classIds || [],
  classes: classes.map((cls) => ({ id: cls.id, name: cls.name })),
  reason: request.reason,
  reasonText: REQUEST_REASON_TEXT[request.reason] || 'Needs a staff decision.',
  status: request.status,
  createdAt: request.createdAt,
  knownStudents: knownStudents.map((student) => ({ id: student.id, name: student.name }))
});

// The "what will happen" summary shown before staff confirm an enrollment.
// `result` is the store's enrollStudent outcome (a real run or a dry run).
const consequenceView = ({ studentName, cls, result, billingEnabled, schoolYear, tier, familyEmail }) => {
  const lines = [];
  const waitlisted = result.outcome === 'waitlisted' || result.enrollment.status === 'waitlisted';

  if (result.outcome === 'existing') {
    lines.push(`${studentName} is already in this class.`);
  } else if (waitlisted) {
    lines.push('No seat is free, so this student would join the waitlist.');
  } else if (cls.capacity === null || cls.capacity === undefined) {
    lines.push(`${studentName} would be enrolled.`);
  } else {
    lines.push(`${studentName} would take seat ${result.seatsTaken} of ${cls.capacity}.`);
  }

  let invoicesFee = false;
  if (waitlisted) {
    lines.push('Nothing is invoiced until a seat opens.');
  } else if (!billingEnabled) {
    lines.push('Invoicing is turned off — no invoice will be created.');
  } else if (result.feeState === 'paid' || result.feeState === 'waived') {
    lines.push(`The ${schoolYear} registration fee is already ${result.feeState} — no new fee.`);
  } else if (result.feeState === 'invoiced') {
    lines.push(`A ${schoolYear} registration fee invoice is already waiting to be paid.`);
  } else if (result.feeState === 'void') {
    lines.push(`The earlier ${schoolYear} registration fee invoice was voided — waive the fee or activate this enrollment manually.`);
  } else if (tier && tier.amountCents === 0) {
    lines.push(`No registration fee at this fee level — nothing to invoice for the ${schoolYear} registration.`);
  } else if (tier) {
    invoicesFee = true;
    lines.push(`A ${money.formatUsd(tier.amountCents)} registration fee for ${schoolYear} will be invoiced to ${familyEmail}.`);
  } else {
    lines.push('No registration fee level is configured — set one in Settings before invoicing.');
  }

  if (!waitlisted && billingEnabled) {
    const sentence = billing.describeBilling(cls.pricing, cls.billing);
    lines.push(cls.pricing.amountCents === 0
      ? 'This class is free — no tuition will be invoiced.'
      : `Tuition: ${sentence.charAt(0).toLowerCase()}${sentence.slice(1)}.`);
  }

  let primaryLabel = 'Enroll';
  if (waitlisted) primaryLabel = 'Add to waitlist';
  else if (invoicesFee) primaryLabel = 'Enroll & invoice';
  return { lines, primaryLabel };
};

// What an anonymous visitor may see about an open class: nothing about
// capacity numbers, instructors, or who is enrolled.
const publicClassView = (cls, settings) => {
  const tier = billing.resolveFeeTier(cls, settings);
  const summary = billing.summarizeClass(cls);
  return {
    id: cls.id,
    name: cls.name,
    description: cls.description || '',
    subject: cls.subject || '',
    grades: summary.grades,
    schedule: summary.schedule,
    dates: summary.dates,
    price: summary.pricing,
    billing: summary.billing,
    // Never advertise a fee from suggested defaults the owner has not saved.
    registrationFee: tier && settings.tiersConfigured && tier.amountCents > 0 ? money.formatUsd(tier.amountCents) : null,
    isFull: cls.capacity !== null && cls.capacity !== undefined && (cls.seatsTaken || 0) >= cls.capacity
  };
};

module.exports = {
  changedFormFields,
  classView,
  enrollmentView,
  invoiceView,
  dryRunView,
  feeTiersView,
  auditView,
  requestView,
  consequenceView,
  publicClassView
};
