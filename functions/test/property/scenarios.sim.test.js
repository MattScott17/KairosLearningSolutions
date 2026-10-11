'use strict';

// Minimised reproductions of defects found by the random simulation and by
// reading the code. Each test asserts the CORRECT behaviour, so a failing test
// is a live defect (see the report for severity). Own emulator on port 8202:
//   cd functions && firebase emulators:exec --config test/property/firebase.property.json \
//     --only firestore --project demo-kairos \
//     "node --test --test-concurrency=1 test/property/scenarios.sim.test.js"

const test = require('node:test');
const assert = require('node:assert/strict');
const { initializeApp } = require('firebase-admin/app');
const { getFirestore } = require('firebase-admin/firestore');

const EMULATOR = Boolean(process.env.FIRESTORE_EMULATOR_HOST);

if (!EMULATOR) {
  test('scenario repros (skipped: Firestore emulator not running)', { skip: 'run via firebase emulators:exec' }, () => {});
} else {
  const { createClassStore } = require('../../classStore');
  const { createBillingEngine } = require('../../classBillingEngine');
  const billing = require('../../classBilling');
  const states = require('../../classStates');
  const { makeFakeQuickbooks, makeClock, makeClassValue, transient } = require('../integration/helpers');

  let counter = 0;
  const setup = async (settings = {}) => {
    counter += 1;
    const projectId = `demo-scn-${process.pid}-${counter}`;
    const app = initializeApp({ projectId }, `scn-${projectId}`);
    const db = getFirestore(app);
    const clockHelper = makeClock('2026-10-12T14:00:00.000Z');
    const store = createClassStore({ db, clock: clockHelper.clock });
    const qb = makeFakeQuickbooks();
    const state = {
      settings: {
        classBillingEnabled: true,
        timezone: 'America/New_York',
        registrationFeeTiers: [
          { id: 'standard', label: 'Standard', amountCents: 7500 },
          { id: 'extended', label: 'Extended', amountCents: 15000 },
          { id: 'free', label: 'Free', amountCents: 0 }
        ],
        defaultRegistrationFeeTier: 'standard',
        ...settings
      },
      today: '2026-10-12',
      connected: true
    };
    const crash = { created: 0 };
    const engineStore = new Proxy(store, {
      get(target, prop) {
        if (prop !== 'applyInvoiceEvent') return target[prop];
        return async (args) => {
          if (args.event === 'QB_CREATED' && crash.created > 0) {
            crash.created -= 1;
            throw new Error('simulated crash before recording QuickBooks invoice');
          }
          return target.applyInvoiceEvent(args);
        };
      }
    });
    const engine = createBillingEngine({
      store: engineStore,
      quickbooks: qb,
      getSettings: async () => state.settings,
      isQuickbooksConnected: async () => state.connected,
      ensureCustomer: async () => '58',
      getItemIds: async () => ({ tuition: '11', registration: '12' }),
      getToday: () => state.today,
      clock: clockHelper.clock,
      log: () => {}
    });
    const settings2 = billing.normalizeBillingSettings(state.settings);
    const enroll = (classId, studentId, overrides = {}) => store.enrollStudent({
      classId,
      studentId,
      studentName: studentId,
      familyEmail: 'fam@example.com',
      source: 'admin',
      actor: 'owner:sim',
      startDate: state.today,
      billingEnabled: true,
      schoolYear: overrides.schoolYear || null,
      ...overrides
    });
    const schoolYearOf = async (classId) => billing.getSchoolYearKey((await store.getClass(classId)).startDate, settings2.schoolYearStartMonth);
    // Enrolls (as the admin callable does), reconciles the fee, and sends it.
    const enrollAndSettle = async (classId, studentId, { pay = false } = {}) => {
      const schoolYear = await schoolYearOf(classId);
      const r = await enroll(classId, studentId, { schoolYear });
      await engine.reconcileEnrollmentBilling(r.enrollment.id);
      await engine.processQueue();
      if (pay) {
        for (const [id, invoice] of qb.invoices) if (invoice.balanceCents > 0 && invoice.totalCents > 0) qb.pay(id);
        await engine.processQueue();
      }
      return r.enrollment.id;
    };
    return { db, store, qb, engine, state, enroll, enrollAndSettle, schoolYearOf, clockHelper, crash };
  };

  test('REPRO flat class: a session can be cancelled after the (unaffected) flat price was invoiced', async () => {
    const { store, engine, qb, enrollAndSettle } = await setup();
    const cls = await store.createClass({
      value: makeClassValue({
        pricing: { model: 'flat', amountCents: 30000 },
        billing: { frequency: 'once', timing: 'advance' },
        startDate: '2026-10-13',
        endDate: '2026-12-10'
      }),
      actor: 'owner:sim'
    });
    await enrollAndSettle(cls.id, 'ava', { pay: true });
    const run = await engine.runBilling();
    assert.equal(run.created, 1, 'flat tuition invoiced in advance');
    assert.equal(qb.invoices.size, 2);

    // A December session is cancelled by the school. The flat price cannot change.
    await assert.doesNotReject(
      store.setSessionCancelled({ classId: cls.id, date: '2026-12-08', cancelled: true, actor: 'owner:sim' }),
      'cancelling a future session of a flat-priced class must not be blocked by "already invoiced"'
    );
  });

  test('class start date cannot move once students are enrolled (it decides their school year and fee)', async () => {
    const { store, enrollAndSettle } = await setup();
    const value = makeClassValue({ startDate: '2026-07-21', endDate: '2026-09-30', capacity: 5 });
    const cls = await store.createClass({ value, actor: 'owner:sim' });
    const first = await enrollAndSettle(cls.id, 'ava', { pay: true });
    assert.equal((await store.getEnrollment(first)).status, 'active');
    assert.equal((await store.getFee('ava__2025-26')).status, 'paid', 'fee year follows the class start date');

    await assert.rejects(
      () => store.updateClass({ classId: cls.id, value: { ...value, startDate: '2026-08-11' }, actor: 'owner:sim' }),
      (error) => error.code === 'precondition'
    );
    // Other edits still work.
    await store.updateClass({ classId: cls.id, value: { ...value, capacity: 6 }, actor: 'owner:sim' });
  });

  test('REPRO free-level class then paid-level class: first enrollment stays "active" while its fee is unpaid and the roster claims it is paid', async () => {
    const { store, engine, qb, state, enrollAndSettle } = await setup();
    const free = await store.createClass({
      value: makeClassValue({ name: 'Free Art', registrationFeeTier: 'free', pricing: { model: 'per_session', amountCents: 2000 } }),
      actor: 'owner:sim'
    });
    const paid = await store.createClass({
      value: makeClassValue({ name: 'Paid Math', registrationFeeTier: 'extended', pricing: { model: 'per_session', amountCents: 3000 } }),
      actor: 'owner:sim'
    });
    const a = await enrollAndSettle(free.id, 'ava');
    assert.equal((await store.getEnrollment(a)).status, 'active');
    assert.equal((await store.getFee('ava__2026-27')).status, 'waived');

    const b = await enrollAndSettle(paid.id, 'ava');
    const fee = await store.getFee('ava__2026-27');
    assert.equal(fee.status, 'invoiced', 'a real $150 fee replaces the automatic waiver');
    assert.equal((await store.getEnrollment(b)).status, 'pending_payment');

    // The first class: still "active"; what do staff see, and is it billed?
    const enrollmentA = await store.getEnrollment(a);
    const explained = states.explainEnrollmentBilling({
      cls: await store.getClass(free.id),
      enrollment: enrollmentA,
      fee,
      feeInvoice: await store.getInvoice(fee.invoiceId),
      settings: billing.normalizeBillingSettings(state.settings),
      quickbooksConnected: true
    });
    const run = await engine.runBilling({ dryRun: true });
    const blockedA = run.blocked.find((x) => x.enrollmentId === a);
    // Whatever the policy, the roster must not say the fee is paid while it is only invoiced.
    assert.ok(!/fee paid/i.test(explained.message) || fee.status === 'paid',
      `roster says "${explained.message}" while the fee is ${fee.status} (tuition ${blockedA ? 'is held: ' + blockedA.code : 'is billed'})`);
    assert.ok(qb.invoices.size >= 1);
  });

  test('REPRO fee invoice held after a drop is never sent when the student is re-enrolled', async () => {
    const { store, engine, qb, state, enroll, schoolYearOf, clockHelper } = await setup();
    const cls = await store.createClass({ value: makeClassValue(), actor: 'owner:sim' });
    const schoolYear = await schoolYearOf(cls.id);
    const r = await enroll(cls.id, 'ava', { schoolYear });
    await engine.reconcileEnrollmentBilling(r.enrollment.id);
    // QuickBooks creates the invoice but emailing it fails (so it sits "created").
    qb.failNext('sendInvoice', transient('mail outage'));
    const fee = await store.getFee(`ava__${schoolYear}`);
    await engine.syncInvoice(fee.invoiceId);
    assert.equal((await store.getInvoice(fee.invoiceId)).status, 'created');

    // The family changes its mind: staff drop and later re-enrol the student.
    await store.applyEnrollmentEvent({ enrollmentId: r.enrollment.id, event: states.ENROLLMENT_EVENTS.DROP, actor: 'owner:sim', todayStr: state.today });
    const again = await enroll(cls.id, 'ava', { schoolYear });
    assert.equal(again.enrollment.status, 'pending_payment');
    state.today = '2026-10-13';
    for (let i = 0; i < 3; i += 1) {
      clockHelper.advanceMinutes(30);
      await engine.processQueue();
    }
    const invoice = await store.getInvoice(fee.invoiceId);
    assert.ok(
      ['sent', 'paid'].includes(invoice.status) || qb.counters.sent > 0,
      `re-enrolled student awaits a fee invoice that is ${invoice.status} (feeWaived=${invoice.feeWaived}) and the queue will never email it`
    );
  });
  test('HANDLED crash after QuickBooks created the fee invoice, then fee waived: staff are told to check QuickBooks', async () => {
    const { store, engine, qb, enroll, schoolYearOf, clockHelper, crash } = await setup();
    const cls = await store.createClass({ value: makeClassValue(), actor: 'owner:sim' });
    const schoolYear = await schoolYearOf(cls.id);
    const r = await enroll(cls.id, 'ava', { schoolYear });
    await engine.reconcileEnrollmentBilling(r.enrollment.id);
    const fee = await store.getFee(`ava__${schoolYear}`);

    crash.created = 1; // the worker dies after QuickBooks answered, before we record the id
    await assert.rejects(engine.syncInvoice(fee.invoiceId), /simulated crash/);
    assert.equal(qb.counters.created, 1, 'QuickBooks now holds the invoice');

    await store.waiveRegistrationFee({
      studentId: 'ava', familyEmail: 'fam@example.com', schoolYear, reason: 'scholarship', actor: 'owner:sim'
    });
    clockHelper.advanceMinutes(30);
    await engine.processQueue();

    const after = await store.getInvoice(fee.invoiceId);
    assert.equal(after.status, 'void');
    assert.equal(after.quickbooksInvoiceId, null);
    assert.equal(after.qbMayExist, true, 'the orphan is surfaced to staff rather than silently lost');
    assert.equal(qb.counters.sent, 0, 'and never emailed');
  });
}
