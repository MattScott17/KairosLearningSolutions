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

const COLLECTIONS = {
  classes: 'classes',
  enrollments: 'enrollments',
  fees: 'registrationFees',
  invoices: 'invoices',
  audit: 'classAuditEvents',
  requests: 'registrationRequests'
};

const LIST_LIMIT = 500;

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

const sameJson = (a, b) => JSON.stringify(a) === JSON.stringify(b);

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

  const appendAuditEvent = async (event) => {
    await col('audit').doc().set(auditDoc(event));
  };

  // ------------------------------------------------------------- classes ---

  const getClass = async (classId) => withId(await col('classes').doc(classId).get());

  const listClasses = async () => {
    const snap = await col('classes').limit(LIST_LIMIT).get();
    return snap.docs.map(withId);
  };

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
        const changed = LOCKED_CLASS_FIELDS.filter((field) => !sameJson(existing[field], value[field]));
        if (changed.length > 0) {
          throw new StoreError('precondition', 'Prices, invoicing and the schedule are locked because invoices have already been created for this class.');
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
      const dayOfWeek = new Date(`${date}T00:00:00Z`).getUTCDay() || 7;
      if (date < cls.startDate || date > cls.endDate || !weekdays.includes(dayOfWeek)) {
        throw new StoreError('invalid', 'That date is not one of this class’s meeting days.');
      }
      const alreadyCancelled = (cls.cancelledDates || []).includes(date);
      if (cancelled === alreadyCancelled) {
        return { id: classId, ...cls };
      }

      const periodKey = billing.getPeriodKeyForDate(cls, date);
      if (cls.billingLockedAt && periodKey) {
        const enrollmentsSnap = await tx.get(col('enrollments').where('classId', '==', classId));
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

  const listEnrollmentsByStatus = async (status, { billingEnabled } = {}) => {
    let query = col('enrollments').where('status', '==', status);
    if (billingEnabled !== undefined) query = query.where('billingEnabled', '==', billingEnabled);
    const snap = await query.limit(LIST_LIMIT).get();
    return snap.docs.map(withId);
  };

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
    const feeKey = schoolYear ? billing.getRegistrationFeeKey(studentId, schoolYear) : null;
    const feeRef = feeKey ? col('fees').doc(feeKey) : null;

    return db.runTransaction(async (tx) => {
      const classSnap = await tx.get(classRef);
      const enrollmentSnap = await tx.get(enrollmentRef);
      const feeSnap = feeRef ? await tx.get(feeRef) : null;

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

      const feeState = feeSnap && feeSnap.exists ? feeSnap.data().status : 'none';
      const seatsTaken = cls.seatsTaken || 0;
      const waitlistCount = cls.waitlistCount || 0;
      const seatAvailable = cls.capacity === null || cls.capacity === undefined || seatsTaken < cls.capacity;

      const event = existing ? states.ENROLLMENT_EVENTS.REINSTATE : states.ENROLLMENT_EVENTS.ENROLL;
      const next = states.transitionEnrollmentStatus(existing ? 'dropped' : null, event, {
        seatAvailable,
        billingEnabled: Boolean(billingEnabled),
        feeState
      });

      const now = clock();
      const fields = {
        familyEmail,
        contactName,
        status: next.status,
        startDate,
        droppedOn: null,
        billingEnabled: Boolean(billingEnabled),
        billingSettledAt: null,
        registrationFeeKey: feeKey,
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
      writeAudit(tx, {
        actor,
        type: existing ? 'enrollment_reinstated' : 'enrolled',
        classId,
        enrollmentId: enrollmentRef.id,
        studentId,
        detail: { status: next.status, source, billingEnabled: Boolean(billingEnabled) }
      });
      return result;
    });
  };

  // Applies one non-enrolling event (promote, fee paid/waived, override,
  // drop, billing on/off) to an existing enrollment.
  const applyEnrollmentEvent = async ({ enrollmentId, event, actor, reason = null, todayStr = null }) => {
    const enrollmentRef = col('enrollments').doc(enrollmentId);
    const E = states.ENROLLMENT_EVENTS;

    if (event === E.OVERRIDE_ACTIVATE && !(reason && reason.trim())) {
      throw new StoreError('invalid', 'A reason is required to activate an enrollment without payment.');
    }
    if (event === E.DROP && !billing.isDateString(todayStr)) {
      throw new StoreError('invalid', 'Dropping an enrollment needs today’s date.');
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
      const feeState = feeSnap && feeSnap.exists ? feeSnap.data().status : 'none';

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
      if (event === E.DROP) patch.droppedOn = todayStr;
      if (event === E.OVERRIDE_ACTIVATE) patch.activatedReason = reason.trim();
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
          schoolYear: enrollment.registrationFeeKey.split('__')[1] || null,
          tierId: feeSnap.exists ? feeSnap.data().tierId : null,
          status: 'waived',
          invoiceId: feeSnap.exists ? feeSnap.data().invoiceId : null,
          waivedReason: reason.trim(),
          createdAt: feeSnap.exists ? feeSnap.data().createdAt : now,
          paidAt: null
        }, { merge: true });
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
  const markBillingSettled = async (enrollmentId) => {
    await col('enrollments').doc(enrollmentId).update({ billingSettledAt: clock() });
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
    return activated;
  };

  // Staff waives the fee for a student's school year (reason required),
  // settling it whether or not an invoice was ever created.
  const waiveRegistrationFee = async ({ studentId, familyEmail, schoolYear, reason, actor }) => {
    if (!(reason && reason.trim())) {
      throw new StoreError('invalid', 'A reason is required to waive a registration fee.');
    }
    const feeKey = billing.getRegistrationFeeKey(studentId, schoolYear);
    const feeRef = col('fees').doc(feeKey);
    await db.runTransaction(async (tx) => {
      const snap = await tx.get(feeRef);
      const now = clock();
      if (snap.exists && snap.data().status === 'paid') {
        throw new StoreError('conflict', 'This registration fee has already been paid.');
      }
      if (snap.exists && snap.data().status === 'waived') return;
      tx.set(feeRef, {
        studentId,
        familyEmail,
        schoolYear,
        tierId: snap.exists ? snap.data().tierId : null,
        status: 'waived',
        invoiceId: snap.exists ? snap.data().invoiceId : null,
        waivedReason: reason.trim(),
        createdAt: snap.exists ? snap.data().createdAt : now,
        paidAt: null
      }, { merge: true });
      writeAudit(tx, { actor, type: 'fee_waived', studentId, reason: reason.trim(), detail: { feeKey, schoolYear } });
    });
    const activated = await activateEnrollmentsForFee({
      feeKey, event: states.ENROLLMENT_EVENTS.FEE_WAIVED, actor
    });
    return { feeKey, activated };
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
    attempts: 0,
    sendAttempts: 0,
    syncGeneration: 0,
    lastError: null,
    createdAt: clock(),
    updatedAt: clock(),
    sentAt: null,
    paidAt: null,
    lastSyncedAt: null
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

  // Creates one tuition invoice for a family from lines that are not yet
  // billed. Each line's billed-period marker is written in the same
  // transaction as the invoice, so a retry/double-fire bills nothing twice.
  const createTuitionInvoice = async ({ familyEmail, lines, runKey, actor }) => {
    if (!lines || lines.length === 0) return { created: false, reason: 'no_lines' };

    const markerRefs = lines.map((line) => (
      col('enrollments').doc(line.enrollmentId).collection('billedPeriods').doc(line.periodKey)
    ));
    const classIds = Array.from(new Set(lines.map((line) => line.classId)));

    return db.runTransaction(async (tx) => {
      const markers = [];
      for (const ref of markerRefs) markers.push(await tx.get(ref));
      const classSnaps = [];
      for (const classId of classIds) classSnaps.push(await tx.get(col('classes').doc(classId)));

      const fresh = lines.filter((line, index) => !markers[index].exists);
      if (fresh.length === 0) return { created: false, reason: 'already_billed' };

      const invoiceRef = col('invoices').doc();
      const invoice = newInvoiceDoc({
        kind: 'tuition', familyEmail, lines: fresh.map(lineForStorage), runKey
      });
      tx.set(invoiceRef, invoice);

      const now = clock();
      for (const line of fresh) {
        const ref = col('enrollments').doc(line.enrollmentId).collection('billedPeriods').doc(line.periodKey);
        tx.set(ref, {
          invoiceId: invoiceRef.id,
          lineId: line.lineId,
          classId: line.classId,
          periodKey: line.periodKey,
          billedAt: now
        });
      }
      for (const snap of classSnaps) {
        if (snap.exists && !snap.data().billingLockedAt) {
          tx.update(snap.ref, { billingLockedAt: now });
        }
      }
      writeAudit(tx, {
        actor, type: 'invoice_queued', invoiceId: invoiceRef.id,
        detail: { lineCount: fresh.length, runKey, familyEmail }
      });
      return { created: true, invoice: { id: invoiceRef.id, ...invoice } };
    });
  };

  const getInvoice = async (invoiceId) => withId(await col('invoices').doc(invoiceId).get());

  const listInvoices = async ({ limit = 300 } = {}) => {
    const snap = await col('invoices').orderBy('createdAt', 'desc').limit(limit).get();
    return snap.docs.map(withId);
  };

  const listInvoicesByStatus = async (statuses) => {
    const results = [];
    for (const status of statuses) {
      const snap = await col('invoices').where('status', '==', status).limit(LIST_LIMIT).get();
      results.push(...snap.docs.map(withId));
    }
    return results;
  };

  // Moves a pending invoice (or one whose sync claim expired) to `syncing`
  // for this caller. Returns null when someone else holds a live claim or
  // the invoice is not in a claimable state.
  const claimInvoiceForSync = async ({ invoiceId, ttlSeconds = 120, actor }) => {
    const ref = col('invoices').doc(invoiceId);
    return db.runTransaction(async (tx) => {
      const snap = await tx.get(ref);
      if (!snap.exists) return null;
      const invoice = snap.data();
      const nowIso = clock();
      let status = invoice.status;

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
        updatedAt: nowIso
      };
      tx.update(ref, patch);
      return { id: invoiceId, ...invoice, ...patch };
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
      if (next.status === 'pending' && event === V.STAFF_RETRY) update.lastError = null;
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

  // Marks an invoice whose QuickBooks total differs from the sum of our
  // lines, so the mismatch is flagged once and shown to staff.
  const flagAmountMismatch = async (invoiceId) => {
    await col('invoices').doc(invoiceId).update({ amountMismatch: true, updatedAt: clock() });
  };

  // ------------------------------------------------- registration requests ---

  const createRegistrationRequest = async (request) => {
    const duplicate = await col('requests')
      .where('normalizedEmail', '==', request.normalizedEmail)
      .where('status', '==', 'new')
      .get();
    const same = duplicate.docs.find((doc) => (
      doc.data().normalizedStudentName === request.normalizedStudentName
    ));
    if (same) {
      const merged = Array.from(new Set([...(same.data().classIds || []), ...request.classIds])).slice(0, 5);
      await same.ref.update({ classIds: merged, lastSubmittedAt: clock() });
      return { id: same.id, created: false };
    }
    const ref = col('requests').doc();
    await ref.set({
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
  };

  const listRegistrationRequests = async ({ status = 'new' } = {}) => {
    const snap = await col('requests').where('status', '==', status).limit(LIST_LIMIT).get();
    return snap.docs.map(withId).sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
  };

  const getRegistrationRequest = async (requestId) => withId(await col('requests').doc(requestId).get());

  const resolveRegistrationRequest = async ({ requestId, status, actor, resultRef = null }) => {
    const ref = col('requests').doc(requestId);
    return db.runTransaction(async (tx) => {
      const snap = await tx.get(ref);
      if (!snap.exists) throw new StoreError('not_found', 'Registration request not found.');
      if (snap.data().status !== 'new') {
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
    const snap = await query.limit(500).get();
    return snap.docs.map(withId).sort((a, b) => (a.at < b.at ? 1 : -1)).slice(0, limit);
  };

  return {
    COLLECTIONS,
    enrollmentIdFor,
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
    activateEnrollmentsForFee,
    waiveRegistrationFee,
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
    createRegistrationRequest,
    listRegistrationRequests,
    getRegistrationRequest,
    resolveRegistrationRequest,
    listUnnotified,
    markNotified,
    listAuditEvents
  };
};

module.exports = { createClassStore, StoreError, COLLECTIONS, enrollmentIdFor };
