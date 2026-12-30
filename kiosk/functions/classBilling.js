'use strict';

// Pure class-billing logic: school years, scheduled sessions, billing
// periods, proration, due invoice lines, class input validation, display
// summaries and the QuickBooks invoice payload.
//
// Rules this module follows (they are the point of splitting it out):
//   - No Firebase, no I/O, no clock. "Today" and every date are parameters.
//   - Dates are local calendar dates as 'yyyy-MM-dd' strings. All date
//     arithmetic happens on date-only values in UTC, so DST can never shift a
//     period boundary.
//   - Money is integer cents and only goes through ./money.

const { DateTime } = require('luxon');
const money = require('./money');

const LOCALE = 'en-US';
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const TIME_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$/;
const MAX_CLASS_SPAN_DAYS = 400;
const MAX_SESSIONS = 400;

const PRICING_MODELS = ['flat', 'per_session', 'monthly'];
const BILLING_TIMINGS = ['advance', 'arrears'];
const PER_SESSION_FREQUENCIES = ['per_session', 'weekly', 'biweekly'];
const CLASS_STATUSES = ['draft', 'open', 'closed', 'archived'];

const DEFAULT_LEAD_DAYS = 3;
const DEFAULT_SCHOOL_YEAR_START_MONTH = 8;

const REGISTRATION_PERIOD_KEY = 'registration';

// Our own data is inconsistent (a missing item id, an invoice line whose
// quantity × unit is not its amount). Retrying cannot fix it, so the sync
// treats it as a permanent failure instead of spending retries on it.
class BillingDataError extends Error {
  constructor(message) {
    super(message);
    this.name = 'BillingDataError';
  }
}

const WEEKDAY_SHORT = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

// ---------------------------------------------------------------- dates ---

const isDateString = (value) => (
  typeof value === 'string' && DATE_PATTERN.test(value) && DateTime.fromISO(value, { zone: 'utc' }).isValid
);

const toDate = (dateStr) => DateTime.fromISO(dateStr, { zone: 'utc' });
const addDays = (dateStr, days) => toDate(dateStr).plus({ days }).toISODate();
const diffDays = (laterStr, earlierStr) => Math.round(toDate(laterStr).diff(toDate(earlierStr), 'days').days);
const formatDate = (dateStr, pattern) => toDate(dateStr).setLocale(LOCALE).toFormat(pattern);

const weekStartOf = (dateStr) => {
  const date = toDate(dateStr);
  return date.minus({ days: date.weekday - 1 }).toISODate();
};

const getSchoolYearKey = (classStartDate, startMonth = DEFAULT_SCHOOL_YEAR_START_MONTH) => {
  if (!isDateString(classStartDate)) {
    throw new Error('classStartDate must be a yyyy-MM-dd date.');
  }
  if (!Number.isInteger(startMonth) || startMonth < 1 || startMonth > 12) {
    throw new Error('startMonth must be 1-12.');
  }
  const date = toDate(classStartDate);
  const firstYear = date.month >= startMonth ? date.year : date.year - 1;
  return `${firstYear}-${String((firstYear + 1) % 100).padStart(2, '0')}`;
};

const getRegistrationFeeKey = (studentId, schoolYear) => `${studentId}__${schoolYear}`;

// The inverse of getRegistrationFeeKey. Student ids are slugs of a typed
// name and may themselves contain "__", so split on the LAST separator.
const parseRegistrationFeeKey = (feeKey) => {
  const index = String(feeKey).lastIndexOf('__');
  if (index <= 0) return null;
  return { studentId: feeKey.slice(0, index), schoolYear: feeKey.slice(index + 2) };
};

// 1 (Monday) … 7 (Sunday) for a yyyy-MM-dd date.
const isoWeekday = (dateStr) => toDate(dateStr).weekday;

// A class a visitor may register for today: open, and not already over.
const isOpenForRegistration = (cls, todayStr) => cls.status === 'open' && cls.endDate >= todayStr;

// ------------------------------------------------------------- sessions ---

