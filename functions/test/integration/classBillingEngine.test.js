'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  EMULATOR, db, clearDatabase, uid, makeClock, makeClassValue, makeFakeQuickbooks, transient, validation
} = require('./helpers');

if (!EMULATOR) {
  test('billing engine integration tests (skipped: Firestore emulator not running)', { skip: 'run via npm run test:integration' }, () => {});
} else {
  const { createClassStore } = require('../../classStore');
  const { createBillingEngine } = require('../../classBillingEngine');
  const { ENROLLMENT_EVENTS: E } = require('../../classStates');

  const setup = async ({ settings = {}, connected = true } = {}) => {
    await clearDatabase();
    const clockHelper = makeClock('2026-10-12T14:00:00.000Z');
    const store = createClassStore({ db, clock: clockHelper.clock });
    const qb = makeFakeQuickbooks();
    const state = {
      settings: { classBillingEnabled: true, timezone: 'America/New_York', ...settings },
      today: '2026-10-12',
      connected
    };
    const engine = createBillingEngine({
      store,
      quickbooks: qb,
      getSettings: async () => state.settings,
      isQuickbooksConnected: async () => state.connected,
      ensureCustomer: async () => '58',
      getItemIds: async () => ({ tuition: '11', registration: '12' }),
      getToday: () => state.today,
      clock: clockHelper.clock,
      log: () => {}
    });
    return { store, qb, engine, state, clockHelper };
  };

  const enroll = (store, classId, studentId, overrides = {}) => store.enrollStudent({
    classId,
    studentId,
    studentName: 'Ava Lee',
    familyEmail: `${uid('fam')}@example.com`,
    source: 'admin',
    actor: 'owner:test',
    startDate: '2026-10-13',
    billingEnabled: true,
    schoolYear: '2026-27',
    ...overrides
  });

  // Gets a student fully through the registration fee so tuition can bill.
  const settleFee = async ({ store, engine, qb, classId, studentId, familyEmail }) => {
    const enrolled = await enroll(store, classId, studentId, { familyEmail });
    await engine.reconcileEnrollmentBilling(enrolled.enrollment.id);
    const fee = await store.getFee(`${studentId}__2026-27`);
    await engine.syncInvoice(fee.invoiceId);
    const invoice = await store.getInvoice(fee.invoiceId);
    qb.pay(invoice.quickbooksInvoiceId);
    await engine.syncPayments();
    return enrolled.enrollment.id;
  };

  const invoicesFor = async (familyEmail) => {
    const snap = await db.collection('invoices').where('familyEmail', '==', familyEmail).get();
    return snap.docs.map((doc) => ({ id: doc.id, ...doc.data() }));
  };

  test('lifecycle: fee invoice → paid → enrollment active → tuition billed once, even concurrently', async () => {
    const { store, qb, engine, state } = await setup();
    const cls = await store.createClass({ value: makeClassValue(), actor: 'owner:test' });
    const studentId = uid('stu');
    const familyEmail = `${uid('fam')}@example.com`;

    const enrolled = await enroll(store, cls.id, studentId, { familyEmail });
    assert.equal(enrolled.enrollment.status, 'pending_payment');

    const reconciled = await engine.reconcileEnrollmentBilling(enrolled.enrollment.id);
    assert.equal(reconciled.action, 'fee_invoiced');
    // Running it again is a no-op.
    const again = await engine.reconcileEnrollmentBilling(enrolled.enrollment.id);
    assert.equal(again.action, 'skipped');

    const fee = await store.getFee(`${studentId}__2026-27`);
    const synced = await engine.syncInvoice(fee.invoiceId);
    assert.equal(synced.invoice.status, 'sent');
    assert.equal(synced.invoice.payUrl, `https://pay.test/${synced.invoice.quickbooksInvoiceId}`);
    assert.equal(qb.counters.created, 1);
    assert.equal(qb.counters.sent, 1);
    const qbLine = qb.invoices.get(synced.invoice.quickbooksInvoiceId).body.Line[0];
    assert.equal(qbLine.Amount, 75);
    assert.equal(qbLine.SalesItemLineDetail.ItemRef.value, '12');

    // Fee unpaid: the enrollment is awaiting payment, so nothing is invoiced.
    const unpaid = await engine.runBilling({ dryRun: true });
    assert.equal(unpaid.invoices.length, 0);

    qb.pay(synced.invoice.quickbooksInvoiceId);
    const payments = await engine.syncPayments();
    assert.deepEqual({ paid: payments.paid, activated: payments.activated }, { paid: 1, activated: 1 });
    assert.equal((await store.getEnrollment(enrolled.enrollment.id)).status, 'active');
    assert.equal((await store.getFee(`${studentId}__2026-27`)).status, 'paid');

    // Week of Oct 12 is due today (weekly, in advance): 2 sessions × $40.
    const run = await engine.runBilling();
    assert.equal(run.created, 1);
    assert.equal(run.invoices[0].totalCents, 8000);
    const familyInvoices = await invoicesFor(familyEmail);
    const tuition = familyInvoices.find((invoice) => invoice.kind === 'tuition');
    assert.equal(tuition.status, 'sent');

    // Re-running the same day bills nothing more.
    const rerun = await engine.runBilling();
    assert.equal(rerun.created, 0);

    // Three overlapping runs a week later create exactly one more invoice.
    state.today = '2026-10-19';
    const runs = await Promise.all([engine.runBilling(), engine.runBilling(), engine.runBilling()]);
    assert.equal(runs.reduce((sum, r) => sum + r.created, 0) >= 1, true);
    const tuitionInvoices = (await invoicesFor(familyEmail)).filter((invoice) => invoice.kind === 'tuition');
    assert.equal(tuitionInvoices.length, 2);
    assert.equal(new Set(tuitionInvoices.map((i) => i.lines[0].periodKey)).size, 2);
    assert.equal(qb.counters.created, 3, 'one fee invoice + two tuition invoices in QuickBooks');
  });

  test('a dry run produces exactly the lines a real run records, and has no side effects', async () => {
    const { store, qb, engine } = await setup();
    const cls = await store.createClass({ value: makeClassValue(), actor: 'owner:test' });
    const familyEmail = `${uid('fam')}@example.com`;
    await settleFee({ store, engine, qb, classId: cls.id, studentId: uid('stu'), familyEmail });
    const qbBefore = qb.counters.created;
    const invoicesBefore = (await invoicesFor(familyEmail)).length;

    const dry = await engine.runBilling({ dryRun: true });
    assert.equal(dry.dryRun, true);
    assert.equal(dry.invoices.length, 1);
    assert.equal(dry.invoices[0].requestId, 'NEW-0');
    assert.equal(dry.invoices[0].payload.CustomerRef.value, 'CUSTOMER');
    assert.equal((await invoicesFor(familyEmail)).length, invoicesBefore);
    assert.equal(qb.counters.created, qbBefore);

    const real = await engine.runBilling();
    assert.deepEqual(real.invoices[0].lines, dry.invoices[0].lines);
    assert.equal(real.invoices[0].totalCents, dry.invoices[0].totalCents);
  });

  test('a transient QuickBooks failure leaves the invoice pending and the retry creates exactly one', async () => {
    const { store, qb, engine } = await setup();
    const created = await store.createRegistrationFeeInvoice({
      studentId: uid('stu'), studentName: 'Ava', familyEmail: 'a@example.com',
      schoolYear: '2026-27', tierId: 'standard', amountCents: 7500, actor: 'job:test'
    });
    qb.failNext('createInvoice', transient('QuickBooks is busy'));

    const first = await engine.syncInvoice(created.invoice.id);
    assert.equal(first.failed, true);
    assert.equal(first.invoice.status, 'pending');
    assert.match(first.invoice.lastError, /busy/);
    assert.equal(qb.counters.created, 0);

    const second = await engine.syncInvoice(created.invoice.id);
    assert.equal(second.invoice.status, 'sent');
    assert.equal(qb.counters.created, 1);
  });

  test('a validation failure parks the invoice as failed; staff retry makes a fresh generation', async () => {
    const { store, qb, engine } = await setup();
    const created = await store.createRegistrationFeeInvoice({
      studentId: uid('stu'), studentName: 'Ava', familyEmail: 'a@example.com',
      schoolYear: '2026-27', tierId: 'standard', amountCents: 7500, actor: 'job:test'
    });
    qb.failNext('createInvoice', validation('Tax code required'));
    const failed = await engine.syncInvoice(created.invoice.id);
    assert.equal(failed.invoice.status, 'failed');
    assert.match(failed.invoice.lastError, /Tax code/);

    // The queue does not touch failed invoices.
    await engine.processQueue();
    assert.equal(qb.counters.created, 0);

    const retried = await engine.retryInvoice(created.invoice.id, { actor: 'owner:test' });
    assert.equal(retried.invoice.status, 'sent');
    assert.equal(retried.invoice.syncGeneration, 1);
  });

  test('a send failure keeps the invoice created, and the queue re-sends it without duplicating', async () => {
    const { store, qb, engine, clockHelper } = await setup();
    const created = await store.createRegistrationFeeInvoice({
      studentId: uid('stu'), studentName: 'Ava', familyEmail: 'a@example.com',
      schoolYear: '2026-27', tierId: 'standard', amountCents: 7500, actor: 'job:test'
    });
    qb.failNext('sendInvoice', transient('mail down'));
    const result = await engine.syncInvoice(created.invoice.id);
    assert.equal(result.invoice.status, 'created');
    assert.equal(result.invoice.sendAttempts, 1);
    assert.equal(qb.counters.created, 1);

    // Too soon: the queue leaves it alone.
    await engine.processQueue();
    assert.equal((await store.getInvoice(created.invoice.id)).status, 'created');

    clockHelper.advanceMinutes(20);
    const queue = await engine.processQueue();
    assert.equal(queue.resent, 1);
    assert.equal((await store.getInvoice(created.invoice.id)).status, 'sent');
    assert.equal(qb.counters.created, 1);
    assert.equal(qb.counters.sent, 1);
  });

  test('five failed sends in a row mark the invoice failed', async () => {
    const { store, qb, engine } = await setup();
    const created = await store.createRegistrationFeeInvoice({
      studentId: uid('stu'), studentName: 'Ava', familyEmail: 'a@example.com',
      schoolYear: '2026-27', tierId: 'standard', amountCents: 7500, actor: 'job:test'
    });
    for (let i = 0; i < 5; i += 1) qb.failNext('sendInvoice', transient('mail down'));
    const first = await engine.syncInvoice(created.invoice.id);
    assert.equal(first.invoice.status, 'created');
    for (let i = 0; i < 4; i += 1) {
      await engine.resendInvoice(created.invoice.id, { actor: 'owner:test' });
    }
    const final = await store.getInvoice(created.invoice.id);
    assert.equal(final.status, 'failed');
    assert.equal(final.sendAttempts, 5);
    assert.equal(qb.counters.created, 1);
  });

  test('a crash after QuickBooks created the invoice does not duplicate it on the next run', async () => {
    const { store, qb, engine } = await setup();
    const created = await store.createRegistrationFeeInvoice({
      studentId: uid('stu'), studentName: 'Ava', familyEmail: 'a@example.com',
      schoolYear: '2026-27', tierId: 'standard', amountCents: 7500, actor: 'job:test'
    });
    // Simulate: QuickBooks already created it under the request id, but our
    // write never landed.
    await qb.createInvoice({
      body: { Line: [{ Amount: 75 }] }, requestId: `${created.invoice.id}-0`
    });
    assert.equal(qb.counters.created, 1);

    const result = await engine.syncInvoice(created.invoice.id);
    assert.equal(result.invoice.status, 'sent');
    assert.equal(qb.counters.created, 1, 'the request id made QuickBooks return the existing invoice');
  });

  test('invoices deleted or voided in QuickBooks become void; a paid one pays the fee', async () => {
    const { store, qb, engine } = await setup();
    const cls = await store.createClass({ value: makeClassValue(), actor: 'owner:test' });

    const makeSent = async () => {
      const studentId = uid('stu');
      const enrolled = await enroll(store, cls.id, studentId);
      await engine.reconcileEnrollmentBilling(enrolled.enrollment.id);
      const fee = await store.getFee(`${studentId}__2026-27`);
      await engine.syncInvoice(fee.invoiceId);
      return { studentId, enrollmentId: enrolled.enrollment.id, invoice: await store.getInvoice(fee.invoiceId) };
    };

    const deleted = await makeSent();
    qb.remove(deleted.invoice.quickbooksInvoiceId);
    const voided = await makeSent();
    qb.voidInvoice(voided.invoice.quickbooksInvoiceId);

    const summary = await engine.syncPayments();
    assert.equal(summary.voided, 2);
    for (const item of [deleted, voided]) {
      assert.equal((await store.getInvoice(item.invoice.id)).status, 'void');
      assert.equal((await store.getFee(`${item.studentId}__2026-27`)).status, 'void');
      // Staff decide; the enrollment is not silently activated or dropped.
      assert.equal((await store.getEnrollment(item.enrollmentId)).status, 'pending_payment');
    }
    // A voided fee is not re-invoiced automatically.
    const queue = await engine.processQueue();
    assert.equal(queue.reconciled, 0);
  });

  test('a QuickBooks total that differs from our lines is flagged once', async () => {
    const { store, qb, engine } = await setup();
    const created = await store.createRegistrationFeeInvoice({
      studentId: uid('stu'), studentName: 'Ava', familyEmail: 'a@example.com',
      schoolYear: '2026-27', tierId: 'standard', amountCents: 7500, actor: 'job:test'
    });
    const synced = await engine.syncInvoice(created.invoice.id);
    qb.tamperTotal(synced.invoice.quickbooksInvoiceId, 9000);

    const first = await engine.syncPayments();
    const second = await engine.syncPayments();
    assert.equal(first.mismatched, 1);
    assert.equal(second.mismatched, 0);
    const events = await store.listAuditEvents({ invoiceId: created.invoice.id });
    assert.equal(events.filter((e) => e.type === 'amount_mismatch').length, 1);
    assert.equal((await store.getInvoice(created.invoice.id)).amountMismatch, true);
  });

  test('billing off or QuickBooks disconnected: nothing runs and nothing is created', async () => {
    const off = await setup({ settings: { classBillingEnabled: false } });
    const cls = await off.store.createClass({ value: makeClassValue(), actor: 'owner:test' });
    const enrolled = await enroll(off.store, cls.id, uid('stu'));
    assert.equal((await off.engine.runBilling()).skipped, 'billing_disabled');
    assert.equal((await off.engine.processQueue()).skipped, 'billing_disabled');
    assert.equal((await off.engine.reconcileEnrollmentBilling(enrolled.enrollment.id)).reason, 'billing_disabled');

    const down = await setup({ connected: false });
    const cls2 = await down.store.createClass({ value: makeClassValue(), actor: 'owner:test' });
    const enrolled2 = await enroll(down.store, cls2.id, uid('stu'));
    assert.equal((await down.engine.runBilling()).skipped, 'quickbooks_disconnected');
    assert.equal((await down.engine.processQueue()).skipped, 'quickbooks_disconnected');
    assert.equal((await down.engine.reconcileEnrollmentBilling(enrolled2.enrollment.id)).reason, 'quickbooks_disconnected');
    assert.equal(down.qb.counters.created, 0);
  });

  test('a missing fee tier is reported, not silently priced at zero', async () => {
    const { store, qb, engine } = await setup();
    const cls = await store.createClass({
      value: makeClassValue({ registrationFeeTier: 'gone' }), actor: 'owner:test'
    });
    const enrolled = await enroll(store, cls.id, uid('stu'));
    const outcome = await engine.reconcileEnrollmentBilling(enrolled.enrollment.id);
    assert.equal(outcome.reason, 'fee_tier_missing');
    assert.equal(qb.counters.created, 0);
    const events = await store.listAuditEvents({ classId: cls.id });
    assert.ok(events.some((e) => e.type === 'fee_tier_missing'));
  });

  test('a dropped student is billed for sessions up to the drop date, then settled', async () => {
    const { store, qb, engine, state } = await setup();
    const cls = await store.createClass({
      value: makeClassValue({
        pricing: { model: 'monthly', amountCents: 15000 },
        billing: { frequency: 'monthly', timing: 'arrears' }
      }),
      actor: 'owner:test'
    });
    const studentId = uid('stu');
    const familyEmail = `${uid('fam')}@example.com`;
    const enrollmentId = await settleFee({ store, engine, qb, classId: cls.id, studentId, familyEmail });

    await store.applyEnrollmentEvent({ enrollmentId, event: E.DROP, actor: 'owner:test', todayStr: '2026-10-20' });

    state.today = '2026-11-01';
    const run = await engine.runBilling();
    assert.equal(run.created, 1);
    assert.equal(run.invoices[0].totalCents, 7500, 'Oct 13, 15, 20 = 3 of 6 sessions');

    // Nothing left: the next run settles the enrollment and bills nothing.
    const again = await engine.runBilling();
    assert.equal(again.created, 0);
    assert.notEqual((await store.getEnrollment(enrollmentId)).billingSettledAt, null);
  });

  test('a free class still charges the registration fee but produces no tuition invoices', async () => {
    const { store, qb, engine } = await setup();
    const cls = await store.createClass({
      value: makeClassValue({ pricing: { model: 'per_session', amountCents: 0 } }), actor: 'owner:test'
    });
    const familyEmail = `${uid('fam')}@example.com`;
    await settleFee({ store, engine, qb, classId: cls.id, studentId: uid('stu'), familyEmail });
    const run = await engine.runBilling();
    assert.equal(run.created, 0);
    const invoices = await invoicesFor(familyEmail);
    assert.deepEqual(invoices.map((invoice) => invoice.kind), ['registration']);
  });

  test('waiving the fee through the store lets the engine bill tuition', async () => {
    const { store, engine } = await setup();
    const cls = await store.createClass({ value: makeClassValue(), actor: 'owner:test' });
    const studentId = uid('stu');
    const familyEmail = `${uid('fam')}@example.com`;
    const enrolled = await enroll(store, cls.id, studentId, { familyEmail });
    await store.waiveRegistrationFee({
      studentId, familyEmail, schoolYear: '2026-27', reason: 'Staff child', actor: 'owner:test'
    });
    assert.equal((await store.getEnrollment(enrolled.enrollment.id)).status, 'active');
    const run = await engine.runBilling();
    assert.equal(run.created, 1);
    const invoices = await invoicesFor(familyEmail);
    assert.deepEqual(invoices.map((invoice) => invoice.kind), ['tuition']);
  });
}
