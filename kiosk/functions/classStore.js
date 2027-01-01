'use strict';

// Transactional Firestore access for classes, enrollments, registration
// fees, invoices, registration requests and the audit trail.
//
// `db` is injected, so this module runs unchanged against the Firestore
// emulator in the integration tests. Every status change is the result of a
// classStates transition applied inside one transaction together with its
// seat-counter and audit-event side effects — nothing assigns a status
// directly. Billing records are created inside the same transaction as the
// idempotency marker that makes a retry or double-fire a no-op.

const billing = require('./classBilling');
const states = require('./classStates');
const money = require('./money');

const COLLECTIONS = {
  classes: 'classes',
  enrollments: 'enrollments',
  fees: 'registrationFees',
  invoices: 'invoices',
  audit: 'classAuditEvents',
  requests: 'registrationRequests'
};

const LIST_LIMIT = 500;
const PAGE_SIZE = 400;
const MAX_SCAN = 10000;
const MAX_LINES_PER_INVOICE = 200;
// A form takes five classes; sending it again adds to the same request.
const MAX_REQUEST_CLASSES = 20;

class StoreError extends Error {
  // code: 'not_found' | 'precondition' | 'conflict' | 'invalid'
  constructor(code, message) {
    super(message);
    this.name = 'StoreError';
    this.code = code;
  }
}

const enrollmentIdFor = (classId, studentId) => `${classId}__${studentId}`;

const withId = (snap) => (snap.exists ? { id: snap.id, ...snap.data() } : null);

const LOCKED_CLASS_FIELDS = ['schedule', 'startDate', 'endDate', 'pricing', 'billing'];

// Key-order-independent deep equality. Firestore returns map keys sorted,
// so comparing JSON strings would call an unchanged class "changed".
const deepEqual = (a, b) => {
  if (a === b) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const keysA = Object.keys(a);
  const keysB = Object.keys(b);
  if (keysA.length !== keysB.length) return false;
  return keysA.every((key) => Object.prototype.hasOwnProperty.call(b, key) && deepEqual(a[key], b[key]));
};

const INVOICE_EVENT_AUDIT = {
  [states.INVOICE_EVENTS.QB_CREATED]: 'invoice_created',
  [states.INVOICE_EVENTS.QB_SENT]: 'invoice_sent',
  [states.INVOICE_EVENTS.EMAIL_ALREADY_SENT]: 'invoice_sent',
  [states.INVOICE_EVENTS.VALIDATION_ERROR]: 'invoice_failed',
  [states.INVOICE_EVENTS.BALANCE_ZERO]: 'invoice_paid',
  [states.INVOICE_EVENTS.VOIDED]: 'invoice_void',
  [states.INVOICE_EVENTS.MISSING_IN_QUICKBOOKS]: 'invoice_void',
  [states.INVOICE_EVENTS.STAFF_RETRY]: 'invoice_retried'
};