// Every scheduled, non-cancelled class date inside the class range (and
// inside `range` when given), ascending.
const getScheduledSessions = (cls, range = null) => {
  const { schedule, startDate, endDate } = cls;
  const cancelled = new Set(cls.cancelledDates || []);
  const weekdays = new Set((schedule && schedule.weekdays) || []);
  const from = range && range.start && range.start > startDate ? range.start : startDate;
  const to = range && range.end && range.end < endDate ? range.end : endDate;
  if (from > to) return [];
  if (diffDays(to, from) > MAX_CLASS_SPAN_DAYS * 2) {
    throw new Error('Class date range is too long.');
  }

  const sessions = [];
  let cursor = toDate(from);
  const last = toDate(to);
  while (cursor <= last) {
    const dateStr = cursor.toISODate();
    if (weekdays.has(cursor.weekday) && !cancelled.has(dateStr)) {
      sessions.push(dateStr);
    }
    cursor = cursor.plus({ days: 1 });
  }
  return sessions;
};

// -------------------------------------------------------------- periods ---

// The billing periods of a class, derived only from the class document.
// `billOn` is the local date on/after which the period may be invoiced, or
// null meaning "as soon as the enrollment is active" (flat price, in advance).
// Periods that contain no scheduled session are omitted.
const getBillablePeriods = (cls, { leadDays = DEFAULT_LEAD_DAYS } = {}) => {
  const { pricing, billing } = cls;
  const sessions = getScheduledSessions(cls);
  const timing = billing.timing;

  if (pricing.model === 'flat') {
    if (sessions.length === 0) return [];
    return [{
      periodKey: `once:${cls.startDate}:${cls.endDate}`,
      periodStart: cls.startDate,
      periodEnd: cls.endDate,
      billOn: timing === 'advance' ? null : addDays(cls.endDate, 1),
      sessionDates: sessions
    }];
  }

  const frequency = pricing.model === 'monthly' ? 'monthly' : billing.frequency;

  if (frequency === 'per_session') {
    return sessions.map((dateStr) => ({
      periodKey: `per_session:${dateStr}:${dateStr}`,
      periodStart: dateStr,
      periodEnd: dateStr,
      billOn: timing === 'advance' ? addDays(dateStr, -leadDays) : addDays(dateStr, 1),
      sessionDates: [dateStr]
    }));
  }

  const anchorWeek = weekStartOf(cls.startDate);
  const bucketFor = (dateStr) => {
    if (frequency === 'weekly') {
      const start = weekStartOf(dateStr);
      return { start, end: addDays(start, 6) };
    }
    if (frequency === 'biweekly') {
      const offset = diffDays(weekStartOf(dateStr), anchorWeek);
      const start = addDays(anchorWeek, Math.floor(offset / 14) * 14);
      return { start, end: addDays(start, 13) };
    }
    if (frequency === 'monthly') {
      const date = toDate(dateStr);
      return { start: date.startOf('month').toISODate(), end: date.endOf('month').toISODate() };
    }
    throw new Error(`Unknown billing frequency: ${frequency}`);
  };

  const buckets = new Map();
  for (const dateStr of sessions) {
    const { start, end } = bucketFor(dateStr);
    const key = `${frequency}:${start}:${end}`;
    if (!buckets.has(key)) {
      buckets.set(key, { periodKey: key, periodStart: start, periodEnd: end, sessionDates: [] });
    }
    buckets.get(key).sessionDates.push(dateStr);
  }

  return Array.from(buckets.values())
    .sort((a, b) => (a.periodStart < b.periodStart ? -1 : 1))
    .map((period) => ({
      ...period,
      billOn: timing === 'advance' ? period.periodStart : addDays(period.periodEnd, 1)
    }));
};

// Which period (key) a given class date belongs to, ignoring whether that
// date is currently cancelled — used to refuse cancelling a date inside an
// already-billed period.
const getPeriodKeyForDate = (cls, dateStr) => {
  const withDateActive = {
    ...cls,
    cancelledDates: (cls.cancelledDates || []).filter((d) => d !== dateStr)
  };
  const periods = getBillablePeriods(withDateActive);
  const found = periods.find((period) => period.sessionDates.includes(dateStr));
  return found ? found.periodKey : null;
};

// -------------------------------------------------------------- pricing ---

