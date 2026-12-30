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
      () => store.applyEnrollmentEvent({ enrollmentId: b.enrollment.id, event: E.PROMOTE, actor: 'owner:test', todayStr: '2026-10-21' }),
      (error) => error.code === 'precondition'
    );

    await store.applyEnrollmentEvent({ enrollmentId: a.enrollment.id, event: E.DROP, actor: 'owner:test', todayStr: '2026-10-20' });
    assert.equal((await store.getEnrollment(a.enrollment.id)).droppedOn, '2026-10-20');
    assert.equal((await store.getClass(cls.id)).seatsTaken, 0);

    await store.applyEnrollmentEvent({ enrollmentId: b.enrollment.id, event: E.PROMOTE, actor: 'owner:test', todayStr: '2026-10-21' });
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
      enrollmentId: enrolled.enrollment.id, event: E.BILLING_ENABLED, actor: 'owner:test', todayStr: '2026-10-20'
    });
    assert.equal(toggled.status, 'pending_payment');
    assert.equal(toggled.billingEnabled, true);
    const off = await store.applyEnrollmentEvent({
      enrollmentId: enrolled.enrollment.id, event: E.BILLING_DISABLED, actor: 'owner:test', todayStr: '2026-10-21'
    });
    assert.equal(off.status, 'active');
  });

  test('billing toggles are idempotent, and off→on records a gap instead of billing the stretch', async () => {
    const store = makeStore();
    const cls = await store.createClass({ value: makeClassValue(), actor: 'owner:test' });
    const studentId = uid('stu');
    await store.waiveRegistrationFee({
      studentId, familyEmail: 'fam@example.com', schoolYear: '2026-27', reason: 'test', actor: 'owner:test'
    });
    const enrolled = await enroll(store, cls.id, studentId, { familyEmail: 'fam@example.com', billingEnabled: true });
    const id = enrolled.enrollment.id;

    const off = await store.applyEnrollmentEvent({ enrollmentId: id, event: E.BILLING_DISABLED, actor: 'o', todayStr: '2026-10-20' });
    assert.equal(off.billingEnabled, false);
    assert.equal(off.billingOffAt, '2026-10-20');
    const offAgain = await store.applyEnrollmentEvent({ enrollmentId: id, event: E.BILLING_DISABLED, actor: 'o', todayStr: '2026-10-25' });
    assert.equal(offAgain.billingOffAt, '2026-10-20', 'a repeated "off" does not move the date');

    const on = await store.applyEnrollmentEvent({ enrollmentId: id, event: E.BILLING_ENABLED, actor: 'o', todayStr: '2026-11-03' });
    assert.equal(on.billingEnabled, true);
    assert.deepEqual(on.gaps, [{ from: '2026-10-20', to: '2026-11-02' }]);
    const onAgain = await store.applyEnrollmentEvent({ enrollmentId: id, event: E.BILLING_ENABLED, actor: 'o', todayStr: '2026-11-04' });
    assert.deepEqual(onAgain.gaps, on.gaps, 'a repeated "on" adds no second gap');
  });

  test('re-enrolling a dropped student keeps their own billing flag and family email', async () => {
    const store = makeStore();
    const cls = await store.createClass({ value: makeClassValue(), actor: 'owner:test' });
    const studentId = uid('stu');
    const first = await enroll(store, cls.id, studentId, { familyEmail: 'fam@example.com', billingEnabled: false });
    await store.applyEnrollmentEvent({
      enrollmentId: first.enrollment.id, event: E.DROP, actor: 'o', todayStr: '2026-10-20'
    });
    const again = await enroll(store, cls.id, studentId, { familyEmail: 'other@example.com', billingEnabled: true });
    assert.equal(again.enrollment.status === 'dropped', false);
    assert.equal(again.enrollment.billingEnabled, false);
    assert.equal(again.enrollment.familyEmail, 'fam@example.com');
  });

  test('school year start is locked once any enrollment carries a school year', async () => {
    const store = makeStore();
    const cls = await store.createClass({ value: makeClassValue(), actor: 'owner:test' });
    await enroll(store, cls.id, uid('stu'));
    assert.equal(await store.hasSchoolYearData(), true);
  });

  // A student whose registration fee is settled, so tuition can be billed.
  const enrollSettled = async (store, classId, studentId, familyEmail) => {
    await store.waiveRegistrationFee({
      studentId, familyEmail, schoolYear: '2026-27', reason: 'test', actor: 'owner:test'
    });
    return enroll(store, classId, studentId, { familyEmail, billingEnabled: true });
  };

  test('tuition invoices: concurrent creation bills each period once and locks the class', async () => {
    const store = makeStore();
    const cls = await store.createClass({ value: makeClassValue(), actor: 'owner:test' });
    const studentId = uid('stu');
    const enrolled = await enrollSettled(store, cls.id, studentId, 'fam@example.com');
    const args = {
      familyEmail: 'fam@example.com', enrollmentIds: [enrolled.enrollment.id],
      todayStr: '2026-10-12', leadDays: 3, runKey: '2026-10-12', actor: 'job:test'
    };

    const results = await Promise.all(Array.from({ length: 4 }, () => store.createTuitionInvoice(args)));
    assert.equal(results.filter((r) => r.created).length, 1);
    assert.deepEqual((await store.getBilledPeriodKeys(enrolled.enrollment.id)), ['weekly:2026-10-12:2026-10-18']);

    const invoices = await db.collection('invoices').where('familyEmail', '==', 'fam@example.com').get();
    assert.equal(invoices.size, 1);
    assert.equal('totalCents' in invoices.docs[0].data(), false, 'no stored total');
    assert.equal(invoices.docs[0].data().lines[0].amountCents, 8000);
    assert.equal((await store.getClass(cls.id)).billingLockedAt !== null, true);

    // Locked: schedule/price edits are refused; seats, room etc. still change.
    const value = { ...makeClassValue(), pricing: { model: 'per_session', amountCents: 5000 } };
    await assert.rejects(() => store.updateClass({ classId: cls.id, value, actor: 'owner:test' }),
      (error) => error.code === 'precondition');
    const roomChange = { ...makeClassValue(), capacity: 12, roomId: 'room1' };
    const updated = await store.updateClass({ classId: cls.id, value: roomChange, actor: 'owner:test' });
    assert.equal(updated.capacity, 12);

    // A week later the next period bills; the first is not repeated.
    const second = await store.createTuitionInvoice({ ...args, todayStr: '2026-10-19', runKey: '2026-10-19' });
    assert.equal(second.created, true);
    assert.equal(second.invoice.lines.length, 1);
    assert.equal(second.invoice.lines[0].periodKey, 'weekly:2026-10-19:2026-10-25');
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
    const enrolled = await enrollSettled(store, cls.id, uid('stu'), 'f@example.com');

    const cancelled = await store.setSessionCancelled({ classId: cls.id, date: '2026-10-20', cancelled: true, actor: 'owner:test' });
    assert.deepEqual(cancelled.cancelledDates, ['2026-10-20']);
    await assert.rejects(
      () => store.setSessionCancelled({ classId: cls.id, date: '2026-10-21', cancelled: true, actor: 'owner:test' }),
      (error) => error.code === 'invalid'
    );

    // Bills the weeks of Oct 12, 19 and 26 (all due by Oct 26).
    const invoice = await store.createTuitionInvoice({
      familyEmail: 'f@example.com', enrollmentIds: [enrolled.enrollment.id],
      todayStr: '2026-10-26', leadDays: 3, runKey: '2026-10-26', actor: 'job:test'
    });
    assert.equal(invoice.created, true);
    assert.equal(invoice.invoice.lines.length, 3);

    await assert.rejects(
      () => store.setSessionCancelled({ classId: cls.id, date: '2026-10-27', cancelled: true, actor: 'owner:test' }),
      (error) => error.code === 'conflict'
    );
    // A later, unbilled week is still fine.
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

  test('a registration request can be claimed by only one approver at a time', async () => {
    const store = makeStore();
    const email = `${uid('p')}@example.com`;
    const created = await store.createRegistrationRequest({
      email, normalizedEmail: email, contactName: 'Pat', contactPhone: '',
      studentName: 'Sam', normalizedStudentName: 'sam', classIds: ['c1'],
      reason: 'known_email', raw: {}, ipHash: 'h', honeypotTripped: false
    });
    const results = await Promise.allSettled(
      Array.from({ length: 4 }, () => store.claimRegistrationRequest({ requestId: created.id, actor: 'owner:test' }))
    );
    assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1);
    await store.releaseRegistrationRequest({ requestId: created.id });
    await store.claimRegistrationRequest({ requestId: created.id, actor: 'owner:test' });
    await store.resolveRegistrationRequest({ requestId: created.id, status: 'approved', actor: 'owner:test' });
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

if (EMULATOR) {
  const { createClassStore: makeStoreFactory } = require('../../classStore');
  const { ENROLLMENT_EVENTS: EV, INVOICE_EVENTS: IV } = require('../../classStates');
  const billingPure = require('../../classBilling');
  const { db: emulatorDb, uid: makeUid, makeClock: makeTestClock, makeClassValue: makeValue } = require('./helpers');

  const newStore = () => makeStoreFactory({ db: emulatorDb, clock: makeTestClock().clock });
  const enrollIn = (store, classId, studentId, overrides = {}) => store.enrollStudent({
    classId, studentId, studentName: `Student ${studentId}`, familyEmail: `${studentId}@example.com`,
    source: 'admin', actor: 'owner:test', startDate: '2026-10-13', billingEnabled: true, schoolYear: '2026-27',
    ...overrides
  });
  // A fee already settled so tuition can be billed.
  const settle = async (store, studentId) => {
    await store.waiveRegistrationFee({
      studentId, familyEmail: `${studentId}@example.com`, schoolYear: '2026-27', reason: 'test', actor: 'owner:test'
    });
  };

  test('reinstating keeps the original start date and bills sessions attended before the drop', async () => {
    const store = newStore();
    const cls = await store.createClass({
      value: makeValue({
        pricing: { model: 'monthly', amountCents: 10000 },
        billing: { frequency: 'monthly', timing: 'arrears' },
        startDate: '2026-10-06', endDate: '2026-10-27',
        schedule: { weekdays: [2], startTime: '15:00', endTime: '16:00' }
      }),
      actor: 'owner:test'
    });
    const studentId = makeUid('stu');
    await settle(store, studentId);
    const enrolled = await enrollIn(store, cls.id, studentId, { startDate: '2026-10-06' });
    assert.equal(enrolled.enrollment.status, 'active');

    // Sessions: Oct 6, 13, 20, 27. Drop on the 20th, reinstate on the 22nd.
    await store.applyEnrollmentEvent({ enrollmentId: enrolled.enrollment.id, event: EV.DROP, actor: 'owner:test', todayStr: '2026-10-20' });
    const back = await enrollIn(store, cls.id, studentId, { startDate: '2026-10-22' });
    assert.equal(back.outcome, 'reinstated');
    assert.equal(back.enrollment.startDate, '2026-10-06', 'the original start date is preserved');
    assert.deepEqual(back.enrollment.gaps, [{ from: '2026-10-21', to: '2026-10-21' }]);

    const lines = billingPure.getDueLines({
      cls: await store.getClass(cls.id),
      enrollment: back.enrollment,
      todayStr: '2026-11-01',
      billedPeriodKeys: []
    });
    // All four sessions attended/scheduled are billable: 4 of 4 = $100.
    assert.equal(lines[0].amountCents, 10000);
  });

  test('a billed class can be re-saved unchanged even when map keys come back reordered', async () => {
    const store = newStore();
    const cls = await store.createClass({ value: makeValue(), actor: 'owner:test' });
    const studentId = makeUid('stu');
    await settle(store, studentId);
    const enrolled = await enrollIn(store, cls.id, studentId);
    await store.createTuitionInvoice({
      familyEmail: `${studentId}@example.com`, enrollmentIds: [enrolled.enrollment.id],
      todayStr: '2026-12-31', leadDays: 3, runKey: 'x', actor: 'job:test'
    });
    assert.notEqual((await store.getClass(cls.id)).billingLockedAt, null);

    const stored = await store.getClass(cls.id);
    const reordered = {
      ...stored,
      pricing: { amountCents: stored.pricing.amountCents, model: stored.pricing.model },
      billing: { timing: stored.billing.timing, frequency: stored.billing.frequency },
      schedule: { endTime: stored.schedule.endTime, startTime: stored.schedule.startTime, weekdays: stored.schedule.weekdays }
    };
    const { id, ...value } = reordered;
    assert.ok(id);
    await assert.doesNotReject(() => store.updateClass({ classId: cls.id, value, actor: 'owner:test' }));
  });

  test('closing or archiving does not re-validate the rest of the class', async () => {
    const store = newStore();
    const cls = await store.createClass({
      value: makeValue({ instructorId: 'long-gone-tutor', roomId: 'room1' }), actor: 'owner:test'
    });
    const closed = await store.setClassStatus({ classId: cls.id, status: 'closed', actor: 'owner:test' });
    assert.equal(closed.status, 'closed');
    await assert.rejects(
      () => store.setClassStatus({ classId: cls.id, status: 'bogus', actor: 'owner:test' }),
      (error) => error.code === 'invalid'
    );
  });

  test('tuition lines are recomputed inside the write: a drop between plan and write is not billed stale', async () => {
    const store = newStore();
    const cls = await store.createClass({
      value: makeValue({
        pricing: { model: 'monthly', amountCents: 10000 },
        billing: { frequency: 'monthly', timing: 'advance' }
      }),
      actor: 'owner:test'
    });
    const studentId = makeUid('stu');
    await settle(store, studentId);
    const enrolled = await enrollIn(store, cls.id, studentId);

    // The plan would bill all of October; the student is dropped on the 15th
    // before the invoice is written.
    await store.applyEnrollmentEvent({ enrollmentId: enrolled.enrollment.id, event: EV.DROP, actor: 'owner:test', todayStr: '2026-10-15' });
    const created = await store.createTuitionInvoice({
      familyEmail: `${studentId}@example.com`, enrollmentIds: [enrolled.enrollment.id],
      todayStr: '2026-10-20', leadDays: 3, runKey: 'x', actor: 'job:test'
    });
    assert.equal(created.created, true);
    // Oct 13 and 15 only: 2 of the 9 sessions in a whole October = 2222.
    assert.equal(created.invoice.lines[0].amountCents, 2222);
  });

  test('a fee that is not settled or billing that is off produces no tuition invoice', async () => {
    const store = newStore();
    const cls = await store.createClass({ value: makeValue(), actor: 'owner:test' });
    const unpaid = await enrollIn(store, cls.id, makeUid('stu'));
    const off = makeUid('stu');
    await settle(store, off);
    const billingOff = await enrollIn(store, cls.id, off, { billingEnabled: false });
    for (const enrollment of [unpaid.enrollment, billingOff.enrollment]) {
      const result = await store.createTuitionInvoice({
        familyEmail: 'f@example.com', enrollmentIds: [enrollment.id],
        todayStr: '2026-12-31', leadDays: 3, runKey: 'x', actor: 'job:test'
      });
      assert.equal(result.created, false);
    }
  });

  test('voiding keeps periods billed until staff choose Bill again, which releases exactly once', async () => {
    const store = newStore();
    const cls = await store.createClass({ value: makeValue(), actor: 'owner:test' });
    const studentId = makeUid('stu');
    await settle(store, studentId);
    const enrolled = await enrollIn(store, cls.id, studentId);
    const args = {
      familyEmail: `${studentId}@example.com`, enrollmentIds: [enrolled.enrollment.id],
      todayStr: '2026-10-12', leadDays: 3, runKey: 'x', actor: 'job:test'
    };
    const first = await store.createTuitionInvoice(args);
    assert.equal(first.created, true);
    const invoiceId = first.invoice.id;

    await assert.rejects(() => store.rebillVoidedInvoice({ invoiceId, actor: 'owner:test' }),
      (error) => error.code === 'precondition');

    await store.claimInvoiceForSync({ invoiceId });
    await store.applyInvoiceEvent({ invoiceId, event: IV.QB_CREATED, patch: { quickbooksInvoiceId: '9' }, actor: 'job:test' });
    await store.applyInvoiceEvent({ invoiceId, event: IV.VOIDED, patch: {}, actor: 'job:test' });

    // Still marked billed: a re-run creates nothing.
    assert.equal((await store.createTuitionInvoice(args)).created, false);

    const released = await store.rebillVoidedInvoice({ invoiceId, actor: 'owner:test' });
    assert.equal(released.released, 1);
    await assert.rejects(() => store.rebillVoidedInvoice({ invoiceId, actor: 'owner:test' }),
      (error) => error.code === 'conflict');
    assert.equal((await store.createTuitionInvoice(args)).created, true);
  });

  test('listing enrollments is not truncated at a fixed limit', async () => {
    const store = newStore();
    const cls = await store.createClass({ value: makeValue({ capacity: null }), actor: 'owner:test' });
    const batchSize = 400;
    for (let round = 0; round < 2; round += 1) {
      const batch = emulatorDb.batch();
      for (let i = 0; i < batchSize; i += 1) {
        const id = `bulk${round}x${i}`;
        batch.set(emulatorDb.collection('enrollments').doc(`${cls.id}__${id}`), {
          classId: cls.id, studentId: id, status: 'pending_payment', billingEnabled: true, studentName: id,
          familyEmail: `${id}@example.com`
        });
      }
      await batch.commit();
    }
    const all = await store.listEnrollmentsByStatus('pending_payment', { billingEnabled: true });
    assert.ok(all.filter((e) => e.classId === cls.id).length === 800);
  });

  test('staff retry resets the attempt budget', async () => {
    const store = newStore();
    const created = await store.createRegistrationFeeInvoice({
      studentId: makeUid('stu'), studentName: 'X', familyEmail: 'x@example.com',
      schoolYear: '2026-27', tierId: 'standard', amountCents: 7500, actor: 'job:test'
    });
    const invoiceId = created.invoice.id;
    await emulatorDb.collection('invoices').doc(invoiceId).update({ status: 'failed', attempts: 9, lastError: 'x' });
    const retried = await store.applyInvoiceEvent({ invoiceId, event: IV.STAFF_RETRY, actor: 'owner:test' });
    assert.equal(retried.invoice.attempts, 0);
    assert.equal(retried.invoice.status, 'pending');
  });

  test('attention counts come from count queries', async () => {
    const store = newStore();
    const before = await store.countInvoicesByStatus(['failed']);
    const created = await store.createRegistrationFeeInvoice({
      studentId: makeUid('stu'), studentName: 'X', familyEmail: 'x@example.com',
      schoolYear: '2026-27', tierId: 'standard', amountCents: 7500, actor: 'job:test'
    });
    await emulatorDb.collection('invoices').doc(created.invoice.id).update({ status: 'failed' });
    assert.equal(await store.countInvoicesByStatus(['failed']), before + 1);
  });

  test('a promoted waitlisted student is billed from the promotion date, not from joining the waitlist', async () => {
    const store = newStore();
    const cls = await store.createClass({
      value: makeValue({
        capacity: 1,
        billing: { frequency: 'per_session', timing: 'arrears' }
      }),
      actor: 'owner:test'
    });
    const first = makeUid('stu');
    const second = makeUid('stu');
    await settle(store, first);
    await settle(store, second);
    const a = await enrollIn(store, cls.id, first);
    const b = await enrollIn(store, cls.id, second);
    assert.equal(a.enrollment.status, 'active');
    assert.equal(b.enrollment.status, 'waitlisted');
    assert.equal(b.enrollment.waitlistedSince, '2026-10-13');

    await store.applyEnrollmentEvent({ enrollmentId: a.enrollment.id, event: EV.DROP, actor: 'owner:test', todayStr: '2026-10-14' });
    await store.applyEnrollmentEvent({ enrollmentId: b.enrollment.id, event: EV.PROMOTE, actor: 'owner:test', todayStr: '2026-11-02' });

    const promoted = await store.getEnrollment(b.enrollment.id);
    assert.equal(promoted.status, 'active');
    assert.deepEqual(promoted.gaps, [{ from: '2026-10-13', to: '2026-11-01' }]);
    assert.equal(promoted.waitlistedSince, null);

    const lines = billingPure.getDueLines({
      cls: await store.getClass(cls.id), enrollment: promoted, todayStr: '2026-12-01', billedPeriodKeys: []
    });
    assert.deepEqual(lines.map((line) => line.periodKey.split(':')[1]), ['2026-11-03', '2026-11-05', '2026-11-10', '2026-11-12']);
  });

  test('a student dropped while still waitlisted is never billed for the waiting time', async () => {
    const store = newStore();
    const cls = await store.createClass({ value: makeValue({ capacity: 1 }), actor: 'owner:test' });
    await enrollIn(store, cls.id, makeUid('stu'));
    const waiting = await enrollIn(store, cls.id, makeUid('stu'));
    assert.equal(waiting.enrollment.status, 'waitlisted');
    await store.applyEnrollmentEvent({ enrollmentId: waiting.enrollment.id, event: EV.DROP, actor: 'owner:test', todayStr: '2026-10-20' });
    const dropped = await store.getEnrollment(waiting.enrollment.id);
    const lines = billingPure.getDueLines({
      cls: await store.getClass(cls.id), enrollment: { ...dropped, billingEnabled: true, status: 'dropped' },
      todayStr: '2026-12-01', billedPeriodKeys: []
    });
    assert.deepEqual(lines, []);
  });

  test('turning billing back on bills from that day forward only', async () => {
    const store = newStore();
    const cls = await store.createClass({ value: makeValue(), actor: 'owner:test' });
    const studentId = makeUid('stu');
    const enrolled = await enrollIn(store, cls.id, studentId, { billingEnabled: false });
    const on = await store.applyEnrollmentEvent({
      enrollmentId: enrolled.enrollment.id, event: EV.BILLING_ENABLED, actor: 'owner:test', todayStr: '2026-10-27'
    });
    assert.equal(on.billingFrom, '2026-10-27');
    await assert.rejects(
      () => store.applyEnrollmentEvent({ enrollmentId: enrolled.enrollment.id, event: EV.BILLING_ENABLED, actor: 'owner:test' }),
      (error) => error.code === 'invalid'
    );
  });

  test('waiving a fee voids its unsent invoice, holds a created one, and a claim never sends a superseded one', async () => {
    const store = newStore();
    const pending = await store.createRegistrationFeeInvoice({
      studentId: makeUid('stu'), studentName: 'A', familyEmail: 'a@example.com',
      schoolYear: '2026-27', tierId: 'standard', amountCents: 7500, actor: 'job:test'
    });
    await store.waiveRegistrationFee({
      studentId: pending.fee.studentId, familyEmail: 'a@example.com', schoolYear: '2026-27', reason: 'Scholarship', actor: 'owner:test'
    });
    const voided = await store.getInvoice(pending.invoice.id);
    assert.equal(voided.status, 'void');
    assert.match(voided.lastError, /waived/);
    assert.equal(await store.claimInvoiceForSync({ invoiceId: pending.invoice.id }), null);

    // Already created in QuickBooks but not emailed: held, not voided.
    const created = await store.createRegistrationFeeInvoice({
      studentId: makeUid('stu'), studentName: 'B', familyEmail: 'b@example.com',
      schoolYear: '2026-27', tierId: 'standard', amountCents: 7500, actor: 'job:test'
    });
    await store.claimInvoiceForSync({ invoiceId: created.invoice.id });
    await store.applyInvoiceEvent({ invoiceId: created.invoice.id, event: IV.QB_CREATED, patch: { quickbooksInvoiceId: '5' }, actor: 'job:test' });
    await store.waiveRegistrationFee({
      studentId: created.fee.studentId, familyEmail: 'b@example.com', schoolYear: '2026-27', reason: 'Scholarship', actor: 'owner:test'
    });
    const held = await store.getInvoice(created.invoice.id);
    assert.equal(held.status, 'created');
    assert.equal(held.feeWaived, true);

    // A claim that raced the waive (fee settled, invoice still pending) is superseded.
    const raced = await store.createRegistrationFeeInvoice({
      studentId: makeUid('stu'), studentName: 'C', familyEmail: 'c@example.com',
      schoolYear: '2026-27', tierId: 'standard', amountCents: 7500, actor: 'job:test'
    });
    await emulatorDb.collection('registrationFees').doc(raced.feeKey).update({ status: 'waived' });
    assert.equal(await store.claimInvoiceForSync({ invoiceId: raced.invoice.id }), null);
    assert.equal((await store.getInvoice(raced.invoice.id)).status, 'void');
  });

  test('Bill again reopens a settled dropped enrollment so the period is actually re-invoiced', async () => {
    const store = newStore();
    const cls = await store.createClass({
      value: makeValue({
        pricing: { model: 'monthly', amountCents: 10000 },
        billing: { frequency: 'monthly', timing: 'arrears' }
      }),
      actor: 'owner:test'
    });
    const studentId = makeUid('stu');
    await settle(store, studentId);
    const enrolled = await enrollIn(store, cls.id, studentId);
    await store.applyEnrollmentEvent({ enrollmentId: enrolled.enrollment.id, event: EV.DROP, actor: 'owner:test', todayStr: '2026-10-20' });
    const args = {
      familyEmail: `${studentId}@example.com`, enrollmentIds: [enrolled.enrollment.id],
      todayStr: '2026-11-01', leadDays: 3, runKey: 'x', actor: 'job:test'
    };
    const first = await store.createTuitionInvoice(args);
    assert.equal(first.created, true);
    await store.markBillingSettled(enrolled.enrollment.id);

    await store.claimInvoiceForSync({ invoiceId: first.invoice.id });
    await store.applyInvoiceEvent({ invoiceId: first.invoice.id, event: IV.QB_CREATED, patch: { quickbooksInvoiceId: '9' }, actor: 'job:test' });
    await store.applyInvoiceEvent({ invoiceId: first.invoice.id, event: IV.VOIDED, patch: {}, actor: 'job:test' });
    assert.equal(await store.countVoidedAwaitingDecision() >= 1, true);

    await store.rebillVoidedInvoice({ invoiceId: first.invoice.id, actor: 'owner:test' });
    assert.equal((await store.getEnrollment(enrolled.enrollment.id)).billingSettledAt, null);
    assert.equal((await store.createTuitionInvoice(args)).created, true);
  });

  test('leave void acknowledges a voided invoice; a void fee can be re-issued', async () => {
    const store = newStore();
    const cls = await store.createClass({ value: makeValue(), actor: 'owner:test' });
    const studentId = makeUid('stu');
    await settle(store, studentId);
    const enrolled = await enrollIn(store, cls.id, studentId);
    const created = await store.createTuitionInvoice({
      familyEmail: `${studentId}@example.com`, enrollmentIds: [enrolled.enrollment.id],
      todayStr: '2026-10-12', leadDays: 3, runKey: 'x', actor: 'job:test'
    });
    const before = await store.countVoidedAwaitingDecision();
    await store.claimInvoiceForSync({ invoiceId: created.invoice.id });
    await store.applyInvoiceEvent({ invoiceId: created.invoice.id, event: IV.QB_CREATED, patch: { quickbooksInvoiceId: '3' }, actor: 'job:test' });
    await store.applyInvoiceEvent({ invoiceId: created.invoice.id, event: IV.VOIDED, patch: {}, actor: 'job:test' });
    assert.equal(await store.countVoidedAwaitingDecision(), before + 1);
    await store.acknowledgeVoidedInvoice({ invoiceId: created.invoice.id, actor: 'owner:test' });
    assert.equal(await store.countVoidedAwaitingDecision(), before);

    const fee = await store.createRegistrationFeeInvoice({
      studentId: makeUid('stu'), studentName: 'X', familyEmail: 'x@example.com',
      schoolYear: '2026-27', tierId: 'standard', amountCents: 7500, actor: 'job:test'
    });
    await assert.rejects(() => store.releaseVoidedFee({ feeKey: fee.feeKey, actor: 'owner:test' }), (error) => error.code === 'precondition');
    await emulatorDb.collection('registrationFees').doc(fee.feeKey).update({ status: 'void' });
    await store.releaseVoidedFee({ feeKey: fee.feeKey, actor: 'owner:test' });
    assert.equal(await store.getFee(fee.feeKey), null);
  });

  test('the invoice list never drops an old unresolved invoice behind newer paid ones', async () => {
    const store = newStore();
    const old = await store.createRegistrationFeeInvoice({
      studentId: makeUid('stu'), studentName: 'Old', familyEmail: 'old@example.com',
      schoolYear: '2026-27', tierId: 'standard', amountCents: 7500, actor: 'job:test'
    });
    await emulatorDb.collection('invoices').doc(old.invoice.id).update({ status: 'failed', createdAt: '2020-01-01T00:00:00.000Z' });
    for (let i = 0; i < 4; i += 1) {
      const fresh = await store.createRegistrationFeeInvoice({
        studentId: makeUid('stu'), studentName: `N${i}`, familyEmail: `n${i}@example.com`,
        schoolYear: '2026-27', tierId: 'standard', amountCents: 7500, actor: 'job:test'
      });
      await emulatorDb.collection('invoices').doc(fresh.invoice.id).update({ status: 'paid' });
    }
    const listed = await store.listInvoices({ limit: 2 });
    assert.ok(listed.some((invoice) => invoice.id === old.invoice.id), 'the old failed invoice is still listed');
  });

  test('tuition is only billed to the family the enrollment still belongs to', async () => {
    const store = newStore();
    const cls = await store.createClass({ value: makeValue(), actor: 'owner:test' });
    const studentId = makeUid('stu');
    await settle(store, studentId);
    const enrolled = await enrollIn(store, cls.id, studentId, { familyEmail: 'new-family@example.com' });
    const result = await store.createTuitionInvoice({
      familyEmail: 'old-family@example.com', enrollmentIds: [enrolled.enrollment.id],
      todayStr: '2026-12-31', leadDays: 3, runKey: 'x', actor: 'job:test'
    });
    assert.equal(result.created, false);
  });
}
