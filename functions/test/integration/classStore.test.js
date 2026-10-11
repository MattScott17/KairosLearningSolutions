'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { EMULATOR, db, uid, makeClock, makeClassValue } = require('./helpers');

if (!EMULATOR) {
  test('classStore integration tests (skipped: Firestore emulator not running)', { skip: 'run via npm run test:integration' }, () => {});
} else {
  const { createClassStore, StoreError } = require('../../classStore');
  const { ENROLLMENT_EVENTS: E, INVOICE_EVENTS: V } = require('../../classStates');

  const makeStore = (clockHelper = makeClock()) => createClassStore({ db, clock: clockHelper.clock });

  const enroll = (store, classId, studentId, overrides = {}) => store.enrollStudent({
    classId,
    studentId,
    studentName: `Student ${studentId}`,
    familyEmail: `${studentId}@example.com`,
    source: 'admin',
    actor: 'owner:test',
    startDate: '2026-10-13',
    billingEnabled: false,
    schoolYear: '2026-27',
    ...overrides
  });

  test('capacity: five concurrent enrollments for one seat seat exactly one', async () => {
    const store = makeStore();
    const cls = await store.createClass({ value: makeClassValue({ capacity: 1 }), actor: 'owner:test' });
    const ids = Array.from({ length: 5 }, () => uid('stu'));

    const results = await Promise.all(ids.map((studentId) => enroll(store, cls.id, studentId)));

    const outcomes = results.map((r) => r.outcome).sort();
    assert.deepEqual(outcomes, ['enrolled', 'waitlisted', 'waitlisted', 'waitlisted', 'waitlisted']);
    const after = await store.getClass(cls.id);
    assert.equal(after.seatsTaken, 1);
    assert.equal(after.waitlistCount, 4);
    const recount = await store.recountSeats({ classId: cls.id, actor: 'owner:test' });
    assert.deepEqual(recount, { seatsTaken: 1, waitlistCount: 4 });
  });

  test('capacity: a two-class submission never over-fills either class', async () => {
    const store = makeStore();
    const a = await store.createClass({ value: makeClassValue({ capacity: 1, name: 'A' }), actor: 'owner:test' });
    const b = await store.createClass({ value: makeClassValue({ capacity: 1, name: 'B' }), actor: 'owner:test' });
    const students = [uid('s'), uid('s'), uid('s')];

    await Promise.all(students.flatMap((studentId) => [
      enroll(store, a.id, studentId),
      enroll(store, b.id, studentId)
    ]));

    for (const classId of [a.id, b.id]) {
      const cls = await store.getClass(classId);
      assert.equal(cls.seatsTaken, 1);
      assert.equal(cls.waitlistCount, 2);
    }
  });

  test('enrolling twice is a no-op and counters do not move', async () => {
    const store = makeStore();
    const cls = await store.createClass({ value: makeClassValue(), actor: 'owner:test' });
    const studentId = uid('stu');
    const first = await enroll(store, cls.id, studentId);
    const second = await enroll(store, cls.id, studentId);
    assert.equal(first.outcome, 'enrolled');
    assert.equal(second.outcome, 'existing');
    assert.equal((await store.getClass(cls.id)).seatsTaken, 1);
  });

  test('a dry run returns the real outcome and writes nothing', async () => {
    const store = makeStore();
    const cls = await store.createClass({ value: makeClassValue({ capacity: 1 }), actor: 'owner:test' });
    const studentId = uid('stu');

    const dry = await enroll(store, cls.id, studentId, { dryRun: true });
    assert.equal(dry.dryRun, true);
    assert.equal(await store.getEnrollment(`${cls.id}__${studentId}`), null);
    assert.equal((await store.getClass(cls.id)).seatsTaken, 0);

    const real = await enroll(store, cls.id, studentId);
    assert.equal(real.outcome, dry.outcome);
    assert.equal(real.enrollment.status, dry.enrollment.status);
    assert.equal(real.seatsTaken, dry.seatsTaken);
  });

  test('registration fee: concurrent callers create exactly one fee record and invoice', async () => {
    const store = makeStore();
    const studentId = uid('stu');
    const results = await Promise.all(Array.from({ length: 6 }, () => store.createRegistrationFeeInvoice({
      studentId, studentName: 'Ava Lee', familyEmail: 'ava@example.com',
      schoolYear: '2026-27', tierId: 'standard', amountCents: 7500, actor: 'job:test'
    })));
    assert.equal(results.filter((r) => r.created).length, 1);

    const feeKey = `${studentId}__2026-27`;
    const invoices = await db.collection('invoices').where('feeKey', '==', feeKey).get();
    assert.equal(invoices.size, 1);
    assert.equal(invoices.docs[0].data().lines[0].amountCents, 7500);
    const fee = await store.getFee(feeKey);
    assert.equal(fee.status, 'invoiced');
    assert.equal('amountCents' in fee, false, 'the amount must live only in the invoice line');
  });

  test('a paid or waived fee seats new enrollments as active; an invoiced fee as awaiting', async () => {
    const store = makeStore();
    const cls = await store.createClass({ value: makeClassValue(), actor: 'owner:test' });

    const paidStudent = uid('stu');
    const fee = await store.createRegistrationFeeInvoice({
      studentId: paidStudent, studentName: 'P', familyEmail: 'p@example.com',
      schoolYear: '2026-27', tierId: 'standard', amountCents: 7500, actor: 'job:test'
    });
    const first = await enroll(store, cls.id, paidStudent, { billingEnabled: true });
    assert.equal(first.enrollment.status, 'pending_payment');

    // Drive the invoice to paid; the fee flips and the enrollment activates.
    const invoiceId = fee.invoice.id;
    await store.claimInvoiceForSync({ invoiceId, actor: 'job:test' });
    await store.applyInvoiceEvent({ invoiceId, event: V.QB_CREATED, patch: { quickbooksInvoiceId: '501' }, actor: 'job:test' });
    await store.applyInvoiceEvent({ invoiceId, event: V.QB_SENT, patch: {}, actor: 'job:test' });
    const paid = await store.applyInvoiceEvent({ invoiceId, event: V.BALANCE_ZERO, patch: {}, actor: 'job:test' });
    assert.equal(paid.feeStatus, 'paid');
    const activated = await store.activateEnrollmentsForFee({ feeKey: paid.feeKey, event: E.FEE_PAID, actor: 'job:test' });
    assert.equal(activated, 1);
    assert.equal((await store.getEnrollment(first.enrollment.id)).status, 'active');

    // A second class in the same year is active immediately — no new fee.
    const second = await store.createClass({ value: makeClassValue({ name: 'Math' }), actor: 'owner:test' });
    const again = await enroll(store, second.id, paidStudent, { billingEnabled: true });
    assert.equal(again.enrollment.status, 'active');

    // A waived fee behaves the same.
    const waivedStudent = uid('stu');
    await store.waiveRegistrationFee({
      studentId: waivedStudent, familyEmail: 'w@example.com', schoolYear: '2026-27', reason: 'Scholarship', actor: 'owner:test'
    });
    const waived = await enroll(store, cls.id, waivedStudent, { billingEnabled: true });
    assert.equal(waived.enrollment.status, 'active');
  });

  test('waiving a fee activates awaiting enrollments, requires a reason, and refuses a paid fee', async () => {
    const store = makeStore();
    const cls = await store.createClass({ value: makeClassValue(), actor: 'owner:test' });
    const studentId = uid('stu');
    const enrolled = await enroll(store, cls.id, studentId, { billingEnabled: true });
    assert.equal(enrolled.enrollment.status, 'pending_payment');

    await assert.rejects(() => store.waiveRegistrationFee({
      studentId, familyEmail: 'a@b.co', schoolYear: '2026-27', reason: '  ', actor: 'owner:test'
    }), (error) => error instanceof StoreError && error.code === 'invalid');

    const waived = await store.waiveRegistrationFee({
      studentId, familyEmail: 'a@b.co', schoolYear: '2026-27', reason: 'Sibling discount', actor: 'owner:test'
    });
    assert.equal(waived.activated, 1);
    assert.equal((await store.getEnrollment(enrolled.enrollment.id)).status, 'active');

    const feeKey = `${studentId}__2026-27`;
    await db.collection('registrationFees').doc(feeKey).update({ status: 'paid' });
    await assert.rejects(() => store.waiveRegistrationFee({
      studentId, familyEmail: 'a@b.co', schoolYear: '2026-27', reason: 'again', actor: 'owner:test'
    }), (error) => error.code === 'conflict');
  });

  test('drop releases the seat, promote needs a free seat, reinstate is staff-only', async () => {
    const store = makeStore();
    const cls = await store.createClass({ value: makeClassValue({ capacity: 1 }), actor: 'owner:test' });
    const first = uid('stu');
    const second = uid('stu');
    const a = await enroll(store, cls.id, first);
    const b = await enroll(store, cls.id, second);
    assert.equal(a.outcome, 'enrolled');
    assert.equal(b.outcome, 'waitlisted');

    await assert.rejects(
      () => store.applyEnrollmentEvent({ enrollmentId: b.enrollment.id, event: E.PROMOTE, actor: 'owner:test' }),
      (error) => error.code === 'precondition'
    );

    await store.applyEnrollmentEvent({ enrollmentId: a.enrollment.id, event: E.DROP, actor: 'owner:test', todayStr: '2026-10-20' });
    assert.equal((await store.getEnrollment(a.enrollment.id)).droppedOn, '2026-10-20');
    assert.equal((await store.getClass(cls.id)).seatsTaken, 0);

    await store.applyEnrollmentEvent({ enrollmentId: b.enrollment.id, event: E.PROMOTE, actor: 'owner:test' });
    const afterPromote = await store.getClass(cls.id);
    assert.equal(afterPromote.seatsTaken, 1);
    assert.equal(afterPromote.waitlistCount, 0);

    // Public path never reinstates a dropped student.
    const publicAttempt = await enroll(store, cls.id, first, { source: 'public' });
    assert.equal(publicAttempt.outcome, 'previously_dropped');

    // Staff reinstate: class is full again, so the student is waitlisted.
    const reinstated = await enroll(store, cls.id, first);
    assert.equal(reinstated.outcome, 'reinstated');
    assert.equal(reinstated.enrollment.status, 'waitlisted');
    assert.equal(reinstated.enrollment.droppedOn, null);
  });

  test('overriding to active needs a reason and settles the fee as waived', async () => {
    const store = makeStore();
    const cls = await store.createClass({ value: makeClassValue(), actor: 'owner:test' });
    const studentId = uid('stu');
    const enrolled = await enroll(store, cls.id, studentId, { billingEnabled: true });

    await assert.rejects(
      () => store.applyEnrollmentEvent({ enrollmentId: enrolled.enrollment.id, event: E.OVERRIDE_ACTIVATE, actor: 'owner:test' }),
      (error) => error.code === 'invalid'
    );
    await store.applyEnrollmentEvent({
      enrollmentId: enrolled.enrollment.id, event: E.OVERRIDE_ACTIVATE, actor: 'owner:test', reason: 'Paid by check'
    });
    const after = await store.getEnrollment(enrolled.enrollment.id);
    assert.equal(after.status, 'active');
    assert.equal(after.activatedReason, 'Paid by check');
    assert.equal((await store.getFee(`${studentId}__2026-27`)).status, 'waived');
  });

  test('turning billing on for an active student with no settled fee moves them to awaiting-fee', async () => {
    const store = makeStore();
    const cls = await store.createClass({ value: makeClassValue(), actor: 'owner:test' });
    const enrolled = await enroll(store, cls.id, uid('stu'), { billingEnabled: false });
    assert.equal(enrolled.enrollment.status, 'active');
    const toggled = await store.applyEnrollmentEvent({
      enrollmentId: enrolled.enrollment.id, event: E.BILLING_ENABLED, actor: 'owner:test'
    });
    assert.equal(toggled.status, 'pending_payment');
    assert.equal(toggled.billingEnabled, true);
    const off = await store.applyEnrollmentEvent({
      enrollmentId: enrolled.enrollment.id, event: E.BILLING_DISABLED, actor: 'owner:test'
    });
    assert.equal(off.status, 'active');
  });

  const dueLine = (enrollmentId, classId, periodKey, amountCents = 8000) => ({
    lineId: `${enrollmentId}:${periodKey}`,
    enrollmentId,
    classId,
    periodKey,
    description: 'Writing Lab (Oct 12–18)',
    qty: 2,
    unitCents: amountCents / 2,
    amountCents
  });

  test('tuition invoices: concurrent creation bills each period once and locks the class', async () => {
    const store = makeStore();
    const cls = await store.createClass({ value: makeClassValue(), actor: 'owner:test' });
    const studentId = uid('stu');
    const enrolled = await enroll(store, cls.id, studentId);
    const lines = [dueLine(enrolled.enrollment.id, cls.id, 'weekly:2026-10-12:2026-10-18')];

    const results = await Promise.all(Array.from({ length: 4 }, () => store.createTuitionInvoice({
      familyEmail: 'fam@example.com', lines, runKey: '2026-10-12', actor: 'job:test'
    })));
    assert.equal(results.filter((r) => r.created).length, 1);
    assert.deepEqual((await store.getBilledPeriodKeys(enrolled.enrollment.id)), ['weekly:2026-10-12:2026-10-18']);

    const invoices = await db.collection('invoices').where('familyEmail', '==', 'fam@example.com').get();
    assert.equal(invoices.size, 1);
    assert.equal('totalCents' in invoices.docs[0].data(), false, 'no stored total');
    assert.equal((await store.getClass(cls.id)).billingLockedAt !== null, true);

    // Locked: schedule/price edits are refused; seats, room etc. still change.
    const current = await store.getClass(cls.id);
    const value = { ...makeClassValue(), pricing: { model: 'per_session', amountCents: 5000 } };
    await assert.rejects(() => store.updateClass({ classId: cls.id, value, actor: 'owner:test' }),
      (error) => error.code === 'precondition');
    const roomChange = { ...makeClassValue(), capacity: 12, roomId: 'room1' };
    const updated = await store.updateClass({ classId: cls.id, value: roomChange, actor: 'owner:test' });
    assert.equal(updated.capacity, 12);
    assert.equal(current.pricing.amountCents, 4000);

    // A second call with a fresh line for a new period works; the old is skipped.
    const second = await store.createTuitionInvoice({
      familyEmail: 'fam@example.com',
      lines: [...lines, dueLine(enrolled.enrollment.id, cls.id, 'weekly:2026-10-19:2026-10-25')],
      runKey: '2026-10-19', actor: 'job:test'
    });
    assert.equal(second.created, true);
    assert.equal(second.invoice.lines.length, 1);
  });

  test('seats cannot be set below the number already taken', async () => {
    const store = makeStore();
    const cls = await store.createClass({ value: makeClassValue({ capacity: 3 }), actor: 'owner:test' });
    await enroll(store, cls.id, uid('s'));
    await enroll(store, cls.id, uid('s'));
    await assert.rejects(
      () => store.updateClass({ classId: cls.id, value: makeClassValue({ capacity: 1 }), actor: 'owner:test' }),
      (error) => error.code === 'precondition'
    );
  });

  test('cancelling a session: allowed before billing, refused inside an invoiced period', async () => {
    const store = makeStore();
    const cls = await store.createClass({ value: makeClassValue(), actor: 'owner:test' });
    const enrolled = await enroll(store, cls.id, uid('stu'));

    const cancelled = await store.setSessionCancelled({ classId: cls.id, date: '2026-10-20', cancelled: true, actor: 'owner:test' });
    assert.deepEqual(cancelled.cancelledDates, ['2026-10-20']);
    await assert.rejects(
      () => store.setSessionCancelled({ classId: cls.id, date: '2026-10-21', cancelled: true, actor: 'owner:test' }),
      (error) => error.code === 'invalid'
    );

    await store.createTuitionInvoice({
      familyEmail: 'f@example.com',
      lines: [dueLine(enrolled.enrollment.id, cls.id, 'weekly:2026-10-26:2026-11-01')],
      runKey: '2026-10-26', actor: 'job:test'
    });
    await assert.rejects(
      () => store.setSessionCancelled({ classId: cls.id, date: '2026-10-27', cancelled: true, actor: 'owner:test' }),
      (error) => error.code === 'conflict'
    );
    // A different, unbilled week is still fine.
    await store.setSessionCancelled({ classId: cls.id, date: '2026-11-05', cancelled: true, actor: 'owner:test' });
  });

  test('sync claims: only one of many concurrent claimants wins, and a stale claim is reclaimed', async () => {
    const clockHelper = makeClock('2026-10-10T12:00:00.000Z');
    const store = makeStore(clockHelper);
    const created = await store.createRegistrationFeeInvoice({
      studentId: uid('stu'), studentName: 'X', familyEmail: 'x@example.com',
      schoolYear: '2026-27', tierId: 'standard', amountCents: 7500, actor: 'job:test'
    });
    const invoiceId = created.invoice.id;

    const claims = await Promise.all(Array.from({ length: 5 }, () => store.claimInvoiceForSync({ invoiceId, actor: 'job:test' })));
    assert.equal(claims.filter(Boolean).length, 1);

    // Still within the TTL: nobody else may claim.
    clockHelper.advanceMinutes(1);
    assert.equal(await store.claimInvoiceForSync({ invoiceId, actor: 'job:test' }), null);

    // After the TTL the claim is reclaimed.
    clockHelper.advanceMinutes(5);
    const reclaimed = await store.claimInvoiceForSync({ invoiceId, actor: 'job:test' });
    assert.equal(reclaimed.status, 'syncing');
    assert.equal(reclaimed.attempts, 2);
  });

  test('invoice events follow the state machine and refuse forbidden transitions', async () => {
    const store = makeStore();
    const created = await store.createRegistrationFeeInvoice({
      studentId: uid('stu'), studentName: 'X', familyEmail: 'x@example.com',
      schoolYear: '2026-27', tierId: 'standard', amountCents: 7500, actor: 'job:test'
    });
    const invoiceId = created.invoice.id;
    await assert.rejects(
      () => store.applyInvoiceEvent({ invoiceId, event: V.BALANCE_ZERO, actor: 'job:test' }),
      (error) => error instanceof StoreError && error.code === 'precondition'
    );
    await store.claimInvoiceForSync({ invoiceId, actor: 'job:test' });
    const failed = await store.applyInvoiceEvent({
      invoiceId, event: V.VALIDATION_ERROR, patch: { lastError: 'nope' }, actor: 'job:test'
    });
    assert.equal(failed.invoice.status, 'failed');
    const retried = await store.applyInvoiceEvent({ invoiceId, event: V.STAFF_RETRY, actor: 'owner:test' });
    assert.equal(retried.invoice.status, 'pending');
    assert.equal(retried.invoice.syncGeneration, 1);
    assert.equal(retried.invoice.lastError, null);

    const events = await store.listAuditEvents({ invoiceId });
    assert.ok(events.some((e) => e.type === 'invoice_failed'));
    assert.ok(events.some((e) => e.type === 'invoice_retried'));
  });

  test('registration requests de-duplicate by email and student, and resolve once', async () => {
    const store = makeStore();
    const email = `${uid('p')}@example.com`;
    const base = {
      email, normalizedEmail: email, contactName: 'Pat', contactPhone: '',
      studentName: 'Sam', normalizedStudentName: 'sam', classIds: ['c1'],
      reason: 'unknown_email', raw: {}, ipHash: 'h', honeypotTripped: false
    };
    const first = await store.createRegistrationRequest(base);
    const second = await store.createRegistrationRequest({ ...base, classIds: ['c2'] });
    assert.equal(first.created, true);
    assert.equal(second.created, false);
    assert.equal(second.id, first.id);
    const merged = await store.getRegistrationRequest(first.id);
    assert.deepEqual(merged.classIds.sort(), ['c1', 'c2']);

    await store.resolveRegistrationRequest({ requestId: first.id, status: 'dismissed', actor: 'owner:test' });
    await assert.rejects(
      () => store.resolveRegistrationRequest({ requestId: first.id, status: 'approved', actor: 'owner:test' }),
      (error) => error.code === 'conflict'
    );
  });
}