const periodLabel = (cls, period, sessionCount, total) => {
  const model = cls.pricing.model;
  if (model === 'flat') return 'Full class';
  const frequency = model === 'monthly' ? 'monthly' : cls.billing.frequency;
  let label;
  if (frequency === 'per_session') {
    label = formatDate(period.periodStart, 'LLL d');
  } else if (frequency === 'monthly') {
    label = formatDate(period.periodStart, 'LLLL yyyy');
  } else {
    const sameMonth = period.periodStart.slice(0, 7) === period.periodEnd.slice(0, 7);
    label = sameMonth
      ? `${formatDate(period.periodStart, 'LLL d')}–${formatDate(period.periodEnd, 'd')}`
      : `${formatDate(period.periodStart, 'LLL d')} – ${formatDate(period.periodEnd, 'LLL d')}`;
  }
  if (model === 'monthly' && sessionCount !== total) {
    label += `, ${sessionCount} of ${total} sessions`;
  } else if (model === 'per_session' && frequency !== 'per_session') {
    label += `, ${sessionCount} ${sessionCount === 1 ? 'session' : 'sessions'}`;
  }
  return label;
};

// What one enrollment owes for one period, or null when nothing is owed.
// `enrollment.startDate` is the first date billed; `droppedOn` (if any) is
// the last date billed, inclusive.
const priceEnrollmentPeriod = ({ cls, enrollment, period }) => {
  const { model, amountCents } = cls.pricing;
  if (amountCents === 0) return null;

  if (model === 'flat') {
    // A dropped enrollment is never newly billed for a flat price.
    if (enrollment.droppedOn) return null;
    return {
      qty: 1,
      unitCents: amountCents,
      amountCents,
      sessionCount: period.sessionDates.length,
      label: periodLabel(cls, period, period.sessionDates.length, period.sessionDates.length)
    };
  }

  // Sessions this enrollment is billed for: from the original start date,
  // up to the drop date if currently dropped, and never within a gap — a
  // stretch between a drop and a later reinstatement.
  // `billingFrom` is set when staff turn billing back ON for a student, so
  // sessions held while it was off are never invoiced retroactively.
  const firstBillable = enrollment.billingFrom && enrollment.billingFrom > enrollment.startDate
    ? enrollment.billingFrom
    : enrollment.startDate;
  const gaps = enrollment.gaps || [];
  const eligible = period.sessionDates.filter((dateStr) => (
    dateStr >= firstBillable
    && (!enrollment.droppedOn || dateStr <= enrollment.droppedOn)
    && !gaps.some((gap) => dateStr >= gap.from && dateStr <= gap.to)
  ));
  if (eligible.length === 0) return null;

  if (model === 'per_session') {
    return {
      qty: eligible.length,
      unitCents: amountCents,
      amountCents: money.multiplyCents(amountCents, eligible.length),
      sessionCount: eligible.length,
      label: periodLabel(cls, period, eligible.length, period.sessionDates.length)
    };
  }

  // monthly: the price buys a whole calendar month of classes. When the class
  // itself starts or ends mid-month, the days outside its dates still count
  // in the total, so everyone pays only for the classes held.
  const total = getScheduledSessions({
    ...cls, startDate: period.periodStart, endDate: period.periodEnd
  }).length;
  const prorated = eligible.length === total
    ? amountCents
    : money.prorateCents(amountCents, eligible.length, total);
  if (prorated === 0) return null;
  return {
    qty: 1,
    unitCents: prorated,
    amountCents: prorated,
    sessionCount: eligible.length,
    label: periodLabel(cls, period, eligible.length, total)
  };
};

const makeLineId = (enrollmentId, periodKey) => `${enrollmentId}:${periodKey}`;

// The invoice lines an enrollment owes right now: due (billOn reached), not
// already billed, and priced > 0. Pure: callers pass the enrollment's
// already-billed period keys and today's date.
const getDueLines = ({ cls, enrollment, todayStr, billedPeriodKeys = [], leadDays = DEFAULT_LEAD_DAYS }) => {
  // A missing/invalid "today" would make every future period look due.
  if (!isDateString(todayStr)) {
    throw new BillingDataError('Today’s date is not a valid yyyy-MM-dd date.');
  }
  if (!enrollment.billingEnabled) return [];
  if (enrollment.status !== 'active' && enrollment.status !== 'dropped') return [];

  const billed = new Set(billedPeriodKeys);
  const lines = [];
  for (const period of getBillablePeriods(cls, { leadDays })) {
    if (billed.has(period.periodKey)) continue;
    if (period.billOn !== null && period.billOn > todayStr) continue;
    const priced = priceEnrollmentPeriod({ cls, enrollment, period });
    if (!priced) continue;
    lines.push({
      lineId: makeLineId(enrollment.id, period.periodKey),
      enrollmentId: enrollment.id,
      classId: enrollment.classId,
      periodKey: period.periodKey,
      description: `${safeLabel(cls.name, 100)} — ${safeLabel(enrollment.studentName)} (${priced.label})`,
      qty: priced.qty,
      unitCents: priced.unitCents,
      amountCents: priced.amountCents,
      billOn: period.billOn
    });
  }
  return lines;
};