const createClassStore = ({ db, clock = () => new Date().toISOString() }) => {
  const col = (name) => db.collection(COLLECTIONS[name]);

  const auditDoc = (event) => ({
    at: clock(),
    actor: event.actor,
    type: event.type,
    classId: event.classId || null,
    enrollmentId: event.enrollmentId || null,
    studentId: event.studentId || null,
    invoiceId: event.invoiceId || null,
    quickbooksRequestId: event.quickbooksRequestId || null,
    quickbooksInvoiceId: event.quickbooksInvoiceId || null,
    reason: event.reason || null,
    detail: event.detail || {}
  });

  const writeAudit = (tx, event) => {
    tx.set(col('audit').doc(), auditDoc(event));
  };

  // True once a worker has asked QuickBooks to create this invoice. An outage
  // gives the attempt back, so `attempts` alone can't say that.
  const qbMayHold = (invoice) => Boolean(invoice.createTriedAt) || invoice.attempts > 0;

  // A fee settled another way (waived/activated by staff, or billing turned
  // off) must not still be emailed to the family. An invoice that never
  // reached QuickBooks is voided through the state machine; one that exists
  // there is flagged so it is never auto-emailed and shows up as work for
  // staff (who must void it in QuickBooks).
  // Returns 'voided' | 'held' | null.
  const settleSupersededFeeInvoice = (tx, invoiceRef, invoiceSnap) => {
    if (!invoiceRef || !invoiceSnap || !invoiceSnap.exists) return null;
    const invoice = invoiceSnap.data();
    const { status } = invoice;
    const neverReachedQuickbooks = (status === 'pending' || status === 'failed') && !invoice.quickbooksInvoiceId;
    if (neverReachedQuickbooks) {
      const next = states.transitionInvoiceStatus(status, states.INVOICE_EVENTS.SUPERSEDED);
      tx.update(invoiceRef, {
        status: next.status,
        claimedAt: null,
        lastError: qbMayHold(invoice)
          ? 'This registration fee was withdrawn, but QuickBooks may already have created this invoice — check QuickBooks and void it there if it exists.'
          : 'This registration fee was waived, so the invoice was not sent.',
        // A create attempt was made, so QuickBooks may hold an invoice we
        // never heard about: staff must look.
        qbMayExist: qbMayHold(invoice),
        updatedAt: clock()
      });
      return 'voided';
    }
    if (status === 'pending' || status === 'failed' || status === 'syncing' || status === 'created' || status === 'sent') {
      tx.update(invoiceRef, { feeWaived: true, updatedAt: clock() });
      return 'held';
    }
    return null;
  };

  const appendAuditEvent = async (event) => {
    await col('audit').doc().set(auditDoc(event));
  };

  // ------------------------------------------------------------- classes ---

  const getClass = async (classId) => withId(await col('classes').doc(classId).get());

  const listClasses = async () => readAll(col('classes'));
  // True once anything is tied to a school year, so the year's start month
  // can no longer move without double-charging a family.
  const hasSchoolYearData = async () => {
    const fee = await col('fees').limit(1).get();
    if (!fee.empty) return true;
    const enrollment = await col('enrollments').where('schoolYear', '!=', null).limit(1).get();
    return !enrollment.empty;
  };

  const listOpenClassDocs = async () => readAll(col('classes').where('status', '==', 'open'));

  const createClass = async ({ value, actor }) => {
    const now = clock();
    const ref = col('classes').doc();
    const doc = {
      ...value,
      cancelledDates: [],
      seatsTaken: 0,
      waitlistCount: 0,
      billingLockedAt: null,
      createdAt: now,
      createdBy: actor,
      updatedAt: now
    };
    await db.runTransaction(async (tx) => {
      tx.set(ref, doc);
      writeAudit(tx, { actor, type: 'class_created', classId: ref.id, detail: { name: doc.name } });
    });
    return { id: ref.id, ...doc };
  };

  const updateClass = async ({ classId, value, actor }) => {
    const ref = col('classes').doc(classId);
    return db.runTransaction(async (tx) => {
      const snap = await tx.get(ref);
      if (!snap.exists) throw new StoreError('not_found', 'Class not found.');
      const existing = snap.data();

      if (existing.billingLockedAt) {
        const changed = LOCKED_CLASS_FIELDS.filter((field) => !deepEqual(existing[field], value[field]));
        if (changed.length > 0) {
          throw new StoreError('precondition', 'Prices, invoicing and the schedule are locked because invoices have already been created for this class.');
        }
      }
      // The school year (and so the registration fee) of every enrollment is
      // derived from the start date: it cannot move under enrolled students.
      if (value.startDate !== existing.startDate) {
        const anyone = await tx.get(col('enrollments').where('classId', '==', classId).limit(1));
        if (!anyone.empty) {
          throw new StoreError('precondition', 'The start date can’t change once students are enrolled, because it decides their school year and registration fee.');
        }
      }
      if (value.capacity !== null && value.capacity < existing.seatsTaken) {
        throw new StoreError('precondition', `This class already has ${existing.seatsTaken} seats taken — seats can't be set lower than that.`);
      }

      const patch = { ...value, updatedAt: clock() };
      tx.update(ref, patch);
      writeAudit(tx, { actor, type: 'class_updated', classId, detail: { status: value.status } });
      return { id: classId, ...existing, ...patch };
    });
  };

  // Open / close / archive only. Deliberately does not re-validate the rest
  // of the class: closing a class must keep working after its instructor
  // was deactivated or a subject/room/fee level was removed.
  const setClassStatus = async ({ classId, status, actor }) => {
    if (!billing.CLASS_STATUSES.includes(status)) {
      throw new StoreError('invalid', 'Choose a valid status.');
    }
    const ref = col('classes').doc(classId);
    return db.runTransaction(async (tx) => {
      const snap = await tx.get(ref);
      if (!snap.exists) throw new StoreError('not_found', 'Class not found.');
      const existing = snap.data();
      tx.update(ref, { status, updatedAt: clock() });
      writeAudit(tx, { actor, type: 'class_updated', classId, detail: { status, from: existing.status } });
      return { id: classId, ...existing, status };
    });
  };

  // Adds or removes a cancelled session date. Refused for a date that falls
  // inside a period any enrollment has already been invoiced for, since the
  // billed amount cannot be changed after the fact.
  const setSessionCancelled = async ({ classId, date, cancelled, actor }) => {
    const classRef = col('classes').doc(classId);
    return db.runTransaction(async (tx) => {
      const classSnap = await tx.get(classRef);
      if (!classSnap.exists) throw new StoreError('not_found', 'Class not found.');
      const cls = classSnap.data();
      if (!billing.isDateString(date)) throw new StoreError('invalid', 'Choose a valid date.');

      const weekdays = cls.schedule.weekdays;
      if (date < cls.startDate || date > cls.endDate || !weekdays.includes(billing.isoWeekday(date))) {
        throw new StoreError('invalid', 'That date is not one of this class’s meeting days.');
      }
      const alreadyCancelled = (cls.cancelledDates || []).includes(date);
      if (cancelled === alreadyCancelled) {
        return { id: classId, ...cls };
      }

      const periodKey = billing.getPeriodKeyForDate(cls, date);
      // Restoring a session makes sessions billable again, so dropped
      // students already "settled" must be considered once more.
      const enrollmentsSnap = (cls.billingLockedAt && periodKey) || !cancelled
        ? await tx.get(col('enrollments').where('classId', '==', classId))
        : null;
      // A flat price does not depend on how many sessions run.
      if (cls.billingLockedAt && periodKey && !(cls.pricing && cls.pricing.model === 'flat')) {
        const markers = await Promise.all(enrollmentsSnap.docs.map((doc) => (
          tx.get(doc.ref.collection('billedPeriods').doc(periodKey))
        )));
        if (markers.some((marker) => marker.exists)) {
          throw new StoreError('conflict', 'That class date has already been invoiced, so it can’t be changed. Issue a credit in QuickBooks instead.');
        }
      }

      const next = cancelled
        ? [...(cls.cancelledDates || []), date].sort()
        : (cls.cancelledDates || []).filter((d) => d !== date);
      tx.update(classRef, { cancelledDates: next, updatedAt: clock() });
      if (!cancelled && enrollmentsSnap) {
        for (const doc of enrollmentsSnap.docs) {
          if (doc.data().status === 'dropped' && doc.data().billingSettledAt) {
            tx.update(doc.ref, { billingSettledAt: null });
          }
        }
      }
      writeAudit(tx, { actor, type: 'session_cancelled', classId, detail: { date, cancelled } });
      return { id: classId, ...cls, cancelledDates: next };
    });
  };

  // ---------------------------------------------------------- enrollments ---

  const getEnrollment = async (enrollmentId) => withId(await col('enrollments').doc(enrollmentId).get());

  const listEnrollmentsForClass = async (classId) => {
    const snap = await col('enrollments').where('classId', '==', classId).get();
    return snap.docs.map(withId);
  };

  // Reads every document a query matches, a page at a time, so a growing
  // studio is never silently truncated at a fixed limit.
  const readAll = async (query) => {
    const results = [];
    let last = null;
    for (;;) {
      let page = query.orderBy('__name__').limit(PAGE_SIZE);
      if (last) page = page.startAfter(last);
      const snap = await page.get();
      results.push(...snap.docs.map(withId));
      if (snap.size < PAGE_SIZE) return results;
      last = snap.docs[snap.docs.length - 1];
      if (results.length >= MAX_SCAN) {
        throw new StoreError('precondition', 'Too many records to process in one pass.');
      }
    }
  };

  const listEnrollmentsByStatus = async (status, { billingEnabled } = {}) => {
    let query = col('enrollments').where('status', '==', status);
    if (billingEnabled !== undefined) query = query.where('billingEnabled', '==', billingEnabled);
    return readAll(query);
  };

  const listEnrollmentsByFeeKey = async (feeKey, status) => readAll(
    col('enrollments').where('registrationFeeKey', '==', feeKey).where('status', '==', status)
  );

  const getBilledPeriodKeys = async (enrollmentId) => {
    const snap = await col('enrollments').doc(enrollmentId).collection('billedPeriods').get();
    return snap.docs.map((doc) => doc.id);
  };

  // The one place a student gets a seat or a waitlist spot. Capacity is
  // enforced with the seat counter on the class document, read and written
  // in the same transaction, so two enrollments racing for the last seat
  // contend on one document and exactly one wins.
  const enrollStudent = async ({
    classId, studentId, studentName, familyEmail, contactName = null, source, actor,
    startDate, billingEnabled, schoolYear, requireOpen = false, dryRun = false
  }) => {
    const classRef = col('classes').doc(classId);
    const enrollmentRef = col('enrollments').doc(enrollmentIdFor(classId, studentId));
    const computedFeeKey = schoolYear ? billing.getRegistrationFeeKey(studentId, schoolYear) : null;

    return db.runTransaction(async (tx) => {
      const classSnap = await tx.get(classRef);
      const enrollmentSnap = await tx.get(enrollmentRef);
      // A returning student keeps the fee (and school year) of their
      // original enrollment, even if the class's dates were edited since.
      const storedFeeKey = enrollmentSnap.exists ? enrollmentSnap.data().registrationFeeKey || null : null;
      const feeKey = storedFeeKey || computedFeeKey;
      const feeRef = feeKey ? col('fees').doc(feeKey) : null;
      const feeSnap = feeRef ? await tx.get(feeRef) : null;
      const feeInvoiceRef = enrollmentSnap.exists && feeSnap && feeSnap.exists && feeSnap.data().invoiceId
        ? col('invoices').doc(feeSnap.data().invoiceId)
        : null;
      const feeInvoiceSnap = feeInvoiceRef ? await tx.get(feeInvoiceRef) : null;

      if (!classSnap.exists) throw new StoreError('not_found', 'Class not found.');
      const cls = classSnap.data();
      if (cls.status === 'archived') {
        throw new StoreError('precondition', 'This class is archived.');
      }
      if (requireOpen && cls.status !== 'open') {
        throw new StoreError('precondition', 'This class is not open for registration.');
      }

      const existing = enrollmentSnap.exists ? enrollmentSnap.data() : null;
      if (existing && existing.status !== 'dropped') {
        return { outcome: 'existing', dryRun, enrollment: { id: enrollmentRef.id, ...existing }, feeState: feeSnap && feeSnap.exists ? feeSnap.data().status : 'none' };
      }
      if (existing && source === 'public') {
        return { outcome: 'previously_dropped', dryRun, enrollment: { id: enrollmentRef.id, ...existing }, feeState: 'none' };
      }

      // A fee the system waived only because the class's level was free is
      // not a settled fee for a class that charges one.
      const feeState = billing.effectiveFeeState(feeSnap && feeSnap.exists ? feeSnap.data() : null);
      const seatsTaken = cls.seatsTaken || 0;
      const waitlistCount = cls.waitlistCount || 0;
      const seatAvailable = cls.capacity === null || cls.capacity === undefined || seatsTaken < cls.capacity;

      const event = existing ? states.ENROLLMENT_EVENTS.REINSTATE : states.ENROLLMENT_EVENTS.ENROLL;
      const next = states.transitionEnrollmentStatus(existing ? 'dropped' : null, event, {
        seatAvailable,
        billingEnabled: existing ? Boolean(existing.billingEnabled) : Boolean(billingEnabled),
        feeState
      });

      const now = clock();

      // Reinstating keeps the original start date: sessions attended before
      // the drop stay billable. Only the stretch between the drop and the
      // new start date becomes a gap that is never billed.
      let gaps = existing ? [...(existing.gaps || [])] : [];
      if (existing && existing.droppedOn && startDate > billing.addDays(existing.droppedOn, 1)) {
        gaps = [...gaps, { from: billing.addDays(existing.droppedOn, 1), to: billing.addDays(startDate, -1) }];
      }
      // A reinstated enrollment keeps its own billing flag and billing
      // contact: the studio-wide switch only decides NEW enrollments, and
      // sessions earned before the drop stay billed to the same family.
      const fields = {
        familyEmail: existing ? existing.familyEmail : familyEmail,
        contactName,
        status: next.status,
        startDate: existing ? existing.startDate : startDate,
        gaps,
        droppedOn: null,
        billingEnabled: existing ? Boolean(existing.billingEnabled) : Boolean(billingEnabled),
        billingSettledAt: null,
        registrationFeeKey: feeKey,
        schoolYear: (existing && existing.schoolYear) || schoolYear || null,
        // While waitlisted the student holds no seat; billing starts only
        // when a seat is granted (see PROMOTE), so remember since when.
        waitlistedSince: next.status === 'waitlisted' ? startDate : null,
        billingFrom: existing ? existing.billingFrom || null : null,
        billingOffAt: existing ? existing.billingOffAt || null : null,
        statusChangedAt: now
      };
      const doc = existing
        ? { ...existing, ...fields, reinstatedAt: now }
        : {
          classId,
          className: cls.name,
          studentId,
          studentName,
          source,
          activatedReason: null,
          staffNotifiedAt: source === 'public' ? null : now,
          createdAt: now,
          createdBy: actor,
          ...fields
        };

      const result = {
        outcome: existing ? 'reinstated' : (next.status === 'waitlisted' ? 'waitlisted' : 'enrolled'),
        dryRun,
        enrollment: { id: enrollmentRef.id, ...doc },
        feeState,
        seatsTaken: seatsTaken + next.seatDelta,
        waitlistCount: waitlistCount + next.waitlistDelta
      };
      if (dryRun) return result;

      tx.set(enrollmentRef, doc);
      tx.update(classRef, {
        seatsTaken: result.seatsTaken,
        waitlistCount: result.waitlistCount
      });
      // Back in the fee queue: a fee invoice held back when this student was
      // dropped is wanted again.
      if (existing && next.status === 'pending_payment' && feeInvoiceSnap && feeInvoiceSnap.exists
        && feeInvoiceSnap.data().feeWaived === true && feeSnap.data().status === 'invoiced') {
        tx.update(feeInvoiceRef, { feeWaived: false, updatedAt: now });
      }
      writeAudit(tx, {
        actor,
        type: existing ? 'enrollment_reinstated' : 'enrolled',
        classId,
        enrollmentId: enrollmentRef.id,
        studentId,
        detail: { status: next.status, source, billingEnabled: Boolean(billingEnabled) }
      });
      return result;
      // When a class opens, many families can sign up in the same second. The
      // usual 5 tries turned most of 50 away with an error.
    }, { maxAttempts: 12 });
  };

  // Applies one non-enrolling event (promote, fee paid/waived, override,
  // drop, billing on/off) to an existing enrollment.
  const applyEnrollmentEvent = async ({ enrollmentId, event, actor, reason = null, todayStr = null }) => {
    const enrollmentRef = col('enrollments').doc(enrollmentId);
    const E = states.ENROLLMENT_EVENTS;

    if (event === E.OVERRIDE_ACTIVATE && !(reason && reason.trim())) {
      throw new StoreError('invalid', 'A reason is required to activate an enrollment without payment.');
    }
    if ((event === E.DROP || event === E.PROMOTE || event === E.BILLING_ENABLED || event === E.BILLING_DISABLED)
      && !billing.isDateString(todayStr)) {
      throw new StoreError('invalid', 'This action needs today’s date.');
    }

    return db.runTransaction(async (tx) => {
      const enrollmentSnap = await tx.get(enrollmentRef);
      if (!enrollmentSnap.exists) throw new StoreError('not_found', 'Enrollment not found.');
      const enrollment = enrollmentSnap.data();
      const classRef = col('classes').doc(enrollment.classId);
      const classSnap = await tx.get(classRef);
      if (!classSnap.exists) throw new StoreError('not_found', 'Class not found.');
      const cls = classSnap.data();
      const feeRef = enrollment.registrationFeeKey ? col('fees').doc(enrollment.registrationFeeKey) : null;
      const feeSnap = feeRef ? await tx.get(feeRef) : null;
      const feeState = billing.effectiveFeeState(feeSnap && feeSnap.exists ? feeSnap.data() : null);
      const feeInvoiceRef = feeSnap && feeSnap.exists && feeSnap.data().invoiceId
        ? col('invoices').doc(feeSnap.data().invoiceId)
        : null;
      // Leaving the fee queue: billing switched off, or the student dropped while
      // the fee was still being waited on.
      const turningOffWhileAwaiting = (event === E.BILLING_DISABLED || event === E.DROP)
        && enrollment.status === 'pending_payment';
      const feeInvoiceSnap = feeInvoiceRef && (event === E.OVERRIDE_ACTIVATE || turningOffWhileAwaiting)
        ? await tx.get(feeInvoiceRef)
        : null;
      // Other students/classes still waiting on this same fee keep it alive.
      const siblingsSnap = turningOffWhileAwaiting && enrollment.registrationFeeKey
        ? await tx.get(col('enrollments')
          .where('registrationFeeKey', '==', enrollment.registrationFeeKey)
          .where('status', '==', 'pending_payment'))
        : null;

      // Repeating a toggle that is already in effect changes nothing (a stale
      // roster or second tab must not move the billing start date).
      if ((event === E.BILLING_ENABLED && enrollment.billingEnabled)
        || (event === E.BILLING_DISABLED && !enrollment.billingEnabled)) {
        return { id: enrollmentId, ...enrollment };
      }

      const seatsTaken = cls.seatsTaken || 0;
      const waitlistCount = cls.waitlistCount || 0;
      const seatAvailable = cls.capacity === null || cls.capacity === undefined || seatsTaken < cls.capacity;

      let billingEnabled = enrollment.billingEnabled;
      if (event === E.BILLING_ENABLED) billingEnabled = true;
      if (event === E.BILLING_DISABLED) billingEnabled = false;

      let next;
      try {
        next = states.transitionEnrollmentStatus(enrollment.status, event, { seatAvailable, billingEnabled, feeState });
      } catch (error) {
        if (error instanceof states.InvalidTransition) {
          throw new StoreError('precondition', error.message);
        }
        throw error;
      }

      const now = clock();
      const patch = { status: next.status, billingEnabled, statusChangedAt: now };
      if (event === E.DROP) {
        patch.droppedOn = todayStr;
        // Never carry a stale "settled" marker into a fresh drop.
        patch.billingSettledAt = null;
      }
      if (event === E.OVERRIDE_ACTIVATE) patch.activatedReason = reason.trim();

      // Time spent on the waitlist is never billed: leaving the waitlist
      // (a seat granted, or dropped while waiting) closes that interval as a
      // gap. Turning billing back ON bills from today forward only.
      if (enrollment.status === 'waitlisted' && enrollment.waitlistedSince
        && (event === E.PROMOTE || event === E.DROP)) {
        const to = event === E.PROMOTE ? billing.addDays(todayStr, -1) : todayStr;
        if (enrollment.waitlistedSince <= to) {
          patch.gaps = [...(enrollment.gaps || []), { from: enrollment.waitlistedSince, to }];
        }
        patch.waitlistedSince = null;
      }
      if (event === E.BILLING_DISABLED) patch.billingOffAt = todayStr;
      if (event === E.BILLING_ENABLED) {
        if (enrollment.billingOffAt) {
          // Billing had been on, was paused and is back: the paused stretch
          // is a gap, and everything earned before it stays billable.
          const to = billing.addDays(todayStr, -1);
          if (enrollment.billingOffAt <= to) {
            patch.gaps = [...(patch.gaps || enrollment.gaps || []), { from: enrollment.billingOffAt, to }];
          }
          patch.billingOffAt = null;
        } else {
          // Never billed before: only sessions from today on.
          patch.billingFrom = todayStr;
        }
      }
      tx.update(enrollmentRef, patch);

      if (next.seatDelta !== 0 || next.waitlistDelta !== 0) {
        tx.update(classRef, {
          seatsTaken: seatsTaken + next.seatDelta,
          waitlistCount: waitlistCount + next.waitlistDelta
        });
      }

      // Activating without payment also settles the fee record so tuition
      // can be billed and the audit trail says why.
      if (event === E.OVERRIDE_ACTIVATE && feeRef && feeState !== 'paid' && feeState !== 'waived') {
        tx.set(feeRef, {
          studentId: enrollment.studentId,
          familyEmail: enrollment.familyEmail,
          schoolYear: enrollment.schoolYear || (billing.parseRegistrationFeeKey(enrollment.registrationFeeKey) || {}).schoolYear || null,
          tierId: feeSnap.exists ? feeSnap.data().tierId : null,
          status: 'waived',
          invoiceId: feeSnap.exists ? feeSnap.data().invoiceId : null,
          waivedReason: reason.trim(),
          // A staff decision, never replaced by a later fee level.
          automatic: false,
          createdAt: feeSnap.exists ? feeSnap.data().createdAt : now,
          paidAt: null
        }, { merge: true });
        settleSupersededFeeInvoice(tx, feeInvoiceRef, feeInvoiceSnap);
      }

      // Billing switched off for a student whose fee invoice was only queued:
      // nobody else is waiting on that fee, so it must not be sent.
      if (turningOffWhileAwaiting && feeSnap && feeSnap.exists && feeSnap.data().status === 'invoiced') {
        const othersWaiting = siblingsSnap.docs.some((doc) => doc.id !== enrollmentId && doc.data().billingEnabled);
        if (!othersWaiting) {
          const settled = settleSupersededFeeInvoice(tx, feeInvoiceRef, feeInvoiceSnap);
          // A fee that never left our system can simply be dropped, so
          // turning billing on later issues it afresh.
          if (settled === 'voided') tx.delete(feeRef);
        }
      }

      writeAudit(tx, {
        actor,
        type: event === E.OVERRIDE_ACTIVATE ? 'enrollment_activated_override'
          : event === E.DROP ? 'enrollment_dropped'
            : event === E.BILLING_ENABLED || event === E.BILLING_DISABLED ? 'billing_toggled'
              : 'status_changed',
        classId: enrollment.classId,
        enrollmentId,
        studentId: enrollment.studentId,
        reason,
        detail: { event, from: enrollment.status, to: next.status }
      });

      return { id: enrollmentId, ...enrollment, ...patch };
    });
  };

  // A dropped enrollment with nothing left to bill is settled: the billing
  // run stops considering it.
  // `classUpdatedAt` is the class version the caller planned against: if the
  // class changed since (a session restored, a date moved), the decision is
  // stale and nothing is written — the next run decides again.
  const markBillingSettled = async (enrollmentId, { classUpdatedAt = null, classId = null } = {}) => {
    const ref = col('enrollments').doc(enrollmentId);
    await db.runTransaction(async (tx) => {
      const snap = await tx.get(ref);
      if (!snap.exists || snap.data().status !== 'dropped') return;
      if (classId) {
        const classSnap = await tx.get(col('classes').doc(classId));
        if (classSnap.exists && (classSnap.data().updatedAt || null) !== classUpdatedAt) return;
      }
      tx.update(ref, { billingSettledAt: clock() });
    });
  };

  // Activates every awaiting-fee enrollment tied to a settled fee.
  const activateEnrollmentsForFee = async ({ feeKey, event, actor }) => {
    const snap = await col('enrollments')
      .where('registrationFeeKey', '==', feeKey)
      .where('status', '==', 'pending_payment')
      .get();
    let activated = 0;
    for (const doc of snap.docs) {
      try {
        await applyEnrollmentEvent({ enrollmentId: doc.id, event, actor });
        activated += 1;
      } catch (error) {
        // Another path already moved this enrollment on; that is fine.
        if (!(error instanceof StoreError && error.code === 'precondition')) throw error;
      }
    }

    // Students dropped while this fee was unpaid were settled as "nothing
    // will ever be billed". Now that the fee is settled, whatever they
    // attended must be considered again.
    const dropped = await col('enrollments')
      .where('registrationFeeKey', '==', feeKey)
      .where('status', '==', 'dropped')
      .get();
    for (const doc of dropped.docs) {
      if (doc.data().billingSettledAt) await doc.ref.update({ billingSettledAt: null });
    }
    return activated;
  };

  // Staff waives the fee for a student's school year (reason required),
  // settling it whether or not an invoice was ever created.
  const waiveRegistrationFee = async ({ studentId, familyEmail, schoolYear, reason, actor, automatic = false }) => {
    if (!(reason && reason.trim())) {
      throw new StoreError('invalid', 'A reason is required to waive a registration fee.');
    }
    const feeKey = billing.getRegistrationFeeKey(studentId, schoolYear);
    const feeRef = col('fees').doc(feeKey);
    await db.runTransaction(async (tx) => {
      const snap = await tx.get(feeRef);
      const invoiceRef = snap.exists && snap.data().invoiceId ? col('invoices').doc(snap.data().invoiceId) : null;
      const invoiceSnap = invoiceRef ? await tx.get(invoiceRef) : null;
      const now = clock();
      if (snap.exists && snap.data().status === 'paid') {
        throw new StoreError('conflict', 'This registration fee has already been paid.');
      }
      if (snap.exists && snap.data().status === 'waived') {
        // Staff confirming a waiver the system made turns it into theirs.
        if (!automatic && snap.data().automatic === true) {
          tx.update(feeRef, { automatic: false, waivedReason: reason.trim() });
        }
        return;
      }
      tx.set(feeRef, {
        studentId,
        familyEmail,
        schoolYear,
        tierId: snap.exists ? snap.data().tierId : null,
        status: 'waived',
        invoiceId: snap.exists ? snap.data().invoiceId : null,
        waivedReason: reason.trim(),
        // Set when the system waived it because the class's fee level is
        // free (as opposed to a staff decision): a later, paid level for the
        // same school year may still replace it.
        automatic: Boolean(automatic),
        createdAt: snap.exists ? snap.data().createdAt : now,
        paidAt: null
      }, { merge: true });
      settleSupersededFeeInvoice(tx, invoiceRef, invoiceSnap);
      writeAudit(tx, { actor, type: 'fee_waived', studentId, reason: reason.trim(), detail: { feeKey, schoolYear } });
    });
    // The waiver is a money decision for the whole school year: record it,
    // with its reason, on every enrollment it covers so each History shows it.
    const covered = await col('enrollments').where('registrationFeeKey', '==', feeKey).get();
    await Promise.all(covered.docs.map((doc) => appendAuditEvent({
      actor, type: 'fee_waived', enrollmentId: doc.id, classId: doc.data().classId,
      studentId, reason: reason.trim(), detail: { feeKey, schoolYear }
    })));
    const activated = await activateEnrollmentsForFee({
      feeKey, event: states.ENROLLMENT_EVENTS.FEE_WAIVED, actor
    });
    return { feeKey, activated };
  };

  // A later, higher fee level for the same school year takes effect while the
  // fee has not reached the family yet: a still-unsent invoice is raised, and
  // a fee the system waived (free level) becomes a real invoice. A fee that
  // is already in QuickBooks, paid, or waived by staff is never changed.
  const upgradeFee = async ({ studentId, studentName, familyEmail, schoolYear, tierId, amountCents, actor }) => {
    const feeKey = billing.getRegistrationFeeKey(studentId, schoolYear);
    const feeRef = col('fees').doc(feeKey);
    return db.runTransaction(async (tx) => {
      const feeSnap = await tx.get(feeRef);
      if (!feeSnap.exists) return { upgraded: false };
      const fee = feeSnap.data();
      const line = billing.buildRegistrationFeeLine({ feeKey, schoolYear, studentName, amountCents });
      // Enrollments activated under the free level now owe the fee too.
      const activeSiblings = fee.status === 'waived' && fee.automatic === true
        ? await tx.get(col('enrollments').where('registrationFeeKey', '==', feeKey).where('status', '==', 'active'))
        : null;

      if (fee.status === 'waived' && fee.automatic === true) {
        const invoiceRef = col('invoices').doc();
        for (const doc of activeSiblings.docs) {
          if (!doc.data().billingEnabled) continue;
          const moved = states.transitionEnrollmentStatus('active', states.ENROLLMENT_EVENTS.BILLING_ENABLED, { feeState: 'invoiced' });
          tx.update(doc.ref, { status: moved.status, statusChangedAt: clock() });
          writeAudit(tx, {
            actor, type: 'enrollment_awaiting_fee', enrollmentId: doc.id, classId: doc.data().classId, studentId,
            detail: { feeKey }
          });
        }
        const invoice = newInvoiceDoc({
          kind: 'registration', familyEmail: fee.familyEmail || familyEmail, lines: [lineForStorage(line)], feeKey
        });
        tx.set(invoiceRef, invoice);
        tx.set(feeRef, {
          ...fee, status: 'invoiced', tierId, invoiceId: invoiceRef.id, waivedReason: null, automatic: false
        });
        writeAudit(tx, { actor, type: 'fee_invoiced', studentId, invoiceId: invoiceRef.id, detail: { feeKey, schoolYear, tierId, upgraded: true } });
        return { upgraded: true, invoiceId: invoiceRef.id };
      }

      if (fee.status === 'invoiced' && fee.invoiceId) {
        const invoiceRef = col('invoices').doc(fee.invoiceId);
        const invoiceSnap = await tx.get(invoiceRef);
        if (!invoiceSnap.exists || invoiceSnap.data().status !== 'pending'
          || invoiceSnap.data().quickbooksInvoiceId || qbMayHold(invoiceSnap.data())) {
          return { upgraded: false };
        }
        const current = money.sumCents((invoiceSnap.data().lines || []).map((l) => l.amountCents));
        if (amountCents <= current) return { upgraded: false };
        tx.update(invoiceRef, { lines: [lineForStorage(line)], updatedAt: clock() });
        tx.update(feeRef, { tierId });
        writeAudit(tx, { actor, type: 'fee_raised', studentId, invoiceId: fee.invoiceId, detail: { feeKey, tierId, fromCents: current, toCents: amountCents } });
        return { upgraded: true, invoiceId: fee.invoiceId };
      }
      return { upgraded: false };
    });
  };

  // Recomputes the seat counters from the enrollment documents (repair tool).
  const recountSeats = async ({ classId, actor }) => {
    const classRef = col('classes').doc(classId);
    return db.runTransaction(async (tx) => {
      const classSnap = await tx.get(classRef);
      if (!classSnap.exists) throw new StoreError('not_found', 'Class not found.');
      const enrollmentsSnap = await tx.get(col('enrollments').where('classId', '==', classId));
      let seatsTaken = 0;
      let waitlistCount = 0;
      for (const doc of enrollmentsSnap.docs) {
        const { status } = doc.data();
        if (states.holdsSeat(status)) seatsTaken += 1;
        if (status === 'waitlisted') waitlistCount += 1;
      }
      const before = classSnap.data();
      tx.update(classRef, { seatsTaken, waitlistCount });
      writeAudit(tx, {
        actor, type: 'seats_recounted', classId,
        detail: { before: { seatsTaken: before.seatsTaken, waitlistCount: before.waitlistCount }, after: { seatsTaken, waitlistCount } }
      });
      return { seatsTaken, waitlistCount };
    });
  };

  // ------------------------------------------------------ fees & invoices ---

  const getFee = async (feeKey) => withId(await col('fees').doc(feeKey).get());

  const newInvoiceDoc = ({ kind, familyEmail, lines, runKey = null, feeKey = null }) => ({
    kind,
    familyEmail,
    feeKey,
    lines,
    runKey,
    status: 'pending',
    quickbooksCustomerId: null,
    quickbooksInvoiceId: null,
    quickbooksDocNumber: null,
    payUrl: null,
    claimedAt: null,
    createTriedAt: null,
    attempts: 0,
    sendAttempts: 0,
    syncGeneration: 0,
    lastError: null,
    createdAt: clock(),
    updatedAt: clock(),
    sentAt: null,
    paidAt: null,
    lastSyncedAt: null,
    rebilledAt: null,
    acknowledgedAt: null,
    feeWaived: false
  });

  const lineForStorage = (line) => ({
    lineId: line.lineId,
    enrollmentId: line.enrollmentId,
    classId: line.classId,
    periodKey: line.periodKey,
    description: line.description,
    qty: line.qty,
    unitCents: line.unitCents,
    amountCents: line.amountCents
  });

  // Creates the (single) registration-fee record and its invoice for a
  // student/school-year. A second caller finds the record and creates
  // nothing, so the fee can never be invoiced twice.
  const createRegistrationFeeInvoice = async ({ studentId, studentName, familyEmail, schoolYear, tierId, amountCents, actor }) => {
    const feeKey = billing.getRegistrationFeeKey(studentId, schoolYear);
    const feeRef = col('fees').doc(feeKey);
    return db.runTransaction(async (tx) => {
      const feeSnap = await tx.get(feeRef);
      if (feeSnap.exists) {
        return { created: false, feeKey, fee: { id: feeKey, ...feeSnap.data() } };
      }
      const invoiceRef = col('invoices').doc();
      const line = billing.buildRegistrationFeeLine({ feeKey, schoolYear, studentName, amountCents });
      const invoice = newInvoiceDoc({
        kind: 'registration', familyEmail, lines: [lineForStorage(line)], feeKey
      });
      const fee = {
        studentId,
        familyEmail,
        schoolYear,
        tierId,
        status: 'invoiced',
        invoiceId: invoiceRef.id,
        waivedReason: null,
        createdAt: clock(),
        paidAt: null
      };
      tx.set(invoiceRef, invoice);
      tx.set(feeRef, fee);
      writeAudit(tx, {
        actor, type: 'fee_invoiced', studentId, invoiceId: invoiceRef.id,
        detail: { feeKey, schoolYear, tierId }
      });
      return { created: true, feeKey, fee: { id: feeKey, ...fee }, invoice: { id: invoiceRef.id, ...invoice } };
    });
  };

  // Creates one tuition invoice for a family. The lines are RECOMPUTED inside
  // the transaction from freshly-read enrollments, classes, fees and billed
  // markers — never trusted from an earlier read — so a drop, a cancelled
  // session, a price/billing change or a concurrent run between "plan" and
  // "write" cannot bill stale amounts. Each billed-period marker is written
  // in the same transaction as the invoice, so a retry or double-fire bills
  // nothing twice.
  const createTuitionInvoice = async ({ familyEmail, enrollmentIds, todayStr, leadDays, runKey, actor }) => {
    if (!enrollmentIds || enrollmentIds.length === 0) return { created: false, reason: 'no_enrollments' };

    return db.runTransaction(async (tx) => {
      const enrollments = [];
      for (const id of enrollmentIds) {
        const snap = await tx.get(col('enrollments').doc(id));
        // Only enrollments still billed to THIS family (a reinstatement may
        // have changed the billing email since the plan was made).
        if (snap.exists && snap.data().familyEmail === familyEmail) enrollments.push({ id, ...snap.data() });
      }
      const classIds = Array.from(new Set(enrollments.map((e) => e.classId)));
      const classes = new Map();
      for (const classId of classIds) {
        const snap = await tx.get(col('classes').doc(classId));
        if (snap.exists) classes.set(classId, { id: classId, ...snap.data() });
      }
      const fees = new Map();
      for (const key of new Set(enrollments.map((e) => e.registrationFeeKey).filter(Boolean))) {
        const snap = await tx.get(col('fees').doc(key));
        fees.set(key, snap.exists ? snap.data() : null);
      }

      const lines = [];
      for (const enrollment of enrollments) {
        const cls = classes.get(enrollment.classId);
        const fee = fees.get(enrollment.registrationFeeKey);
        if (!cls || !enrollment.billingEnabled) continue;
        if (!fee || (fee.status !== 'paid' && fee.status !== 'waived')) continue;
        const markers = await tx.get(col('enrollments').doc(enrollment.id).collection('billedPeriods'));
        lines.push(...billing.getDueLines({
          cls,
          enrollment,
          todayStr,
          billedPeriodKeys: markers.docs.map((doc) => doc.id),
          leadDays
        }));
      }

      const fresh = lines.slice(0, MAX_LINES_PER_INVOICE);
      if (fresh.length === 0) return { created: false, reason: 'nothing_due' };

      const invoiceRef = col('invoices').doc();
      const invoice = newInvoiceDoc({
        kind: 'tuition', familyEmail, lines: fresh.map(lineForStorage), runKey
      });
      tx.set(invoiceRef, invoice);

      const now = clock();
      for (const line of fresh) {
        tx.set(col('enrollments').doc(line.enrollmentId).collection('billedPeriods').doc(line.periodKey), {
          invoiceId: invoiceRef.id,
          lineId: line.lineId,
          billedAt: now
        });
      }
      for (const cls of classes.values()) {
        if (!cls.billingLockedAt && fresh.some((line) => line.classId === cls.id)) {
          tx.update(col('classes').doc(cls.id), { billingLockedAt: now });
        }
      }
      writeAudit(tx, {
        actor, type: 'invoice_queued', invoiceId: invoiceRef.id,
        detail: { lineCount: fresh.length, runKey, familyEmail, truncated: lines.length > fresh.length }
      });
      return { created: true, invoice: { id: invoiceRef.id, ...invoice }, more: lines.length > fresh.length };
    });
  };

  // A voided tuition invoice keeps its billed-period markers (so a void is
  // never silently re-billed). This is the explicit staff action that
  // releases them so the periods are invoiced again on the next run.
  const rebillVoidedInvoice = async ({ invoiceId, actor }) => {
    const ref = col('invoices').doc(invoiceId);
    return db.runTransaction(async (tx) => {
      const snap = await tx.get(ref);
      if (!snap.exists) throw new StoreError('not_found', 'Invoice not found.');
      const invoice = snap.data();
      if (invoice.kind !== 'tuition' || invoice.status !== 'void') {
        throw new StoreError('precondition', 'Only a voided tuition invoice can be billed again.');
      }
      if (invoice.rebilledAt) {
        throw new StoreError('conflict', 'This invoice was already released for billing again.');
      }
      const markerRefs = invoice.lines.map((line) => (
        col('enrollments').doc(line.enrollmentId).collection('billedPeriods').doc(line.periodKey)
      ));
      const markers = [];
      for (const markerRef of markerRefs) markers.push(await tx.get(markerRef));
      let released = 0;
      const reopened = new Set();
      markers.forEach((marker, index) => {
        // Only release markers that still belong to THIS invoice.
        if (marker.exists && marker.data().invoiceId === invoiceId) {
          tx.delete(markerRefs[index]);
          reopened.add(invoice.lines[index].enrollmentId);
          released += 1;
        }
      });
      // A dropped student whose billing had been settled must be considered
      // again, or the released period would never be invoiced.
      for (const enrollmentId of reopened) {
        tx.update(col('enrollments').doc(enrollmentId), { billingSettledAt: null });
      }
      tx.update(ref, { rebilledAt: clock(), updatedAt: clock() });
      writeAudit(tx, { actor, type: 'invoice_rebilled', invoiceId, detail: { released } });
      return { released };
    });
  };

  const getInvoice = async (invoiceId) => withId(await col('invoices').doc(invoiceId).get());

  // Only one worker at a time may email an invoice, and only if it is still
  // `created` and not held when the claim is made (a queue snapshot can be
  // stale). `force` is staff explicitly choosing to send a held invoice.
  const claimInvoiceForSend = async ({ invoiceId, force = false, ttlSeconds = 120 }) => {
    const ref = col('invoices').doc(invoiceId);
    return db.runTransaction(async (tx) => {
      const snap = await tx.get(ref);
      if (!snap.exists) return { ok: false, reason: 'missing', invoice: null };
      const invoice = { id: invoiceId, ...snap.data() };
      if (invoice.status !== 'created') return { ok: false, reason: 'not_created', invoice };
      if (!force && (invoice.amountMismatch || invoice.feeWaived)) return { ok: false, reason: 'held', invoice };
      const claimedAt = invoice.sendClaimedAt ? Date.parse(invoice.sendClaimedAt) : 0;
      if ((Date.parse(clock()) - claimedAt) / 1000 < ttlSeconds) return { ok: false, reason: 'busy', invoice };
      tx.update(ref, { sendClaimedAt: clock() });
      return { ok: true, invoice };
    });
  };

  const releaseInvoiceSend = async (invoiceId) => {
    await col('invoices').doc(invoiceId).update({ sendClaimedAt: null }).catch(() => {});
  };

  // Everything that still needs a look (never truncated), plus the most
  // recent paid/void history.
  const listInvoices = async ({ limit = 300 } = {}) => {
    const open = await readAllInvoicesByStatus(['failed', 'created', 'pending', 'syncing', 'sent']);
    const closed = [];
    for (const status of ['paid', 'void']) {
      const snap = await col('invoices').where('status', '==', status).orderBy('createdAt', 'desc').limit(limit).get();
      closed.push(...snap.docs.map(withId));
    }
    return [...open, ...closed].sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
  };

  const readAllInvoicesByStatus = async (statuses) => {
    const results = [];
    for (const status of statuses) {
      results.push(...await readAll(col('invoices').where('status', '==', status)));
    }
    return results;
  };
  const listInvoicesByStatus = readAllInvoicesByStatus;

  // Cheap counts for the admin nav (no documents are read).
  const countInvoicesByStatus = async (statuses) => {
    let total = 0;
    for (const status of statuses) {
      const snap = await col('invoices').where('status', '==', status).count().get();
      total += snap.data().count;
    }
    return total;
  };

  // Waived-fee invoices still open in QuickBooks (held, not emailed) outside
  // the failed/created counts above. Equality-only queries: no composite index.
  const countHeldFeeInvoices = async () => {
    let total = 0;
    for (const status of ['pending', 'syncing', 'sent']) {
      const snap = await col('invoices').where('status', '==', status).where('feeWaived', '==', true).count().get();
      total += snap.data().count;
    }
    return total;
  };

  // A claim older than this was abandoned (the approving instance died).
  const STALE_CLAIM_MS = 5 * 60 * 1000;
  const isStaleClaim = (request) => (
    request.status === 'processing'
    && (!request.claimedAt || Date.parse(clock()) - Date.parse(request.claimedAt) > STALE_CLAIM_MS)
  );

  const countRegistrationRequests = async (status = 'new') => {
    const snap = await col('requests').where('status', '==', status).count().get();
    let total = snap.data().count;
    if (status === 'new') {
      // Abandoned approvals count as waiting again.
      const processing = await col('requests').where('status', '==', 'processing').limit(100).get();
      total += processing.docs.filter((doc) => isStaleClaim(doc.data())).length;
    }
    return total;
  };

  // Moves a pending invoice (or one whose sync claim expired) to `syncing`
  // for this caller. Returns null when someone else holds a live claim or
  // the invoice is not in a claimable state.
  const claimInvoiceForSync = async ({ invoiceId, ttlSeconds = 120 }) => {
    const ref = col('invoices').doc(invoiceId);
    return db.runTransaction(async (tx) => {
      const snap = await tx.get(ref);
      if (!snap.exists) return null;
      const invoice = snap.data();
      const nowIso = clock();
      let status = invoice.status;

      // A registration invoice for a fee that was settled another way in the
      // meantime must never be created in QuickBooks or emailed.
      // (A live claim held by another worker is left to finish first.)
      const claimLive = status === 'syncing'
        && (Date.parse(nowIso) - (invoice.claimedAt ? Date.parse(invoice.claimedAt) : 0)) / 1000 < ttlSeconds;
      if (invoice.kind === 'registration' && invoice.feeKey && !claimLive && (status === 'pending' || status === 'syncing')) {
        const feeSnap = await tx.get(col('fees').doc(invoice.feeKey));
        if (feeSnap.exists && feeSnap.data().status !== 'invoiced') {
          const superseded = states.transitionInvoiceStatus(
            status === 'syncing' ? 'pending' : status,
            states.INVOICE_EVENTS.SUPERSEDED
          );
          tx.update(ref, {
            status: superseded.status,
            claimedAt: null,
            lastError: qbMayHold(invoice)
              ? 'This registration fee was settled another way, but QuickBooks may already have created this invoice — check QuickBooks and void it there if it exists.'
              : 'This registration fee was settled another way, so the invoice was not sent.',
            qbMayExist: qbMayHold(invoice),
            updatedAt: nowIso
          });
          return null;
        }
      }

      if (status === 'syncing') {
        const claimedAt = invoice.claimedAt ? Date.parse(invoice.claimedAt) : 0;
        const ageSeconds = (Date.parse(nowIso) - claimedAt) / 1000;
        if (ageSeconds < ttlSeconds) return null;
        status = states.transitionInvoiceStatus(status, states.INVOICE_EVENTS.CLAIM_EXPIRED).status;
      }
      if (status !== 'pending') return null;
      const claimed = states.transitionInvoiceStatus(status, states.INVOICE_EVENTS.CLAIM);

      const patch = {
        status: claimed.status,
        claimedAt: nowIso,
        attempts: (invoice.attempts || 0) + 1,
        createTriedAt: invoice.createTriedAt || nowIso,
        updatedAt: nowIso
      };
      tx.update(ref, patch);
      // firstTriedAt is set when an earlier try may already have created it.
      return {
        id: invoiceId, ...invoice, ...patch, firstTriedAt: qbMayHold(invoice) ? (invoice.createTriedAt || invoice.createdAt) : null
      };
    });
  };

  // Applies one invoice event (via the state machine) with extra field
  // updates, settling the registration-fee record when payment/void lands.
  const applyInvoiceEvent = async ({ invoiceId, event, patch = {}, actor, quickbooksRequestId = null, detail = {} }) => {
    const ref = col('invoices').doc(invoiceId);
    const V = states.INVOICE_EVENTS;
    return db.runTransaction(async (tx) => {
      const snap = await tx.get(ref);
      if (!snap.exists) throw new StoreError('not_found', 'Invoice not found.');
      const invoice = snap.data();

      let feeRef = null;
      let feeSnap = null;
      if (invoice.kind === 'registration' && invoice.feeKey
        && (event === V.BALANCE_ZERO || event === V.VOIDED || event === V.MISSING_IN_QUICKBOOKS)) {
        feeRef = col('fees').doc(invoice.feeKey);
        feeSnap = await tx.get(feeRef);
      }

      let next;
      try {
        next = states.transitionInvoiceStatus(invoice.status, event, {
          sendAttempts: invoice.sendAttempts || 0,
          hasQuickbooksInvoice: Boolean(invoice.quickbooksInvoiceId || patch.quickbooksInvoiceId)
        });
      } catch (error) {
        if (error instanceof states.InvalidTransition) throw new StoreError('precondition', error.message);
        throw error;
      }

      const now = clock();
      const update = {
        ...patch,
        status: next.status,
        syncGeneration: (invoice.syncGeneration || 0) + next.generationDelta,
        sendAttempts: next.resetSendAttempts ? 0 : (invoice.sendAttempts || 0) + next.sendAttemptsDelta,
        updatedAt: now,
        lastSyncedAt: now
      };
      if (next.status !== 'syncing') update.claimedAt = null;
      if (next.status === 'paid') update.paidAt = now;
      if (next.status === 'sent' && !invoice.sentAt) update.sentAt = now;
      if (event === V.STAFF_RETRY) {
        update.attempts = 0;
        update.lastError = null;
      }
      tx.update(ref, update);

      let feeStatus = null;
      if (feeRef && feeSnap.exists) {
        const feeData = feeSnap.data();
        if (next.status === 'paid' && feeData.status === 'invoiced') {
          tx.update(feeRef, { status: 'paid', paidAt: now });
          feeStatus = 'paid';
        } else if (next.status === 'void' && feeData.status === 'invoiced') {
          tx.update(feeRef, { status: 'void' });
          feeStatus = 'void';
        }
      }

      const auditType = INVOICE_EVENT_AUDIT[event]
        || (event === V.SEND_FAILED && next.status === 'failed' ? 'invoice_failed' : null);
      if (auditType) {
        writeAudit(tx, {
          actor,
          type: auditType,
          invoiceId,
          quickbooksRequestId,
          quickbooksInvoiceId: update.quickbooksInvoiceId || invoice.quickbooksInvoiceId || null,
          reason: update.lastError || null,
          detail: { event, from: invoice.status, to: next.status, ...detail }
        });
      }

      return {
        invoice: { id: invoiceId, ...invoice, ...update },
        feeKey: invoice.feeKey || null,
        feeStatus
      };
    });
  };

  // Remembers (once) that an enrollment is waiting on a fee level that no
  // longer exists, so the audit trail records it once, not every 15 minutes.
  const markFeeTierMissing = async (enrollmentId) => {
    await col('enrollments').doc(enrollmentId).update({ feeTierMissingAt: clock() });
  };

  // Staff re-issue a registration fee whose invoice was voided in
  // QuickBooks: dropping the void fee record lets the next reconcile invoice
  // it again.
  const releaseVoidedFee = async ({ feeKey, actor }) => {
    const feeRef = col('fees').doc(feeKey);
    await db.runTransaction(async (tx) => {
      const snap = await tx.get(feeRef);
      if (!snap.exists || snap.data().status !== 'void') {
        throw new StoreError('precondition', 'Only a voided registration fee can be re-issued.');
      }
      tx.delete(feeRef);
      writeAudit(tx, { actor, type: 'fee_reissued', studentId: snap.data().studentId, detail: { feeKey } });
    });
  };

  // "Leave void": staff decided a voided tuition invoice should not be
  // billed again, so it stops counting as work waiting.
  const acknowledgeVoidedInvoice = async ({ invoiceId, actor }) => {
    const ref = col('invoices').doc(invoiceId);
    await db.runTransaction(async (tx) => {
      const snap = await tx.get(ref);
      if (!snap.exists) throw new StoreError('not_found', 'Invoice not found.');
      const invoice = snap.data();
      if (invoice.status !== 'void' || (invoice.kind !== 'tuition' && invoice.qbMayExist !== true)) {
        throw new StoreError('precondition', 'Only a voided tuition invoice, or one that may still exist in QuickBooks, can be marked as handled.');
      }
      tx.update(ref, { acknowledgedAt: clock(), updatedAt: clock() });
      writeAudit(tx, { actor, type: 'invoice_acknowledged', invoiceId });
    });
  };

  // Voided tuition invoices nobody has decided about (bill again / leave
  // void), plus voids withdrawn after a create attempt that staff must check
  // in QuickBooks.
  const countVoidedAwaitingDecision = async () => {
    const snap = await col('invoices')
      .where('status', '==', 'void')
      .where('kind', '==', 'tuition')
      .where('rebilledAt', '==', null)
      .where('acknowledgedAt', '==', null)
      .count()
      .get();
    const mayExist = await col('invoices')
      .where('status', '==', 'void')
      .where('qbMayExist', '==', true)
      .limit(200)
      .get();
    const extra = mayExist.docs.filter((doc) => {
      const invoice = doc.data();
      return invoice.kind !== 'tuition' && !invoice.acknowledgedAt;
    }).length;
    return snap.data().count + extra;
  };

  // A fee was settled another way while its invoice was being created in
  // QuickBooks: hold it so it is never emailed and staff see it needs voiding.
  const flagInvoiceFeeWaived = async (invoiceId) => {
    await col('invoices').doc(invoiceId).update({ feeWaived: true, updatedAt: clock() });
  };

  // Marks an invoice whose QuickBooks total differs from the sum of our
  // lines, so the mismatch is flagged once and shown to staff.
  // What QuickBooks says about an open invoice right now. Written only when it
  // changed, and without touching updatedAt, which orders the send queue.
  const recordQuickbooksAmounts = async (invoice, { totalCents, balanceCents }) => {
    if (invoice.quickbooksTotalCents === totalCents && invoice.quickbooksBalanceCents === balanceCents) return;
    await col('invoices').doc(invoice.id).update({
      quickbooksTotalCents: money.assertCents(totalCents, 'Invoice total'),
      quickbooksBalanceCents: money.assertCents(balanceCents, 'Invoice balance')
    });
  };

  const flagAmountMismatch = async (invoiceId) => {
    await col('invoices').doc(invoiceId).update({ amountMismatch: true, updatedAt: clock() });
  };

  // ------------------------------------------------- registration requests ---

  // Transactional so two simultaneous submissions for the same family and
  // student merge into one request instead of creating duplicates.
  const createRegistrationRequest = async (request) => {
    return db.runTransaction(async (tx) => {
      const existing = await tx.get(col('requests')
        .where('normalizedEmail', '==', request.normalizedEmail)
        .where('status', '==', 'new'));
      const same = existing.docs.find((doc) => (
        doc.data().normalizedStudentName === request.normalizedStudentName
      ));
      if (same) {
        const merged = Array.from(new Set([...(same.data().classIds || []), ...request.classIds])).slice(0, MAX_REQUEST_CLASSES);
        tx.update(same.ref, { classIds: merged, lastSubmittedAt: clock() });
        return { id: same.id, created: false };
      }
      const ref = col('requests').doc();
      tx.set(ref, {
        ...request,
        status: 'new',
        staffNotifiedAt: null,
        createdAt: clock(),
        lastSubmittedAt: clock(),
        resolvedAt: null,
        resolvedBy: null,
        resultRef: null
      });
      return { id: ref.id, created: true };
    });
  };

  const listRegistrationRequests = async ({ status = 'new' } = {}) => {
    // Newest first, so a flood of old requests never hides recent ones.
    const snap = await col('requests').where('status', '==', status).orderBy('createdAt', 'desc').limit(LIST_LIMIT).get();
    const rows = snap.docs.map(withId);
    if (status === 'new') {
      // An approval whose instance died mid-way is shown again, as new.
      const processing = await col('requests').where('status', '==', 'processing').limit(100).get();
      rows.push(...processing.docs.map(withId).filter(isStaleClaim).map((row) => ({ ...row, status: 'new' })));
    }
    return rows.sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
  };

  // Abandoned approvals read as new here too, or staff could see one in the
  // list and be told it was already handled.
  const getRegistrationRequest = async (requestId) => {
    const request = withId(await col('requests').doc(requestId).get());
    return request && isStaleClaim(request) ? { ...request, status: 'new' } : request;
  };

  // Approving has side effects (student, enrollments, invoices), so the
  // request is claimed first: a double-click or second tab gets a conflict
  // instead of running the whole thing twice.
  // Returns the request as claimed: a family may have added a class since the
  // caller read it.
  const claimRegistrationRequest = async ({ requestId, actor }) => {
    const ref = col('requests').doc(requestId);
    return db.runTransaction(async (tx) => {
      const snap = await tx.get(ref);
      if (!snap.exists) throw new StoreError('not_found', 'Registration request not found.');
      if (snap.data().status !== 'new' && !isStaleClaim(snap.data())) {
        throw new StoreError('conflict', 'This registration request was already handled.');
      }
      tx.update(ref, { status: 'processing', claimedAt: clock(), claimedBy: actor });
      return withId(snap);
    });
  };

  const releaseRegistrationRequest = async ({ requestId }) => {
    const ref = col('requests').doc(requestId);
    await db.runTransaction(async (tx) => {
      const snap = await tx.get(ref);
      if (snap.exists && snap.data().status === 'processing') tx.update(ref, { status: 'new', claimedAt: null });
    });
  };

  const resolveRegistrationRequest = async ({ requestId, status, actor, resultRef = null }) => {
    const ref = col('requests').doc(requestId);
    return db.runTransaction(async (tx) => {
      const snap = await tx.get(ref);
      if (!snap.exists) throw new StoreError('not_found', 'Registration request not found.');
      // Only whoever claimed it may finish it. A dismissal claims nothing, so it
      // must not land on a request someone is turning into a lead or student.
      const { status: current } = snap.data();
      const open = status === 'dismissed' ? current === 'new' || isStaleClaim(snap.data()) : current === 'new' || current === 'processing';
      if (!open) {
        throw new StoreError('conflict', 'This registration request was already handled.');
      }
      tx.update(ref, { status, resolvedAt: clock(), resolvedBy: actor, resultRef });
      writeAudit(tx, { actor, type: 'request_resolved', detail: { requestId, status, resultRef } });
    });
  };

  // ------------------------------------------------------- staff alerts ---

  const listUnnotified = async () => {
    const [requests, enrollments] = await Promise.all([
      col('requests').where('staffNotifiedAt', '==', null).limit(100).get(),
      col('enrollments').where('source', '==', 'public').where('staffNotifiedAt', '==', null).limit(100).get()
    ]);
    return {
      requests: requests.docs.map(withId),
      enrollments: enrollments.docs.map(withId)
    };
  };

  const markNotified = async ({ requestIds = [], enrollmentIds = [] }) => {
    const now = clock();
    const batch = db.batch();
    for (const id of requestIds) batch.update(col('requests').doc(id), { staffNotifiedAt: now });
    for (const id of enrollmentIds) batch.update(col('enrollments').doc(id), { staffNotifiedAt: now });
    if (requestIds.length + enrollmentIds.length > 0) await batch.commit();
  };

  // -------------------------------------------------------------- audit ---

  const listAuditEvents = async ({ enrollmentId = null, invoiceId = null, classId = null, limit = 100 }) => {
    let query = col('audit');
    if (enrollmentId) query = query.where('enrollmentId', '==', enrollmentId);
    else if (invoiceId) query = query.where('invoiceId', '==', invoiceId);
    else if (classId) query = query.where('classId', '==', classId);
    else throw new StoreError('invalid', 'An enrollment, invoice or class id is required.');
    const snap = await query.orderBy('at', 'desc').limit(limit).get();
    return snap.docs.map(withId);
  };

  return {
    appendAuditEvent,
    getClass,
    listClasses,
    createClass,
    updateClass,
    setSessionCancelled,
    getEnrollment,
    listEnrollmentsForClass,
    listEnrollmentsByStatus,
    getBilledPeriodKeys,
    enrollStudent,
    applyEnrollmentEvent,
    markBillingSettled,
    setClassStatus,
    listEnrollmentsByFeeKey,
    countInvoicesByStatus,
    countHeldFeeInvoices,
    countRegistrationRequests,
    rebillVoidedInvoice,
    markFeeTierMissing,
    releaseVoidedFee,
    acknowledgeVoidedInvoice,
    countVoidedAwaitingDecision,
    activateEnrollmentsForFee,
    waiveRegistrationFee,
    upgradeFee,
    recountSeats,
    getFee,
    createRegistrationFeeInvoice,
    createTuitionInvoice,
    getInvoice,
    listInvoices,
    listInvoicesByStatus,
    claimInvoiceForSync,
    applyInvoiceEvent,
    flagAmountMismatch,
    recordQuickbooksAmounts,
    flagInvoiceFeeWaived,
    listOpenClassDocs,
    hasSchoolYearData,
    createRegistrationRequest,
    listRegistrationRequests,
    getRegistrationRequest,
    claimInvoiceForSend,
    releaseInvoiceSend,
    claimRegistrationRequest,
    releaseRegistrationRequest,
    resolveRegistrationRequest,
    listUnnotified,
    markNotified,
    listAuditEvents
  };
};

module.exports = { createClassStore, StoreError };
