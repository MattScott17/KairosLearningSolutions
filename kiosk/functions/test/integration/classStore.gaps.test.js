'use strict';

// Regression tests for classStore behaviours the mutation pass found
// untested: class locking and capacity, cancelled-date rules, enrollment and
// reinstatement bookkeeping, fee withdrawal/upgrade guards, tuition invoice
// guards and caps, invoice claims and event side effects, and request merging.

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  EMULATOR, db, clearDatabase, uid, makeClock, makeClassValue
} = require('./helpers');

if (!EMULATOR) {
  test('class store gap tests (skipped: Firestore emulator not running)', { skip: 'run via npm run test:integration' }, () => {});
} else {
  const { createClassStore } = require('../../classStore');
  const { ENROLLMENT_EVENTS: E, INVOICE_EVENTS: V } = require('../../classStates');
  const billing = require('../../classBilling');

  const setup = async () => {
    await clearDatabase();
    const clockHelper = makeClock('2026-10-12T14:00:00.000Z');
    const store = createClassStore({ db, clock: clockHelper.clock });
    return { store, clockHelper };
  };

  const ACTOR = 'owner:test';
  const newClass = (store, overrides = {}) => store.createClass({ value: makeClassValue(overrides), actor: ACTOR });
  const enroll = (store, classId, studentId, overrides = {}) => store.enrollStudent({
    classId,
    studentId,
    studentName: 'Ava Lee',
    familyEmail: `${uid('fam')}@example.com`,
    source: 'admin',
    actor: ACTOR,
    startDate: '2026-10-13',
    billingEnabled: true,
    schoolYear: '2026-27',
    ...overrides
  });
  const feeInvoice = (store, studentId, overrides = {}) => store.createRegistrationFeeInvoice({
    studentId, studentName: 'Ava Lee', familyEmail: 'fam@example.com', schoolYear: '2026-27',
    tierId: 'standard', amountCents: 7500, actor: 'job:test', ...overrides
  });
  const feeKeyOf = (studentId) => `${studentId}__2026-27`;
  const apply = (store, enrollmentId, event, todayStr = '2026-10-13', extra = {}) => store.applyEnrollmentEvent({
    enrollmentId, event, actor: ACTOR, todayStr, ...extra
  });
  const patch = (collection, id, fields) => db.collection(collection).doc(id).update(fields);

  // ----------------------------------------------------- class editing ---

  test('class edits: the start date is frozen once anyone is enrolled, the schedule once invoiced', async () => {
    const { store } = await setup();
    const empty = await newClass(store);
    const moved = await store.updateClass({
      classId: empty.id, value: makeClassValue({ startDate: '2026-10-14' }), actor: ACTOR
    });
    assert.equal(moved.startDate, '2026-10-14');

    const cls = await newClass(store);
    await enroll(store, cls.id, uid('stu'));
    await assert.rejects(
      store.updateClass({ classId: cls.id, value: makeClassValue({ startDate: '2026-10-14' }), actor: ACTOR }),
      { code: 'precondition' }
    );

    await patch('classes', cls.id, { billingLockedAt: '2026-10-12T00:00:00.000Z' });
    await assert.rejects(
      store.updateClass({
        classId: cls.id,
        value: makeClassValue({ schedule: { weekdays: [2, 3, 4], startTime: '15:30', endTime: '16:30' } }),
        actor: ACTOR
      }),
      { code: 'precondition' }
    );
    // Unlocked fields stay editable.
    const renamed = await store.updateClass({ classId: cls.id, value: makeClassValue({ name: 'Renamed' }), actor: ACTOR });
    assert.equal(renamed.name, 'Renamed');
  });

  test('class edits: capacity may equal the seats taken but not go below', async () => {
    const { store } = await setup();
    const cls = await newClass(store, { capacity: 5 });
    await enroll(store, cls.id, uid('stu'), { billingEnabled: false });
    await enroll(store, cls.id, uid('stu'), { billingEnabled: false });
    const equal = await store.updateClass({ classId: cls.id, value: makeClassValue({ capacity: 2 }), actor: ACTOR });
    assert.equal(equal.capacity, 2);
    await assert.rejects(
      store.updateClass({ classId: cls.id, value: makeClassValue({ capacity: 1 }), actor: ACTOR }),
      { code: 'precondition' }
    );
  });

  // ---------------------------------------------------- cancelled dates ---

  test('cancelled dates: the first and last class dates can be cancelled, dates outside the class cannot', async () => {
    const { store } = await setup();
    const cls = await newClass(store); // Tue/Thu, 2026-10-13 .. 2026-11-12
    await store.setSessionCancelled({ classId: cls.id, date: '2026-11-12', cancelled: true, actor: ACTOR });
    const both = await store.setSessionCancelled({ classId: cls.id, date: '2026-10-13', cancelled: true, actor: ACTOR });
    assert.deepEqual(both.cancelledDates, ['2026-10-13', '2026-11-12']);

    await assert.rejects(
      store.setSessionCancelled({ classId: cls.id, date: '2026-10-08', cancelled: true, actor: ACTOR }),
      { code: 'invalid' }
    );
    await assert.rejects(
      store.setSessionCancelled({ classId: cls.id, date: '2026-11-17', cancelled: true, actor: ACTOR }),
      { code: 'invalid' }
    );
    await assert.rejects(
      store.setSessionCancelled({ classId: cls.id, date: '2026-10-14', cancelled: true, actor: ACTOR }),
      { code: 'invalid' }
    );
  });

  test('cancelled dates: repeating a cancel or restore changes nothing and the list stays sorted', async () => {
    const { store } = await setup();
    const cls = await newClass(store);
    await store.setSessionCancelled({ classId: cls.id, date: '2026-10-20', cancelled: true, actor: ACTOR });
    await store.setSessionCancelled({ classId: cls.id, date: '2026-10-15', cancelled: true, actor: ACTOR });
    await store.setSessionCancelled({ classId: cls.id, date: '2026-10-15', cancelled: true, actor: ACTOR });
    assert.deepEqual((await store.getClass(cls.id)).cancelledDates, ['2026-10-15', '2026-10-20']);

    await store.setSessionCancelled({ classId: cls.id, date: '2026-10-22', cancelled: false, actor: ACTOR });
    assert.deepEqual((await store.getClass(cls.id)).cancelledDates, ['2026-10-15', '2026-10-20']);
    const events = (await store.listAuditEvents({ classId: cls.id })).filter((event) => event.type === 'session_cancelled');
    assert.equal(events.length, 2, 'only the two real changes are audited');
  });

  test('cancelled dates: restoring a session makes a settled dropped student billable again', async () => {
    const { store } = await setup();
    const cls = await newClass(store); // never invoiced: not billing-locked
    const enrolled = await enroll(store, cls.id, uid('stu'));
    await apply(store, enrolled.enrollment.id, E.DROP, '2026-10-14');
    await store.markBillingSettled(enrolled.enrollment.id);
    assert.notEqual((await store.getEnrollment(enrolled.enrollment.id)).billingSettledAt, null);

    await store.setSessionCancelled({ classId: cls.id, date: '2026-10-13', cancelled: true, actor: ACTOR });
    assert.notEqual((await store.getEnrollment(enrolled.enrollment.id)).billingSettledAt, null, 'cancelling changes nothing');
    await store.setSessionCancelled({ classId: cls.id, date: '2026-10-13', cancelled: false, actor: ACTOR });
    assert.equal((await store.getEnrollment(enrolled.enrollment.id)).billingSettledAt, null);
  });

  test('cancelled dates: an invoiced period refuses a change, except for a flat price', async () => {
    const { store } = await setup();
    const weekly = await newClass(store, { name: 'Weekly' });
    const flat = await newClass(store, {
      name: 'Flat', pricing: { model: 'flat', amountCents: 20000 }, billing: { frequency: 'once', timing: 'advance' }
    });
    const date = '2026-10-20';
    for (const cls of [weekly, flat]) {
      const enrolled = await enroll(store, cls.id, uid('stu'));
      const key = billing.getPeriodKeyForDate({ ...cls }, date);
      assert.ok(key, 'the date belongs to a billable period');
      await patch('classes', cls.id, { billingLockedAt: '2026-10-12T00:00:00.000Z' });
      await db.collection('enrollments').doc(enrolled.enrollment.id).collection('billedPeriods').doc(key)
        .set({ invoiceId: 'inv', lineId: 'l', billedAt: '2026-10-12T00:00:00.000Z' });
    }
    await assert.rejects(
      store.setSessionCancelled({ classId: weekly.id, date, cancelled: true, actor: ACTOR }),
      { code: 'conflict' }
    );
    const done = await store.setSessionCancelled({ classId: flat.id, date, cancelled: true, actor: ACTOR });
    assert.deepEqual(done.cancelledDates, [date]);
  });

  // ------------------------------------------------------- enrolling ---

  test('enroll: a closed class refuses public registration, an archived class refuses everyone', async () => {
    const { store } = await setup();
    const closed = await newClass(store, { status: 'closed' });
    await assert.rejects(
      enroll(store, closed.id, uid('stu'), { source: 'public', requireOpen: true }),
      { code: 'precondition' }
    );
    // Staff can still enroll into a closed class.
    const byStaff = await enroll(store, closed.id, uid('stu'));
    assert.equal(byStaff.outcome, 'enrolled');

    const archived = await newClass(store, { status: 'archived' });
    await assert.rejects(enroll(store, archived.id, uid('stu')), { code: 'precondition' });

    const open = await newClass(store);
    const publicOk = await enroll(store, open.id, uid('stu'), { source: 'public', requireOpen: true });
    assert.equal(publicOk.outcome, 'enrolled');
  });

  test('enroll: staff are notified about public enrollments only', async () => {
    const { store, clockHelper } = await setup();
    const cls = await newClass(store);
    const viaPublic = await enroll(store, cls.id, uid('stu'), { source: 'public' });
    const viaAdmin = await enroll(store, cls.id, uid('stu'));
    assert.equal((await store.getEnrollment(viaPublic.enrollment.id)).staffNotifiedAt, null);
    assert.equal((await store.getEnrollment(viaAdmin.enrollment.id)).staffNotifiedAt, clockHelper.clock());
    const unnotified = await store.listUnnotified();
    assert.deepEqual(unnotified.enrollments.map((item) => item.id), [viaPublic.enrollment.id]);
  });

  // ------------------------------------------------------ reinstating ---

  test('reinstate: only days between the drop and the new start become a gap', async () => {
    const { store } = await setup();
    const cls = await newClass(store);
    const contiguous = await enroll(store, cls.id, uid('stu'));
    await apply(store, contiguous.enrollment.id, E.DROP, '2026-10-14');
    await enroll(store, cls.id, contiguous.enrollment.studentId, { startDate: '2026-10-15' });
    assert.deepEqual((await store.getEnrollment(contiguous.enrollment.id)).gaps, []);

    const spaced = await enroll(store, cls.id, uid('stu'));
    await apply(store, spaced.enrollment.id, E.DROP, '2026-10-14');
    await enroll(store, cls.id, spaced.enrollment.studentId, { startDate: '2026-10-17' });
    assert.deepEqual((await store.getEnrollment(spaced.enrollment.id)).gaps, [{ from: '2026-10-15', to: '2026-10-16' }]);
  });

  test('reinstate: keeps the original school year, billing start and pause date, and clears the settled marker', async () => {
    const { store } = await setup();
    const cls = await newClass(store);
    const studentId = uid('stu');
    const first = await enroll(store, cls.id, studentId, { billingEnabled: false });
    const id = first.enrollment.id;
    await apply(store, id, E.BILLING_ENABLED, '2026-10-13');
    await apply(store, id, E.BILLING_DISABLED, '2026-10-14');
    await apply(store, id, E.DROP, '2026-10-15');
    await store.markBillingSettled(id);
    const before = await store.getEnrollment(id);
    assert.equal(before.billingFrom, '2026-10-13');
    assert.equal(before.billingOffAt, '2026-10-14');
    assert.notEqual(before.billingSettledAt, null);

    const back = await enroll(store, cls.id, studentId, { startDate: '2026-10-20', schoolYear: '2027-28' });
    assert.equal(back.outcome, 'reinstated');
    const after = await store.getEnrollment(id);
    assert.equal(after.registrationFeeKey, feeKeyOf(studentId), 'the fee stays the original school year\'s');
    assert.equal(after.schoolYear, '2026-27');
    assert.equal(after.billingFrom, '2026-10-13');
    assert.equal(after.billingOffAt, '2026-10-14');
    assert.equal(after.billingSettledAt, null);
  });

  test('reinstate: a fee invoice held back at drop time is released again', async () => {
    const { store } = await setup();
    const cls = await newClass(store);
    const studentId = uid('stu');
    const enrolled = await enroll(store, cls.id, studentId);
    const fee = await feeInvoice(store, studentId);
    const invoiceId = fee.invoice.id;
    await patch('invoices', invoiceId, { status: 'sent', quickbooksInvoiceId: 'QB-1' });

    await apply(store, enrolled.enrollment.id, E.DROP, '2026-10-13');
    assert.equal((await store.getInvoice(invoiceId)).feeWaived, true, 'sent fee invoice is held, not emailed again');

    await enroll(store, cls.id, studentId, { startDate: '2026-10-14' });
    assert.equal((await store.getInvoice(invoiceId)).feeWaived, false);
  });

  test('drop: a stale settled marker never survives a fresh drop', async () => {
    const { store } = await setup();
    const cls = await newClass(store);
    const enrolled = await enroll(store, cls.id, uid('stu'), { billingEnabled: false });
    await patch('enrollments', enrolled.enrollment.id, { billingSettledAt: '2026-10-01T00:00:00.000Z' });
    await apply(store, enrolled.enrollment.id, E.DROP, '2026-10-14');
    assert.equal((await store.getEnrollment(enrolled.enrollment.id)).billingSettledAt, null);
  });

  // --------------------------------------------- waitlist & pause gaps ---

  test('waitlist: a single waitlisted day is a gap, whether the student is promoted or dropped', async () => {
    const { store } = await setup();
    const cls = await newClass(store, { capacity: 1 });
    const holder = await enroll(store, cls.id, uid('stu'), { billingEnabled: false });
    const dropped = await enroll(store, cls.id, uid('stu'), { billingEnabled: false });
    const promoted = await enroll(store, cls.id, uid('stu'), { billingEnabled: false });
    assert.equal(dropped.enrollment.status, 'waitlisted');
    assert.equal(dropped.enrollment.waitlistedSince, '2026-10-13');

    await apply(store, dropped.enrollment.id, E.DROP, '2026-10-13');
    assert.deepEqual((await store.getEnrollment(dropped.enrollment.id)).gaps, [{ from: '2026-10-13', to: '2026-10-13' }]);

    await apply(store, holder.enrollment.id, E.DROP, '2026-10-13');
    await apply(store, promoted.enrollment.id, E.PROMOTE, '2026-10-14');
    const after = await store.getEnrollment(promoted.enrollment.id);
    assert.deepEqual(after.gaps, [{ from: '2026-10-13', to: '2026-10-13' }]);
    assert.equal(after.waitlistedSince, null);

    // Promoted the same day they joined: nothing was missed.
    const sameDay = await enroll(store, cls.id, uid('stu'), { billingEnabled: false });
    assert.equal(sameDay.enrollment.status, 'waitlisted');
    await apply(store, promoted.enrollment.id, E.DROP, '2026-10-14');
    await apply(store, sameDay.enrollment.id, E.PROMOTE, '2026-10-13');
    assert.deepEqual((await store.getEnrollment(sameDay.enrollment.id)).gaps, []);
  });

  test('billing toggle: a one-day pause is a gap and turning billing back on clears the pause date', async () => {
    const { store } = await setup();
    const cls = await newClass(store);
    const enrolled = await enroll(store, cls.id, uid('stu'), { billingEnabled: false });
    const id = enrolled.enrollment.id;
    await apply(store, id, E.BILLING_ENABLED, '2026-10-13');
    await apply(store, id, E.BILLING_DISABLED, '2026-10-14');
    assert.equal((await store.getEnrollment(id)).billingOffAt, '2026-10-14');

    await apply(store, id, E.BILLING_ENABLED, '2026-10-15');
    const after = await store.getEnrollment(id);
    assert.deepEqual(after.gaps, [{ from: '2026-10-14', to: '2026-10-14' }]);
    assert.equal(after.billingOffAt, null);
    assert.equal(after.billingFrom, '2026-10-13', 'a resumed student keeps the original billing start');
  });

  // ---------------------------------------------------- fee decisions ---

  test('override activation makes the staff waiver permanent and withdraws a queued fee invoice', async () => {
    const { store } = await setup();
    const cls = await newClass(store);
    const studentId = uid('stu');
    const enrolled = await enroll(store, cls.id, studentId);
    const fee = await feeInvoice(store, studentId);

    await apply(store, enrolled.enrollment.id, E.OVERRIDE_ACTIVATE, '2026-10-13', { reason: 'Scholarship' });
    const stored = await store.getFee(feeKeyOf(studentId));
    assert.equal(stored.status, 'waived');
    assert.equal(stored.automatic, false);
    const invoice = await store.getInvoice(fee.invoice.id);
    assert.equal(invoice.status, 'void');
    assert.equal(invoice.qbMayExist, false);
  });

  const twoPending = async (store) => {
    const classA = await newClass(store, { name: 'A' });
    const classB = await newClass(store, { name: 'B' });
    const studentId = uid('stu');
    const familyEmail = `${uid('fam')}@example.com`;
    const a = await enroll(store, classA.id, studentId, { familyEmail });
    const b = await enroll(store, classB.id, studentId, { familyEmail });
    const fee = await feeInvoice(store, studentId, { familyEmail });
    return { studentId, a, b, fee };
  };

  test('switching billing off withdraws a queued fee only when no other billed class still waits on it', async () => {
    const { store } = await setup();

    // Another billed class is still waiting: the fee stays.
    const shared = await twoPending(store);
    await apply(store, shared.a.enrollment.id, E.BILLING_DISABLED, '2026-10-13');
    assert.equal((await store.getFee(feeKeyOf(shared.studentId))).status, 'invoiced');
    assert.equal((await store.getInvoice(shared.fee.invoice.id)).status, 'pending');

    // The other class has billing off itself: it does not keep the fee alive.
    const lone = await twoPending(store);
    await patch('enrollments', lone.b.enrollment.id, { billingEnabled: false });
    await apply(store, lone.a.enrollment.id, E.BILLING_DISABLED, '2026-10-13');
    assert.equal(await store.getFee(feeKeyOf(lone.studentId)), null, 'a fee that never left our system is dropped');
    assert.equal((await store.getInvoice(lone.fee.invoice.id)).status, 'void');
  });

  test('switching billing off never touches a fee that is already paid', async () => {
    const { store } = await setup();
    const cls = await newClass(store);
    const studentId = uid('stu');
    const enrolled = await enroll(store, cls.id, studentId);
    const fee = await feeInvoice(store, studentId);
    await patch('registrationFees', feeKeyOf(studentId), { status: 'paid', paidAt: '2026-10-12T00:00:00.000Z' });

    await apply(store, enrolled.enrollment.id, E.BILLING_DISABLED, '2026-10-13');
    assert.equal((await store.getFee(feeKeyOf(studentId))).status, 'paid');
    assert.equal((await store.getInvoice(fee.invoice.id)).status, 'pending');
  });

  test('waiving a fee: an invoice QuickBooks may already hold is flagged for staff, not silently dropped', async () => {
    const { store } = await setup();
    const waive = (studentId) => store.waiveRegistrationFee({
      studentId, familyEmail: 'fam@example.com', schoolYear: '2026-27', reason: 'Scholarship', actor: ACTOR
    });

    // Never attempted: simply voided, nothing to check in QuickBooks.
    const fresh = uid('stu');
    const freshFee = await feeInvoice(store, fresh);
    await waive(fresh);
    const freshInvoice = await store.getInvoice(freshFee.invoice.id);
    assert.equal(freshInvoice.status, 'void');
    assert.equal(freshInvoice.qbMayExist, false);

    // A create was attempted: QuickBooks may hold it.
    const tried = uid('stu');
    const triedFee = await feeInvoice(store, tried);
    await patch('invoices', triedFee.invoice.id, { attempts: 1 });
    await waive(tried);
    const triedInvoice = await store.getInvoice(triedFee.invoice.id);
    assert.equal(triedInvoice.status, 'void');
    assert.equal(triedInvoice.qbMayExist, true);
    assert.match(triedInvoice.lastError, /may already have created/);

    // Failed after QuickBooks created it: held, never voided here.
    const failed = uid('stu');
    const failedFee = await feeInvoice(store, failed);
    await patch('invoices', failedFee.invoice.id, { status: 'failed', quickbooksInvoiceId: 'QB-9' });
    await waive(failed);
    const failedInvoice = await store.getInvoice(failedFee.invoice.id);
    assert.equal(failedInvoice.status, 'failed');
    assert.equal(failedInvoice.feeWaived, true);

    // Already emailed: held so staff void it in QuickBooks.
    const sent = uid('stu');
    const sentFee = await feeInvoice(store, sent);
    await patch('invoices', sentFee.invoice.id, { status: 'sent', quickbooksInvoiceId: 'QB-10' });
    await waive(sent);
    assert.equal((await store.getInvoice(sentFee.invoice.id)).feeWaived, true);
  });

  test('waiving a fee: staff confirming a system waiver takes ownership of it', async () => {
    const { store } = await setup();
    const studentId = uid('stu');
    const waive = (automatic, reason) => store.waiveRegistrationFee({
      studentId, familyEmail: 'fam@example.com', schoolYear: '2026-27', reason, actor: ACTOR, automatic
    });
    await waive(true, 'No registration fee at this fee level.');
    assert.equal((await store.getFee(feeKeyOf(studentId))).automatic, true);
    await waive(true, 'again');
    assert.equal((await store.getFee(feeKeyOf(studentId))).automatic, true, 'the system does not take it over from itself');
    await waive(false, 'Staff decision');
    const owned = await store.getFee(feeKeyOf(studentId));
    assert.equal(owned.automatic, false);
    assert.equal(owned.waivedReason, 'Staff decision');
  });

  test('activating for a fee: other errors surface, and a settled fee reopens dropped students', async () => {
    const { store } = await setup();
    const studentId = uid('stu');
    const feeKey = feeKeyOf(studentId);
    // An enrollment awaiting this fee whose class has vanished.
    await db.collection('enrollments').doc('orphan').set({
      classId: 'no-such-class', studentId, status: 'pending_payment', registrationFeeKey: feeKey,
      billingEnabled: true, familyEmail: 'fam@example.com'
    });
    await assert.rejects(
      store.activateEnrollmentsForFee({ feeKey, event: E.FEE_PAID, actor: 'job:test' }),
      { code: 'not_found' }
    );
    await db.collection('enrollments').doc('orphan').delete();

    const cls = await newClass(store);
    const enrolled = await enroll(store, cls.id, studentId);
    await apply(store, enrolled.enrollment.id, E.DROP, '2026-10-14');
    await store.markBillingSettled(enrolled.enrollment.id);
    assert.notEqual((await store.getEnrollment(enrolled.enrollment.id)).billingSettledAt, null);
    const count = await store.activateEnrollmentsForFee({ feeKey, event: E.FEE_PAID, actor: 'job:test' });
    assert.equal(count, 0);
    assert.equal((await store.getEnrollment(enrolled.enrollment.id)).billingSettledAt, null);
  });

  test('settling billing: only a dropped enrollment, and only against the class version it was planned on', async () => {
    const { store, clockHelper } = await setup();
    const cls = await newClass(store);
    const active = await enroll(store, cls.id, uid('stu'), { billingEnabled: false });
    await store.markBillingSettled(active.enrollment.id);
    assert.equal((await store.getEnrollment(active.enrollment.id)).billingSettledAt || null, null);

    const dropped = await enroll(store, cls.id, uid('stu'), { billingEnabled: false });
    await apply(store, dropped.enrollment.id, E.DROP, '2026-10-14');
    const stale = (await store.getClass(cls.id)).updatedAt;
    clockHelper.advanceMinutes(5);
    await store.setSessionCancelled({ classId: cls.id, date: '2026-10-15', cancelled: true, actor: ACTOR });
    await store.markBillingSettled(dropped.enrollment.id, { classId: cls.id, classUpdatedAt: stale });
    assert.equal((await store.getEnrollment(dropped.enrollment.id)).billingSettledAt || null, null, 'the class changed since planning');

    await store.markBillingSettled(dropped.enrollment.id, {
      classId: cls.id, classUpdatedAt: (await store.getClass(cls.id)).updatedAt
    });
    assert.notEqual((await store.getEnrollment(dropped.enrollment.id)).billingSettledAt, null);
  });

  // ------------------------------------------------------- upgradeFee ---

  const upgrade = (store, studentId, amountCents = 15000) => store.upgradeFee({
    studentId, studentName: 'Ava Lee', familyEmail: 'fam@example.com', schoolYear: '2026-27',
    tierId: 'extended', amountCents, actor: 'job:test'
  });

  test('upgradeFee: a fee that has reached QuickBooks, or is no longer pending, is never changed', async () => {
    const { store } = await setup();

    const inQuickbooks = uid('stu');
    const a = await feeInvoice(store, inQuickbooks);
    await patch('invoices', a.invoice.id, { quickbooksInvoiceId: 'QB-1' });
    assert.deepEqual(await upgrade(store, inQuickbooks), { upgraded: false });

    const sent = uid('stu');
    const b = await feeInvoice(store, sent);
    await patch('invoices', b.invoice.id, { status: 'sent' });
    assert.deepEqual(await upgrade(store, sent), { upgraded: false });

    const lower = uid('stu');
    await feeInvoice(store, lower);
    assert.deepEqual(await upgrade(store, lower, 7500), { upgraded: false });

    const pending = uid('stu');
    const c = await feeInvoice(store, pending);
    assert.deepEqual(await upgrade(store, pending), { upgraded: true, invoiceId: c.invoice.id });
    assert.equal((await store.getInvoice(c.invoice.id)).lines[0].amountCents, 15000);
  });

  test('upgradeFee: a system waiver becomes an invoice and only billed, active siblings return to awaiting-fee', async () => {
    const { store } = await setup();
    const classA = await newClass(store, { name: 'A' });
    const classB = await newClass(store, { name: 'B' });
    const studentId = uid('stu');
    const billed = await enroll(store, classA.id, studentId, { billingEnabled: false });
    const unbilled = await enroll(store, classB.id, studentId, { billingEnabled: false });
    await patch('enrollments', billed.enrollment.id, { billingEnabled: true });
    await db.collection('registrationFees').doc(feeKeyOf(studentId)).set({
      studentId, familyEmail: 'fam@example.com', schoolYear: '2026-27', tierId: 'free', status: 'waived',
      invoiceId: null, waivedReason: 'No registration fee at this fee level.', automatic: true,
      createdAt: '2026-10-12T00:00:00.000Z', paidAt: null
    });

    const result = await upgrade(store, studentId);
    assert.equal(result.upgraded, true);
    assert.equal((await store.getEnrollment(billed.enrollment.id)).status, 'pending_payment');
    assert.equal((await store.getEnrollment(unbilled.enrollment.id)).status, 'active');
    const fee = await store.getFee(feeKeyOf(studentId));
    assert.equal(fee.status, 'invoiced');
    assert.equal(fee.automatic, false);
  });

  test('upgradeFee: a waiver staff decided is never replaced by an invoice', async () => {
    const { store } = await setup();
    const studentId = uid('stu');
    await store.waiveRegistrationFee({
      studentId, familyEmail: 'fam@example.com', schoolYear: '2026-27', reason: 'Scholarship', actor: ACTOR
    });
    assert.deepEqual(await upgrade(store, studentId), { upgraded: false });
    assert.equal((await store.getFee(feeKeyOf(studentId))).status, 'waived');
    assert.equal((await db.collection('invoices').get()).size, 0);
  });

  test('recount: students awaiting their fee hold a seat, the waitlist does not', async () => {
    const { store } = await setup();
    const cls = await newClass(store, { capacity: 3 });
    await enroll(store, cls.id, uid('stu'), { billingEnabled: false }); // active
    await enroll(store, cls.id, uid('stu')); // pending_payment
    await enroll(store, cls.id, uid('stu'), { billingEnabled: false }); // active
    await enroll(store, cls.id, uid('stu')); // waitlisted
    await patch('classes', cls.id, { seatsTaken: 0, waitlistCount: 0 });
    const counted = await store.recountSeats({ classId: cls.id, actor: ACTOR });
    assert.deepEqual(counted, { seatsTaken: 3, waitlistCount: 1 });
  });

  // ------------------------------------------------- tuition invoicing ---

  const seedBilledEnrollment = async ({ cls, familyEmail, feeStatus = 'paid', billingEnabled = true, withFee = true, startDate = '2026-10-13' }) => {
    const studentId = uid('stu');
    const feeKey = feeKeyOf(studentId);
    const id = `${cls.id}__${studentId}`;
    await db.collection('enrollments').doc(id).set({
      classId: cls.id, className: cls.name, studentId, studentName: 'Ava Lee', familyEmail, status: 'active',
      startDate, gaps: [], droppedOn: null, billingEnabled, billingSettledAt: null,
      registrationFeeKey: feeKey, schoolYear: '2026-27', waitlistedSince: null, billingFrom: null, billingOffAt: null,
      source: 'admin', createdAt: '2026-10-01T00:00:00.000Z'
    });
    if (withFee) {
      await db.collection('registrationFees').doc(feeKey).set({
        studentId, familyEmail, schoolYear: '2026-27', tierId: 'standard', status: feeStatus,
        invoiceId: null, waivedReason: null, createdAt: '2026-10-01T00:00:00.000Z', paidAt: null
      });
    }
    return id;
  };

  const tuition = (store, familyEmail, enrollmentIds) => store.createTuitionInvoice({
    familyEmail, enrollmentIds, todayStr: '2026-10-12', leadDays: 0, runKey: '2026-10-12', actor: 'job:test'
  });

  test('tuition invoice: needs a settled fee, and a billing-on student', async () => {
    const { store } = await setup();
    const cls = await newClass(store);
    const familyEmail = 'fam@example.com';
    const unpaid = await seedBilledEnrollment({ cls, familyEmail, feeStatus: 'invoiced' });
    const noFee = await seedBilledEnrollment({ cls, familyEmail, withFee: false });
    const billingOff = await seedBilledEnrollment({ cls, familyEmail, billingEnabled: false });
    assert.deepEqual(await tuition(store, familyEmail, [unpaid, noFee, billingOff]), { created: false, reason: 'nothing_due' });

    const waived = await seedBilledEnrollment({ cls, familyEmail, feeStatus: 'waived' });
    const result = await tuition(store, familyEmail, [unpaid, noFee, billingOff, waived]);
    assert.equal(result.created, true);
    assert.deepEqual(result.invoice.lines.map((line) => line.enrollmentId), [waived]);
  });

  test('tuition invoice: capped at 200 lines, and only those lines are marked billed', async () => {
    const { store } = await setup();
    const cls = await newClass(store, { capacity: null });
    const familyEmail = 'big@example.com';
    const ids = [];
    for (let i = 0; i < 201; i += 1) ids.push(await seedBilledEnrollment({ cls, familyEmail }));

    const result = await tuition(store, familyEmail, ids);
    assert.equal(result.created, true);
    assert.equal(result.invoice.lines.length, 200);
    assert.equal(result.more, true);
    const markers = await db.collectionGroup('billedPeriods').get();
    assert.equal(markers.size, 200, 'the line left out stays billable by the next run');

    const next = await tuition(store, familyEmail, ids);
    assert.equal(next.created, true);
    assert.equal(next.invoice.lines.length, 1);
    assert.equal(next.more, false);
  });

  test('tuition invoice: only classes that actually got a line become locked', async () => {
    const { store } = await setup();
    const due = await newClass(store, { name: 'Due' });
    const later = await newClass(store, { name: 'Later', startDate: '2026-12-01', endDate: '2026-12-30' });
    const familyEmail = 'fam@example.com';
    const a = await seedBilledEnrollment({ cls: due, familyEmail });
    const b = await seedBilledEnrollment({ cls: later, familyEmail, startDate: '2026-12-01' });
    const result = await tuition(store, familyEmail, [a, b]);
    assert.equal(result.created, true);
    assert.deepEqual(result.invoice.lines.map((line) => line.classId), [due.id]);
    assert.notEqual((await store.getClass(due.id)).billingLockedAt, null);
    assert.equal((await store.getClass(later.id)).billingLockedAt, null);
  });

  test('bill again: only a voided tuition invoice, and only markers it still owns, are released', async () => {
    const { store } = await setup();
    const cls = await newClass(store);
    const familyEmail = 'fam@example.com';
    const enrollmentId = await seedBilledEnrollment({ cls, familyEmail });
    const created = await tuition(store, familyEmail, [enrollmentId]);
    const invoiceId = created.invoice.id;
    const [line] = created.invoice.lines;

    await assert.rejects(store.rebillVoidedInvoice({ invoiceId, actor: ACTOR }), { code: 'precondition' });

    const fee = await feeInvoice(store, uid('stu'));
    await patch('invoices', fee.invoice.id, { status: 'void' });
    await assert.rejects(store.rebillVoidedInvoice({ invoiceId: fee.invoice.id, actor: ACTOR }), { code: 'precondition' });

    await patch('invoices', invoiceId, { status: 'void' });
    const markerRef = db.collection('enrollments').doc(enrollmentId).collection('billedPeriods').doc(line.periodKey);
    await markerRef.update({ invoiceId: 'some-other-invoice' });
    assert.deepEqual(await store.rebillVoidedInvoice({ invoiceId, actor: ACTOR }), { released: 0 });
    assert.equal((await markerRef.get()).exists, true, 'a marker now owned by another invoice is left alone');
  });

  // -------------------------------------------------- invoice claims ---

  test('send claim: only a created, un-held invoice, one worker at a time', async () => {
    const { store, clockHelper } = await setup();
    const fee = await feeInvoice(store, uid('stu'));
    const id = fee.invoice.id;
    assert.equal((await store.claimInvoiceForSend({ invoiceId: id })).reason, 'not_created');
    assert.equal((await store.claimInvoiceForSend({ invoiceId: 'nope' })).reason, 'missing');

    await patch('invoices', id, { status: 'created', feeWaived: true });
    assert.equal((await store.claimInvoiceForSend({ invoiceId: id })).reason, 'held');
    await patch('invoices', id, { feeWaived: false, amountMismatch: true });
    assert.equal((await store.claimInvoiceForSend({ invoiceId: id })).reason, 'held');
    await patch('invoices', id, { amountMismatch: false });

    const first = await store.claimInvoiceForSend({ invoiceId: id });
    assert.equal(first.ok, true);
    assert.equal((await store.getInvoice(id)).sendClaimedAt, clockHelper.clock());
    assert.equal((await store.claimInvoiceForSend({ invoiceId: id })).reason, 'busy');
    clockHelper.advanceMinutes(1.98); // 118.8s
    assert.equal((await store.claimInvoiceForSend({ invoiceId: id })).reason, 'busy');
    clockHelper.advanceMinutes(0.02); // exactly 120s
    assert.equal((await store.claimInvoiceForSend({ invoiceId: id })).ok, true);

    await store.releaseInvoiceSend(id);
    assert.equal((await store.getInvoice(id)).sendClaimedAt, null);
    await patch('invoices', id, { feeWaived: true });
    assert.equal((await store.claimInvoiceForSend({ invoiceId: id, force: true })).ok, true, 'staff can force a held invoice');
  });

  test('sync claim: a live claim blocks others until it is exactly 120 seconds old', async () => {
    const { store, clockHelper } = await setup();
    const fee = await feeInvoice(store, uid('stu'));
    const id = fee.invoice.id;
    const claimed = await store.claimInvoiceForSync({ invoiceId: id });
    assert.equal(claimed.status, 'syncing');
    assert.equal(claimed.attempts, 1);

    clockHelper.advanceMinutes(1.9); // 114s
    assert.equal(await store.claimInvoiceForSync({ invoiceId: id }), null);
    clockHelper.advanceMinutes(0.1); // exactly 120s
    const again = await store.claimInvoiceForSync({ invoiceId: id });
    assert.equal(again.status, 'syncing');
    assert.equal(again.attempts, 2);
  });

  test('sync claim: a fee invoice whose fee was paid or voided another way is withdrawn, not created', async () => {
    const { store } = await setup();
    for (const status of ['paid', 'void']) {
      const studentId = uid('stu');
      const fee = await feeInvoice(store, studentId);
      await patch('registrationFees', feeKeyOf(studentId), { status });
      assert.equal(await store.claimInvoiceForSync({ invoiceId: fee.invoice.id }), null);
      const invoice = await store.getInvoice(fee.invoice.id);
      assert.equal(invoice.status, 'void');
      assert.equal(invoice.qbMayExist, false);
    }
  });

  // ------------------------------------------------ invoice event effects ---

  test('invoice events: paid/void settle the fee record only while it is still invoiced', async () => {
    const { store } = await setup();
    const sentInvoice = async (studentId) => {
      const fee = await feeInvoice(store, studentId);
      await patch('invoices', fee.invoice.id, { status: 'sent', quickbooksInvoiceId: `QB-${studentId}` });
      return fee.invoice.id;
    };

    const normal = uid('stu');
    const normalInvoice = await sentInvoice(normal);
    const paid = await store.applyInvoiceEvent({ invoiceId: normalInvoice, event: V.BALANCE_ZERO, actor: 'job:test' });
    assert.equal(paid.feeStatus, 'paid');
    assert.equal((await store.getFee(feeKeyOf(normal))).status, 'paid');
    assert.notEqual((await store.getInvoice(normalInvoice)).paidAt, null);

    const waived = uid('stu');
    const waivedInvoice = await sentInvoice(waived);
    await patch('registrationFees', feeKeyOf(waived), { status: 'waived' });
    const afterPaid = await store.applyInvoiceEvent({ invoiceId: waivedInvoice, event: V.BALANCE_ZERO, actor: 'job:test' });
    assert.equal(afterPaid.feeStatus, null);
    assert.equal((await store.getFee(feeKeyOf(waived))).status, 'waived');

    const paidFee = uid('stu');
    const paidFeeInvoice = await sentInvoice(paidFee);
    await patch('registrationFees', feeKeyOf(paidFee), { status: 'paid' });
    const afterVoid = await store.applyInvoiceEvent({ invoiceId: paidFeeInvoice, event: V.VOIDED, actor: 'job:test' });
    assert.equal(afterVoid.feeStatus, null);
    assert.equal((await store.getFee(feeKeyOf(paidFee))).status, 'paid');

    const voided = uid('stu');
    const voidedInvoice = await sentInvoice(voided);
    const voidResult = await store.applyInvoiceEvent({ invoiceId: voidedInvoice, event: V.VOIDED, actor: 'job:test' });
    assert.equal(voidResult.feeStatus, 'void');
    assert.equal((await store.getFee(feeKeyOf(voided))).status, 'void');
  });

  test('invoice events: claim fields, first-send time, attempt reset and failure audit', async () => {
    const { store, clockHelper } = await setup();

    // claimedAt is cleared as soon as the invoice leaves syncing.
    const a = await feeInvoice(store, uid('stu'));
    const claimed = await store.claimInvoiceForSync({ invoiceId: a.invoice.id });
    assert.notEqual(claimed.claimedAt, null);
    await store.applyInvoiceEvent({
      invoiceId: a.invoice.id, event: V.QB_CREATED, actor: 'job:test', patch: { quickbooksInvoiceId: 'QB-1' }
    });
    assert.equal((await store.getInvoice(a.invoice.id)).claimedAt, null);

    // The first send time is never overwritten.
    await patch('invoices', a.invoice.id, { sentAt: '2026-01-01T00:00:00.000Z' });
    await store.applyInvoiceEvent({ invoiceId: a.invoice.id, event: V.QB_SENT, actor: 'job:test' });
    assert.equal((await store.getInvoice(a.invoice.id)).sentAt, '2026-01-01T00:00:00.000Z');

    // The fifth failed send fails the invoice and is audited.
    const b = await feeInvoice(store, uid('stu'));
    await patch('invoices', b.invoice.id, { status: 'created', quickbooksInvoiceId: 'QB-2', sendAttempts: 4 });
    const failed = await store.applyInvoiceEvent({
      invoiceId: b.invoice.id, event: V.SEND_FAILED, actor: 'job:test', patch: { lastError: 'mail rejected' }
    });
    assert.equal(failed.invoice.status, 'failed');
    const audit = await store.listAuditEvents({ invoiceId: b.invoice.id });
    assert.deepEqual(audit.filter((event) => event.type === 'invoice_failed').map((event) => event.reason), ['mail rejected']);

    // Staff retry of a failed, already-created invoice starts the send budget again.
    clockHelper.advanceMinutes(1);
    const retried = await store.applyInvoiceEvent({ invoiceId: b.invoice.id, event: V.STAFF_RETRY, actor: ACTOR });
    assert.equal(retried.invoice.status, 'created');
    assert.equal((await store.getInvoice(b.invoice.id)).sendAttempts, 0);
  });

  test('invoice events: a QuickBooks id supplied with the retry decides between re-sending and re-creating', async () => {
    const { store } = await setup();
    const fee = await feeInvoice(store, uid('stu'));
    await patch('invoices', fee.invoice.id, { status: 'failed' });
    const retried = await store.applyInvoiceEvent({
      invoiceId: fee.invoice.id, event: V.STAFF_RETRY, actor: ACTOR, patch: { quickbooksInvoiceId: 'QB-5' }
    });
    assert.equal(retried.invoice.status, 'created');
  });

  // -------------------------------------------------- staff work counts ---

  test('acknowledge: only voided tuition, or a voided invoice QuickBooks may still hold', async () => {
    const { store } = await setup();
    const cls = await newClass(store);
    const familyEmail = 'fam@example.com';
    const enrollmentId = await seedBilledEnrollment({ cls, familyEmail });
    const tuitionInvoice = (await tuition(store, familyEmail, [enrollmentId])).invoice.id;

    await assert.rejects(store.acknowledgeVoidedInvoice({ invoiceId: tuitionInvoice, actor: ACTOR }), { code: 'precondition' });
    await patch('invoices', tuitionInvoice, { status: 'void' });
    await store.acknowledgeVoidedInvoice({ invoiceId: tuitionInvoice, actor: ACTOR });
    assert.notEqual((await store.getInvoice(tuitionInvoice)).acknowledgedAt, null);

    const fee = await feeInvoice(store, uid('stu'));
    await patch('invoices', fee.invoice.id, { status: 'void' });
    await assert.rejects(store.acknowledgeVoidedInvoice({ invoiceId: fee.invoice.id, actor: ACTOR }), { code: 'precondition' });
    await patch('invoices', fee.invoice.id, { qbMayExist: true });
    await store.acknowledgeVoidedInvoice({ invoiceId: fee.invoice.id, actor: ACTOR });
    assert.equal(await store.countVoidedAwaitingDecision(), 0);
  });

  test('held fee invoice count includes sent invoices but not created or paid ones', async () => {
    const { store } = await setup();
    const make = async (status, feeWaived) => {
      const fee = await feeInvoice(store, uid('stu'));
      await patch('invoices', fee.invoice.id, { status, feeWaived });
    };
    await make('pending', true);
    await make('syncing', true);
    await make('sent', true);
    await make('created', true);
    await make('paid', true);
    await make('sent', false);
    assert.equal(await store.countHeldFeeInvoices(), 3);
  });

  // ------------------------------------------------ registration requests ---

  test('requests: a repeat submission keeps every class asked for, up to twenty, and releasing never reopens a resolved request', async () => {
    const { store } = await setup();
    const base = {
      normalizedEmail: 'fam@example.com', normalizedStudentName: 'ava lee', email: 'fam@example.com',
      studentName: 'Ava Lee', contactName: 'Pat', reason: 'awaiting_approval'
    };
    const first = await store.createRegistrationRequest({ ...base, classIds: ['c1', 'c2', 'c3'] });
    assert.equal(first.created, true);
    const second = await store.createRegistrationRequest({ ...base, classIds: ['c3', 'c4', 'c5', 'c6', 'c7'] });
    assert.deepEqual(second, { id: first.id, created: false });
    const merged = await store.getRegistrationRequest(first.id);
    assert.deepEqual(merged.classIds, ['c1', 'c2', 'c3', 'c4', 'c5', 'c6', 'c7']);
    for (let n = 8; n <= 24; n += 1) await store.createRegistrationRequest({ ...base, classIds: [`c${n}`] });
    assert.equal((await store.getRegistrationRequest(first.id)).classIds.length, 20);

    await store.claimRegistrationRequest({ requestId: first.id, actor: ACTOR });
    await store.resolveRegistrationRequest({ requestId: first.id, status: 'approved', actor: ACTOR });
    await store.releaseRegistrationRequest({ requestId: first.id });
    assert.equal((await store.getRegistrationRequest(first.id)).status, 'approved');

    const open = await store.createRegistrationRequest({ ...base, normalizedStudentName: 'zed', classIds: ['c1'] });
    await store.claimRegistrationRequest({ requestId: open.id, actor: ACTOR });
    assert.equal((await store.getRegistrationRequest(open.id)).status, 'processing');
    await store.releaseRegistrationRequest({ requestId: open.id });
    assert.equal((await store.getRegistrationRequest(open.id)).status, 'new');
  });

  test('requests: nobody can dismiss one that someone else is halfway through, and the one they hold has every class', async () => {
    const { store, clockHelper } = await setup();
    const base = { normalizedEmail: 'fam@example.com', normalizedStudentName: 'ava lee', email: 'fam@example.com', studentName: 'Ava Lee', contactName: 'Pat' };
    const { id } = await store.createRegistrationRequest({ ...base, classIds: ['c1'] });
    // The owner has the request open when the family adds a class.
    await store.createRegistrationRequest({ ...base, classIds: ['c2'] });
    const held = await store.claimRegistrationRequest({ requestId: id, actor: ACTOR });
    assert.deepEqual(held.classIds, ['c1', 'c2']);

    const dismiss = () => store.resolveRegistrationRequest({ requestId: id, status: 'dismissed', actor: 'owner:other' });
    await assert.rejects(dismiss(), /already handled/);
    // Six minutes on, whoever held it is gone.
    clockHelper.set('2026-10-12T14:06:00.000Z');
    await dismiss();
    assert.equal((await store.getRegistrationRequest(id)).status, 'dismissed');
  });
}