// True while an enrollment still has anything earned-but-unbilled, whether
// or not it is due yet. Used to decide when a dropped enrollment is settled.
const hasRemainingBillable = ({ cls, enrollment, billedPeriodKeys = [], leadDays = DEFAULT_LEAD_DAYS }) => {
  if (!enrollment.billingEnabled) return false;
  const billed = new Set(billedPeriodKeys);
  return getBillablePeriods(cls, { leadDays }).some((period) => (
    !billed.has(period.periodKey) && priceEnrollmentPeriod({ cls, enrollment, period }) !== null
  ));
};

// Text that ends up on an emailed invoice: one line, no control characters,
// bounded — whatever the stored name/class title holds.
const safeLabel = (text, max = 80) => String(text || '')
  // eslint-disable-next-line no-control-regex
  .replace(/[\u0000-\u001f\u007f]+/g, ' ')
  .replace(/\s+/g, ' ')
  .trim()
  .slice(0, max);

const buildRegistrationFeeLine = ({ feeKey, schoolYear, studentName, amountCents }) => ({
  lineId: `fee:${feeKey}`,
  enrollmentId: null,
  classId: null,
  periodKey: REGISTRATION_PERIOD_KEY,
  description: `Registration fee ${schoolYear} — ${safeLabel(studentName)}`,
  qty: 1,
  unitCents: money.assertCents(amountCents, 'Registration fee'),
  amountCents
});

// ------------------------------------------------------------ settings ---

const DEFAULT_FEE_TIERS = [
  { id: 'standard', label: 'Standard', amountCents: 7500 },
  { id: 'extended', label: 'Extended', amountCents: 15000 }
];

const DEFAULT_TIMEZONE = 'America/New_York';
const isValidTimezone = (value) => (
  typeof value === 'string' && value.length > 0 && DateTime.now().setZone(value).isValid
);

// The class-billing view of settings/appSettings, with defaults applied and
// anything malformed ignored (the stored doc is validated on write, but old
// or hand-edited docs must not crash a billing run).
const normalizeBillingSettings = (raw = {}) => {
  const tiers = Array.isArray(raw.registrationFeeTiers)
    ? raw.registrationFeeTiers.filter((tier) => (
      tier && typeof tier.id === 'string' && tier.id
      && typeof tier.label === 'string'
      && Number.isSafeInteger(tier.amountCents) && tier.amountCents >= 0
    ))
    : [];
  const registrationFeeTiers = tiers.length > 0 ? tiers : DEFAULT_FEE_TIERS;
  const defaultTier = registrationFeeTiers.some((tier) => tier.id === raw.defaultRegistrationFeeTier)
    ? raw.defaultRegistrationFeeTier
    : registrationFeeTiers[0].id;
  const startMonth = Number.isInteger(raw.schoolYearStartMonth) && raw.schoolYearStartMonth >= 1 && raw.schoolYearStartMonth <= 12
    ? raw.schoolYearStartMonth
    : DEFAULT_SCHOOL_YEAR_START_MONTH;
  const leadDays = Number.isInteger(raw.invoiceLeadDays) && raw.invoiceLeadDays >= 0 && raw.invoiceLeadDays <= 14
    ? raw.invoiceLeadDays
    : DEFAULT_LEAD_DAYS;
  return {
    classBillingEnabled: raw.classBillingEnabled === true,
    // False when the fee levels shown are only the suggested defaults, i.e.
    // the owner has not saved any. Fees are never invoiced from defaults.
    tiersConfigured: tiers.length > 0,
    registrationFeeTiers,
    defaultRegistrationFeeTier: defaultTier,
    schoolYearStartMonth: startMonth,
    invoiceLeadDays: leadDays,
    timezone: isValidTimezone(raw.timezone) ? raw.timezone : DEFAULT_TIMEZONE
  };
};

// The fee tier a class charges: its own override, else the studio default.
// Returns null when the configured tier no longer exists.
const resolveFeeTier = (cls, settings) => {
  const wanted = cls.registrationFeeTier || settings.defaultRegistrationFeeTier;
  return settings.registrationFeeTiers.find((tier) => tier.id === wanted) || null;
};

// ----------------------------------------------------- QuickBooks payload ---

// What a fee record means for a NEW enrollment: a fee the system waived only
// because a class's level was free does not settle a class that charges one.
const effectiveFeeState = (fee) => {
  if (!fee) return 'none';
  if (fee.status === 'waived' && fee.automatic === true) return 'none';
  return fee.status;
};

const REQUEST_ID_MAX = 50;

const buildRequestId = (invoiceId, generation = 0) => {
  const requestId = `${invoiceId}-${generation}`;
  if (requestId.length > REQUEST_ID_MAX || !/^[A-Za-z0-9_-]+$/.test(requestId)) {
    throw new BillingDataError('Invoice request id is invalid or too long.');
  }
  return requestId;
};

// The single builder for the QuickBooks invoice body. Used by the real run,
// the dry run and tests — one code path.
const buildQuickbooksInvoicePayload = ({ invoice, customerId, itemIds, requestId }) => {
  if (!invoice || !Array.isArray(invoice.lines) || invoice.lines.length === 0) {
    throw new BillingDataError('An invoice needs at least one line.');
  }
  const lines = invoice.lines.map((line) => {
    const itemId = line.periodKey === REGISTRATION_PERIOD_KEY ? itemIds.registration : itemIds.tuition;
    if (!itemId) {
      throw new BillingDataError('QuickBooks item ids are not configured.');
    }
    if (money.multiplyCents(line.unitCents, line.qty) !== line.amountCents) {
      throw new BillingDataError(`Invoice line ${line.lineId} is inconsistent (qty × unit ≠ amount).`);
    }
    return {
      Amount: money.centsToDollarsNumber(line.amountCents),
      DetailType: 'SalesItemLineDetail',
      Description: line.description,
      SalesItemLineDetail: {
        ItemRef: { value: String(itemId) },
        Qty: line.qty,
        UnitPrice: money.centsToDollarsNumber(line.unitCents)
      }
    };
  });

  // QuickBooks accepts at most 100 characters for BillEmail and silently
  // skips sending to an address it dislikes — so refuse up front.
  if (String(invoice.familyEmail || '').length > 100) {
    throw new BillingDataError('The family email address is longer than QuickBooks allows (100 characters).');
  }

  return {
    requestId,
    totalCents: money.sumCents(invoice.lines.map((line) => line.amountCents)),
    body: {
      CustomerRef: { value: String(customerId) },
      BillEmail: { Address: invoice.familyEmail },
      AllowOnlineCreditCardPayment: true,
      AllowOnlineACHPayment: true,
      PrivateNote: `kairos-invoice:${invoice.id}`,
      Line: lines
    }
  };
};

// ------------------------------------------------------- student names ---

const normalizeStudentName = (name) => String(name || '')
  .normalize('NFKD')
  .replace(/[̀-ͯ]/g, '')
  .toLowerCase()
  .replace(/['’`.]/g, '')
  .replace(/[^a-z0-9\s-]/g, ' ')
  .replace(/\s+/g, ' ')
  .trim();

// Exact match on normalized names only — deliberately no fuzzy matching, so
// a typo goes to staff instead of silently enrolling the wrong child.
const recognizeStudentForFamily = (typedName, knownStudents) => {
  const wanted = normalizeStudentName(typedName);
  if (!wanted) return null;
  const match = (knownStudents || []).find((student) => normalizeStudentName(student.name) === wanted);
  return match || null;
};

// ----------------------------------------------------------- validation ---

const addError = (errors, field, message) => {
  if (!errors[field]) errors[field] = message;
};

const clean = (value) => (typeof value === 'string' ? value.trim() : '');

// Validates and normalizes a class payload from the client. Returns
// { value } on success or { errors } (field -> message). Money comes in as
// a plain string at pricing.amount.
const validateClassInput = (input, { allowedSubjects = [], roomIds = [], gradeLevels = [], tierIds = [] } = {}) => {
  const errors = {};
  const raw = input || {};

  const name = clean(raw.name);
  if (!name) addError(errors, 'name', 'Enter a class name.');
  else if (name.length > 100) addError(errors, 'name', 'Class name must be 100 characters or fewer.');
  else if (name.includes('/')) addError(errors, 'name', 'Class name cannot contain "/".');

  const description = clean(raw.description);
  if (description.length > 2000) addError(errors, 'description', 'Description must be 2,000 characters or fewer.');

  const subject = clean(raw.subject);
  if (subject && !allowedSubjects.includes(subject)) addError(errors, 'subject', 'Choose a subject from the list.');

  const gradeMin = clean(raw.gradeMin) || null;
  const gradeMax = clean(raw.gradeMax) || null;
  if (gradeMin && !gradeLevels.includes(gradeMin)) addError(errors, 'gradeMin', 'Choose a grade from the list.');
  if (gradeMax && !gradeLevels.includes(gradeMax)) addError(errors, 'gradeMax', 'Choose a grade from the list.');
  if (gradeMin && gradeMax && gradeLevels.includes(gradeMin) && gradeLevels.includes(gradeMax)
    && gradeLevels.indexOf(gradeMin) > gradeLevels.indexOf(gradeMax)) {
    addError(errors, 'gradeMax', 'The last grade must be the same as or after the first grade.');
  }

  const instructorId = clean(raw.instructorId) || null;
  if (instructorId && instructorId.length > 128) addError(errors, 'instructorId', 'Choose an instructor from the list.');

  const roomId = clean(raw.roomId) || null;
  if (roomId && !roomIds.includes(roomId)) addError(errors, 'roomId', 'Choose a room from the list.');

  const schedule = raw.schedule || {};
  const weekdays = Array.isArray(schedule.weekdays) ? schedule.weekdays : [];
  const uniqueWeekdays = Array.from(new Set(weekdays));
  if (uniqueWeekdays.length === 0) {
    addError(errors, 'schedule.weekdays', 'Choose at least one meeting day.');
  } else if (!uniqueWeekdays.every((day) => Number.isInteger(day) && day >= 1 && day <= 7)) {
    addError(errors, 'schedule.weekdays', 'Meeting days are invalid.');
  }
  const startTime = clean(schedule.startTime);
  const endTime = clean(schedule.endTime);
  if (!TIME_PATTERN.test(startTime)) addError(errors, 'schedule.startTime', 'Enter a start time.');
  if (!TIME_PATTERN.test(endTime)) addError(errors, 'schedule.endTime', 'Enter an end time.');
  if (TIME_PATTERN.test(startTime) && TIME_PATTERN.test(endTime) && endTime <= startTime) {
    addError(errors, 'schedule.endTime', 'The end time must be after the start time.');
  }

  const startDate = clean(raw.startDate);
  const endDate = clean(raw.endDate);
  if (!isDateString(startDate)) addError(errors, 'startDate', 'Enter a first class date.');
  if (!isDateString(endDate)) addError(errors, 'endDate', 'Enter a last class date.');
  if (isDateString(startDate) && isDateString(endDate)) {
    if (endDate < startDate) addError(errors, 'endDate', 'The last class date must be on or after the first.');
    else if (diffDays(endDate, startDate) > MAX_CLASS_SPAN_DAYS) addError(errors, 'endDate', 'A class can run for at most about 13 months.');
  }

  let capacity = null;
  if (raw.capacity !== null && raw.capacity !== undefined && raw.capacity !== '') {
    const parsed = Number(raw.capacity);
    if (!Number.isInteger(parsed) || parsed < 1 || parsed > 500) {
      addError(errors, 'capacity', 'Seats must be a whole number from 1 to 500, or left blank for unlimited.');
    } else {
      capacity = parsed;
    }
  }

  const status = clean(raw.status) || 'draft';
  if (!CLASS_STATUSES.includes(status)) addError(errors, 'status', 'Choose a valid status.');

  const term = clean(raw.term) || null;
  if (term && term.length > 60) addError(errors, 'term', 'Term must be 60 characters or fewer.');

  const registrationFeeTier = clean(raw.registrationFeeTier) || null;
  if (registrationFeeTier && !tierIds.includes(registrationFeeTier)) {
    addError(errors, 'registrationFeeTier', 'Choose a fee level from the list.');
  }

  const pricingInput = raw.pricing || {};
  const model = clean(pricingInput.model);
  let amountCents = null;
  if (!PRICING_MODELS.includes(model)) {
    addError(errors, 'pricing.model', 'Choose how this class is priced.');
  }
  try {
    amountCents = money.parseDollarsToCents(pricingInput.amount, { label: 'Price' });
  } catch (error) {
    addError(errors, 'pricing.amount', error.message);
  }

  const billingInput = raw.billing || {};
  const timing = clean(billingInput.timing);
  if (!BILLING_TIMINGS.includes(timing)) {
    addError(errors, 'billing.timing', 'Choose when to invoice.');
  }
  let frequency = clean(billingInput.frequency);
  if (model === 'flat') frequency = 'once';
  else if (model === 'monthly') frequency = 'monthly';
  else if (model === 'per_session' && !PER_SESSION_FREQUENCIES.includes(frequency)) {
    addError(errors, 'billing.frequency', 'Choose how often to invoice.');
  }

  if (Object.keys(errors).length === 0) {
    const probe = {
      schedule: { weekdays: uniqueWeekdays, startTime, endTime },
      startDate,
      endDate,
      cancelledDates: []
    };
    if (getScheduledSessions(probe).length === 0) {
      addError(errors, 'schedule.weekdays', 'No class meets on those days between the first and last date.');
    } else if (getScheduledSessions(probe).length > MAX_SESSIONS) {
      addError(errors, 'endDate', 'This class has too many sessions.');
    }
  }

  if (Object.keys(errors).length > 0) return { errors };

  return {
    value: {
      name,
      description,
      subject,
      gradeMin,
      gradeMax,
      instructorId,
      roomId,
      schedule: { weekdays: uniqueWeekdays.sort((a, b) => a - b), startTime, endTime },
      startDate,
      endDate,
      capacity,
      status,
      term,
      registrationFeeTier,
      pricing: { model, amountCents },
      billing: { frequency, timing }
    }
  };
};

// -------------------------------------------------------------- display ---

const formatTime = (hhmm) => {
  const [hours, minutes] = hhmm.split(':').map(Number);
  const suffix = hours >= 12 ? 'pm' : 'am';
  const hour12 = hours % 12 || 12;
  return `${hour12}:${String(minutes).padStart(2, '0')} ${suffix}`;
};

const joinDays = (names) => {
  if (names.length <= 1) return names.join('');
  if (names.length === 2) return `${names[0]} & ${names[1]}`;
  return `${names.slice(0, -1).join(', ')} & ${names[names.length - 1]}`;
};

const describeSchedule = (schedule) => {
  const days = [...schedule.weekdays].sort((a, b) => a - b).map((day) => WEEKDAY_SHORT[day - 1]);
  return `${joinDays(days)} · ${formatTime(schedule.startTime)}–${formatTime(schedule.endTime)}`;
};

const describeDates = (startDate, endDate) => {
  if (startDate === endDate) return formatDate(startDate, 'LLL d, yyyy');
  const sameYear = startDate.slice(0, 4) === endDate.slice(0, 4);
  return sameYear
    ? `${formatDate(startDate, 'LLL d')} – ${formatDate(endDate, 'LLL d, yyyy')}`
    : `${formatDate(startDate, 'LLL d, yyyy')} – ${formatDate(endDate, 'LLL d, yyyy')}`;
};

const describePricing = (pricing) => {
  const price = money.formatUsd(pricing.amountCents);
  if (pricing.model === 'flat') return `${price} for the full class`;
  if (pricing.model === 'per_session') return `${price} per session`;
  return `${price} per month`;
};

const describeBilling = (pricing, billing) => {
  const advance = billing.timing === 'advance';
  if (pricing.model === 'flat') {
    return advance ? 'Invoiced once, when the student enrolls' : 'Invoiced once, after the class ends';
  }
  if (pricing.model === 'monthly') {
    return advance ? 'Invoiced monthly, at the start of each month' : 'Invoiced monthly, at the end of each month';
  }
  if (billing.frequency === 'weekly') {
    return advance ? 'Invoiced weekly, in advance' : 'Invoiced weekly, after the week’s classes';
  }
  if (billing.frequency === 'biweekly') {
    return advance ? 'Invoiced every two weeks, in advance' : 'Invoiced every two weeks, after the classes';
  }
  return advance ? 'Invoiced before each class' : 'Invoiced the morning after each class';
};

const describeGrades = (gradeMin, gradeMax) => {
  if (gradeMin && gradeMax) return gradeMin === gradeMax ? `Grade ${gradeMin}` : `Grades ${gradeMin}–${gradeMax}`;
  if (gradeMin) return `Grades ${gradeMin}+`;
  if (gradeMax) return `Up to grade ${gradeMax}`;
  return '';
};

const describeSeats = (seatsTaken, capacity) => (
  capacity === null || capacity === undefined
    ? `${seatsTaken} enrolled`
    : `${seatsTaken} of ${capacity} seats`
);

// Pre-formatted strings the client renders as-is (so it never builds a Date
// from a yyyy-MM-dd string or touches money).
const summarizeClass = (cls) => ({
  schedule: describeSchedule(cls.schedule),
  dates: describeDates(cls.startDate, cls.endDate),
  grades: describeGrades(cls.gradeMin, cls.gradeMax),
  pricing: describePricing(cls.pricing),
  billing: describeBilling(cls.pricing, cls.billing),
  seats: describeSeats(cls.seatsTaken || 0, cls.capacity),
  // Cancelled class dates with a display label, so the client never has to
  // turn a yyyy-MM-dd string into a Date.
  cancelledSessions: (cls.cancelledDates || []).map((date) => ({
    date,
    label: formatDate(date, 'ccc, LLL d')
  }))
});

// Read-only preview shown in the class form: how many sessions, first/last
// class, and what the first invoice would be for a student who joins on day
// one.
const previewClassBilling = (cls, { leadDays = DEFAULT_LEAD_DAYS } = {}) => {
  const sessions = getScheduledSessions(cls);
  const result = {
    sessionCount: sessions.length,
    firstSession: sessions[0] || null,
    lastSession: sessions[sessions.length - 1] || null,
    firstInvoice: null
  };
  if (sessions.length === 0) return result;

  const enrollment = { startDate: cls.startDate, droppedOn: null, studentName: 'Student' };
  const periods = getBillablePeriods(cls, { leadDays });
  for (const period of periods) {
    const priced = priceEnrollmentPeriod({ cls, enrollment, period });
    if (!priced) continue;
    result.firstInvoice = {
      billOn: period.billOn,
      billOnLabel: period.billOn === null ? 'when the student enrolls' : formatDate(period.billOn, 'ccc LLL d'),
      sessionCount: priced.sessionCount,
      amountCents: priced.amountCents
    };
    break;
  }
  return result;
};

module.exports = {
  PRICING_MODELS,
  BILLING_TIMINGS,
  PER_SESSION_FREQUENCIES,
  CLASS_STATUSES,
  DEFAULT_LEAD_DAYS,
  DEFAULT_SCHOOL_YEAR_START_MONTH,
  REGISTRATION_PERIOD_KEY,
  MAX_CLASS_SPAN_DAYS,
  BillingDataError,
  effectiveFeeState,
  safeLabel,
  isDateString,
  addDays,
  getSchoolYearKey,
  getRegistrationFeeKey,
  parseRegistrationFeeKey,
  isoWeekday,
  isOpenForRegistration,
  getScheduledSessions,
  getBillablePeriods,
  getPeriodKeyForDate,
  priceEnrollmentPeriod,
  getDueLines,
  hasRemainingBillable,
  buildRegistrationFeeLine,
  buildRequestId,
  buildQuickbooksInvoicePayload,
  normalizeStudentName,
  recognizeStudentForFamily,
  validateClassInput,
  normalizeBillingSettings,
  resolveFeeTier,
  DEFAULT_FEE_TIERS,
  summarizeClass,
  previewClassBilling,
  formatDate,
  describeBilling
};
