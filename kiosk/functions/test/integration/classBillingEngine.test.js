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
      connected,
      itemIds: { tuition: '11', registration: '12' },
      invalidated: 0
    };
    const engine = createBillingEngine({
      store,
      quickbooks: qb,
      getSettings: async () => state.settings,
      isQuickbooksConnected: async () => state.connected,
      ensureCustomer: async () => '58',
      getItemIds: async () => state.itemIds,
      invalidateItemIds: async () => { state.invalidated += 1; state.itemIds = { tuition: '21', registration: '22' }; },
      invalidateCustomer: async () => { state.customerResets = (state.customerResets || 0) + 1; },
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
    assert.equal(result.invoice.sendAttempts || 0, 0, 'an outage does not use up send attempts');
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
    for (let i = 0; i < 5; i += 1) qb.failNext('sendInvoice', validation('mail rejected'));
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
    // (The id binds the references and the lines, exactly as the engine does.)
    const doc = await store.getInvoice(created.invoice.id);
    const digest = require('node:crypto').createHash('sha1').update(JSON.stringify([
      '58', '11', '12', doc.familyEmail,
      doc.lines.map((line) => [line.lineId, line.description, line.qty, line.unitCents, line.amountCents])
    ])).digest('hex').slice(0, 8);
    await qb.createInvoice({
      body: { Line: [{ Amount: 75 }] }, requestId: `${created.invoice.id}-0h${digest}`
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
    assert.equal(run.invoices[0].totalCents, 5000, 'Oct 13, 15, 20 = 3 of the 9 sessions in a whole October');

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

  test('a free fee level needs no invoice: the student is activated and tuition can bill', async () => {
    const { store, qb, engine } = await setup();
    const cls = await store.createClass({
      value: makeClassValue({ registrationFeeTier: 'free' }), actor: 'owner:test'
    });
    const enrolled = await enroll(store, cls.id, uid('stu'));
    const outcome = await engine.reconcileEnrollmentBilling(enrolled.enrollment.id);
    assert.equal(outcome.action, 'fee_not_required');
    assert.equal((await store.getEnrollment(enrolled.enrollment.id)).status, 'active');
    assert.equal(qb.counters.created, 0);
    const run = await engine.runBilling();
    assert.equal(run.created, 1);
  });

  test('enrolling later in a higher-level class raises a fee that has not been sent yet', async () => {
    const { store, qb, engine } = await setup();
    const standard = await store.createClass({ value: makeClassValue({ name: 'Standard class' }), actor: 'owner:test' });
    const extended = await store.createClass({
      value: makeClassValue({ name: 'Extended class', registrationFeeTier: 'extended' }), actor: 'owner:test'
    });
    const studentId = uid('stu');
    const familyEmail = `${uid('fam')}@example.com`;
    const first = await enroll(store, standard.id, studentId, { familyEmail });
    await engine.reconcileEnrollmentBilling(first.enrollment.id);
    const second = await enroll(store, extended.id, studentId, { familyEmail });
    const outcome = await engine.reconcileEnrollmentBilling(second.enrollment.id);
    assert.equal(outcome.reason, 'fee_raised');
    const fee = await store.getFee(`${studentId}__2026-27`);
    assert.equal((await store.getInvoice(fee.invoiceId)).lines[0].amountCents, 15000);
    assert.equal(fee.tierId, 'extended');
    assert.equal(qb.counters.created, 0);
  });

  test('a free first class does not waive the fee for a later paid class', async () => {
    const { store, engine } = await setup();
    const free = await store.createClass({ value: makeClassValue({ name: 'Free', registrationFeeTier: 'free' }), actor: 'owner:test' });
    const paid = await store.createClass({ value: makeClassValue({ name: 'Paid' }), actor: 'owner:test' });
    const studentId = uid('stu');
    const familyEmail = `${uid('fam')}@example.com`;
    const a = await enroll(store, free.id, studentId, { familyEmail });
    await engine.reconcileEnrollmentBilling(a.enrollment.id);
    const b = await enroll(store, paid.id, studentId, { familyEmail });
    assert.equal(b.enrollment.status, 'pending_payment');
    const outcome = await engine.reconcileEnrollmentBilling(b.enrollment.id);
    assert.equal(outcome.action, 'fee_invoiced');
    const fee = await store.getFee(`${studentId}__2026-27`);
    assert.equal(fee.status, 'invoiced');
    assert.equal((await store.getInvoice(fee.invoiceId)).lines[0].amountCents, 7500);
  });

  test('promoting a waitlisted student after a free class waived the fee still invoices the fee', async () => {
    const { store, engine } = await setup();
    const free = await store.createClass({ value: makeClassValue({ name: 'Free', registrationFeeTier: 'free' }), actor: 'owner:test' });
    const full = await store.createClass({ value: makeClassValue({ name: 'Paid', capacity: 1 }), actor: 'owner:test' });
    const studentId = uid('stu');
    const familyEmail = `${uid('fam')}@example.com`;
    const a = await enroll(store, free.id, studentId, { familyEmail });
    await engine.reconcileEnrollmentBilling(a.enrollment.id);
    await enroll(store, full.id, uid('other'));
    const waitlisted = await enroll(store, full.id, studentId, { familyEmail });
    assert.equal(waitlisted.enrollment.status, 'waitlisted');
    const other = (await store.listEnrollmentsForClass(full.id)).find((e) => e.status === 'active' || e.status === 'pending_payment');
    await store.applyEnrollmentEvent({ enrollmentId: other.id, event: E.DROP, actor: 'o', todayStr: '2026-10-13' });
    const promoted = await store.applyEnrollmentEvent({
      enrollmentId: waitlisted.enrollment.id, event: E.PROMOTE, actor: 'o', todayStr: '2026-10-13'
    });
    assert.equal(promoted.status, 'pending_payment');
    const outcome = await engine.reconcileEnrollmentBilling(waitlisted.enrollment.id);
    assert.equal(outcome.action, 'fee_invoiced');
  });

  test('the fee level does not depend on which class reconciles first', async () => {
    for (const order of [['a', 'b'], ['b', 'a']]) {
      const { store, qb, engine } = await setup();
      const standard = await store.createClass({ value: makeClassValue({ name: 'Standard class' }), actor: 'owner:test' });
      const extended = await store.createClass({
        value: makeClassValue({ name: 'Extended class', registrationFeeTier: 'extended' }), actor: 'owner:test'
      });
      const studentId = uid('stu');
      const familyEmail = `${uid('fam')}@example.com`;
      const first = await enroll(store, standard.id, studentId, { familyEmail });
      const second = await enroll(store, extended.id, studentId, { familyEmail });
      const byKey = { a: first.enrollment.id, b: second.enrollment.id };
      for (const key of order) await engine.reconcileEnrollmentBilling(byKey[key]);

      const fee = await store.getFee(`${studentId}__2026-27`);
      const invoice = await store.getInvoice(fee.invoiceId);
      assert.equal(invoice.lines[0].amountCents, 15000, `order ${order.join(',')}`);
      assert.equal(fee.tierId, 'extended');
      assert.equal(qb.counters.created, 0);
    }
  });

  test('fees are never invoiced from suggested defaults the owner has not saved', async () => {
    const { store, qb, engine } = await setup({ settings: { registrationFeeTiers: undefined } });
    const cls = await store.createClass({ value: makeClassValue(), actor: 'owner:test' });
    const enrolled = await enroll(store, cls.id, uid('stu'));
    const outcome = await engine.reconcileEnrollmentBilling(enrolled.enrollment.id);
    assert.equal(outcome.reason, 'fee_levels_not_configured');
    assert.equal(qb.counters.created, 0);
  });

  test('one broken invoice in QuickBooks does not stop the payments behind it', async () => {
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

    const broken = await makeSent();
    const healthy = await makeSent();
    qb.remove(broken.invoice.quickbooksInvoiceId);
    qb.breakStatusFor(broken.invoice.quickbooksInvoiceId);
    qb.pay(healthy.invoice.quickbooksInvoiceId);

    const summary = await engine.syncPayments();
    assert.equal(summary.failed, 1);
    assert.equal(summary.paid, 1);
    assert.equal((await store.getEnrollment(healthy.enrollmentId)).status, 'active');

    // The queue survives it too.
    const queue = await engine.processQueue();
    assert.equal(queue.payments.failed, 1);
  });

  test('a staff retry after the attempt budget was spent still gets a real attempt', async () => {
    const { store, qb, engine } = await setup();
    const created = await store.createRegistrationFeeInvoice({
      studentId: uid('stu'), studentName: 'Ava', familyEmail: 'a@example.com',
      schoolYear: '2026-27', tierId: 'standard', amountCents: 7500, actor: 'job:test'
    });
    await db.collection('invoices').doc(created.invoice.id).update({ status: 'failed', attempts: 9, lastError: 'old' });
    qb.failNext('createInvoice', transient('blip'));
    const first = await engine.retryInvoice(created.invoice.id, { actor: 'owner:test' });
    assert.equal(first.invoice.status, 'pending', 'one transient failure is not terminal after a retry');
    const second = await engine.syncInvoice(created.invoice.id);
    assert.equal(second.invoice.status, 'sent');
  });

  test('retrying an invoice that already exists in QuickBooks re-sends it instead of creating another', async () => {
    const { store, qb, engine } = await setup();
    const created = await store.createRegistrationFeeInvoice({
      studentId: uid('stu'), studentName: 'Ava', familyEmail: 'a@example.com',
      schoolYear: '2026-27', tierId: 'standard', amountCents: 7500, actor: 'job:test'
    });
    for (let i = 0; i < 5; i += 1) qb.failNext('sendInvoice', validation('mail rejected'));
    await engine.syncInvoice(created.invoice.id);
    for (let i = 0; i < 4; i += 1) await engine.resendInvoice(created.invoice.id, { actor: 'owner:test' });
    assert.equal((await store.getInvoice(created.invoice.id)).status, 'failed');

    const retried = await engine.retryInvoice(created.invoice.id, { actor: 'owner:test' });
    assert.equal(retried.invoice.status, 'sent');
    assert.equal(qb.counters.created, 1);
  });

  test('stale cached QuickBooks item ids are dropped and re-resolved once', async () => {
    const { store, qb, engine, state } = await setup();
    const created = await store.createRegistrationFeeInvoice({
      studentId: uid('stu'), studentName: 'Ava', familyEmail: 'a@example.com',
      schoolYear: '2026-27', tierId: 'standard', amountCents: 7500, actor: 'job:test'
    });
    qb.failNext('createInvoice', new (require('../../quickbooksClient').QuickbooksError)(
      'validation', 'Invalid Reference Id', { code: '2500' }
    ));
    const result = await engine.syncInvoice(created.invoice.id);
    assert.equal(result.invoice.status, 'sent');
    assert.equal(state.invalidated, 1);
    assert.equal(qb.counters.created, 1);
    const sentBody = qb.invoices.get(result.invoice.quickbooksInvoiceId).body;
    assert.equal(sentBody.Line[0].SalesItemLineDetail.ItemRef.value, '22', 'uses the re-resolved item id');
  });

  test('an invoice QuickBooks totals differently is held, never auto-emailed, until staff resend it', async () => {
    const { store, qb, engine, clockHelper } = await setup();
    const created = await store.createRegistrationFeeInvoice({
      studentId: uid('stu'), studentName: 'Ava', familyEmail: 'a@example.com',
      schoolYear: '2026-27', tierId: 'standard', amountCents: 7500, actor: 'job:test'
    });
    qb.skewNextTotal(500);
    const result = await engine.syncInvoice(created.invoice.id);
    assert.equal(result.invoice.status, 'created');
    assert.equal(qb.counters.sent, 0);
    assert.equal(result.invoice.amountMismatch, true);
    assert.match(result.invoice.lastError, /differs from ours/);

    clockHelper.advanceMinutes(30);
    await engine.processQueue();
    assert.equal(qb.counters.sent, 0, 'the queue must not email a mismatched invoice');

    const resent = await engine.resendInvoice(created.invoice.id, { actor: 'owner:test' });
    assert.equal(resent.invoice.status, 'sent');
    assert.equal(qb.counters.sent, 1);
  });

  test('a dry run still works while invoicing is off, and says so', async () => {
    const { store, engine } = await setup({ settings: { classBillingEnabled: false } });
    const cls = await store.createClass({ value: makeClassValue(), actor: 'owner:test' });
    await enroll(store, cls.id, uid('stu'), { billingEnabled: false });

    const dry = await engine.runBilling({ dryRun: true });
    assert.deepEqual(dry.notices, ['billing_disabled']);
    assert.equal(dry.skipped, null);
    assert.equal(dry.invoices.length, 0);
    assert.equal(dry.billingOffEnrollments, 1);

    const real = await engine.runBilling();
    assert.equal(real.skipped, 'billing_disabled');
  });

  test('dropping a student who owes the fee withdraws that invoice and bills nothing', async () => {
    const { store, qb, engine } = await setup();
    const cls = await store.createClass({ value: makeClassValue(), actor: 'owner:test' });
    const enrolled = await enroll(store, cls.id, uid('stu'));
    await engine.reconcileEnrollmentBilling(enrolled.enrollment.id);
    const feeKey = enrolled.enrollment.registrationFeeKey;
    const queued = await store.getFee(feeKey);
    await store.applyEnrollmentEvent({
      enrollmentId: enrolled.enrollment.id, event: E.DROP, actor: 'owner:test', todayStr: '2026-10-14'
    });
    assert.notEqual((await store.getInvoice(queued.invoiceId)).status, 'pending', 'the queued fee invoice is withdrawn');
    const run = await engine.runBilling();
    assert.equal(run.created, 0);
    assert.equal(run.blocked.length, 0, 'a dropped student is not an action item');
    assert.equal((await store.getEnrollment(enrolled.enrollment.id)).billingSettledAt, null);
    await engine.processQueue();
    assert.equal(qb.counters.created, 0, 'nothing reached QuickBooks');
  });

  test('student ids containing "__" still resolve their registration fee year', async () => {
    const { store, qb, engine } = await setup();
    const cls = await store.createClass({ value: makeClassValue(), actor: 'owner:test' });
    const studentId = 'ava__lee';
    const enrolled = await enroll(store, cls.id, studentId);
    await engine.reconcileEnrollmentBilling(enrolled.enrollment.id);
    const fee = await store.getFee('ava__lee__2026-27');
    assert.equal(fee.schoolYear, '2026-27');
    assert.equal(fee.studentId, 'ava__lee');
    await engine.syncInvoice(fee.invoiceId);
    qb.pay((await store.getInvoice(fee.invoiceId)).quickbooksInvoiceId);
    const payments = await engine.syncPayments();
    assert.equal(payments.activated, 1);
    assert.equal((await store.getEnrollment(enrolled.enrollment.id)).status, 'active');
  });

  test('one malformed class does not stop everyone else being billed', async () => {
    const { store, engine } = await setup();
    const good = await store.createClass({ value: makeClassValue(), actor: 'owner:test' });
    const bad = await store.createClass({ value: makeClassValue({ name: 'Broken' }), actor: 'owner:test' });
    await db.collection('classes').doc(bad.id).update({ pricing: null });
    for (const cls of [good, bad]) {
      const studentId = uid('stu');
      await store.waiveRegistrationFee({
        studentId, familyEmail: `${studentId}@example.com`, schoolYear: '2026-27', reason: 't', actor: 'owner:test'
      });
      await enroll(store, cls.id, studentId, { familyEmail: `${studentId}@example.com` });
    }
    const run = await engine.runBilling();
    assert.equal(run.created, 1);
    assert.ok(run.blocked.some((item) => item.code === 'plan_failed'));
  });

  test('an outage never spends the attempt budget, and a long pending invoice is finally surfaced', async () => {
    const { store, qb, engine, clockHelper } = await setup();
    const created = await store.createRegistrationFeeInvoice({
      studentId: uid('stu'), studentName: 'Ava', familyEmail: 'a@example.com',
      schoolYear: '2026-27', tierId: 'standard', amountCents: 7500, actor: 'job:test'
    });
    for (let i = 0; i < 12; i += 1) {
      qb.failNext('createInvoice', transient('QuickBooks is down'));
      const result = await engine.syncInvoice(created.invoice.id);
      assert.equal(result.invoice.status, 'pending', `run ${i + 1} must stay pending`);
    }
    assert.ok((await store.getInvoice(created.invoice.id)).attempts <= 1);

    // Once QuickBooks is back it simply goes through.
    const ok = await engine.syncInvoice(created.invoice.id);
    assert.equal(ok.invoice.status, 'sent');

    // But an invoice stuck for over a week is surfaced as failed.
    const stuck = await store.createRegistrationFeeInvoice({
      studentId: uid('stu'), studentName: 'Ben', familyEmail: 'b@example.com',
      schoolYear: '2026-27', tierId: 'standard', amountCents: 7500, actor: 'job:test'
    });
    clockHelper.advanceMinutes(60 * 24 * 8);
    qb.failNext('createInvoice', transient('still down'));
    const failed = await engine.syncInvoice(stuck.invoice.id);
    assert.equal(failed.invoice.status, 'failed');
  });

  test('missing item ids are our data problem: failed at once, never retried', async () => {
    const { store, engine, state } = await setup();
    state.itemIds = { tuition: null, registration: null };
    const created = await store.createRegistrationFeeInvoice({
      studentId: uid('stu'), studentName: 'Ava', familyEmail: 'a@example.com',
      schoolYear: '2026-27', tierId: 'standard', amountCents: 7500, actor: 'job:test'
    });
    const result = await engine.syncInvoice(created.invoice.id);
    assert.equal(result.invoice.status, 'failed');
    assert.match(result.invoice.lastError, /not configured/);
  });

  test('a stale QuickBooks customer id is forgotten and re-resolved once', async () => {
    const { store, qb, engine, state } = await setup();
    state.customerResets = 0;
    const created = await store.createRegistrationFeeInvoice({
      studentId: uid('stu'), studentName: 'Ava', familyEmail: 'a@example.com',
      schoolYear: '2026-27', tierId: 'standard', amountCents: 7500, actor: 'job:test'
    });
    qb.failNext('createInvoice', new (require('../../quickbooksClient').QuickbooksError)(
      'validation', 'Invalid Reference Id: Customer 58 is not valid', { code: '2500' }
    ));
    const result = await engine.syncInvoice(created.invoice.id);
    assert.equal(result.invoice.status, 'sent');
    assert.equal(state.customerResets, 1);
    assert.equal(state.invalidated, 0, 'the item cache is left alone for a customer problem');
  });

  test('a voided or paid invoice that was never emailed is not emailed by the queue', async () => {
    const { store, qb, engine, clockHelper } = await setup();
    const created = await store.createRegistrationFeeInvoice({
      studentId: uid('stu'), studentName: 'Ava', familyEmail: 'a@example.com',
      schoolYear: '2026-27', tierId: 'standard', amountCents: 7500, actor: 'job:test'
    });
    qb.failNext('sendInvoice', transient('mail down'));
    const first = await engine.syncInvoice(created.invoice.id);
    assert.equal(first.invoice.status, 'created');

    qb.voidInvoice(first.invoice.quickbooksInvoiceId);
    clockHelper.advanceMinutes(30);
    await engine.processQueue();
    assert.equal(qb.counters.sent, 0, 'a void invoice must never be emailed');
    assert.equal((await store.getInvoice(created.invoice.id)).status, 'void');
  });

  test('a fee waived while its invoice was only queued is never created or emailed', async () => {
    const { store, qb, engine } = await setup();
    const cls = await store.createClass({ value: makeClassValue(), actor: 'owner:test' });
    const studentId = uid('stu');
    const enrolled = await enroll(store, cls.id, studentId);
    await engine.reconcileEnrollmentBilling(enrolled.enrollment.id);
    qb.failNext('createInvoice', transient('blip'));
    const fee = await store.getFee(`${studentId}__2026-27`);
    await engine.syncInvoice(fee.invoiceId);

    await store.waiveRegistrationFee({
      studentId, familyEmail: enrolled.enrollment.familyEmail, schoolYear: '2026-27', reason: 'Scholarship', actor: 'owner:test'
    });
    await engine.processQueue();
    assert.equal(qb.counters.created, 0);
    assert.equal((await store.getInvoice(fee.invoiceId)).status, 'void');
  });

  test('a voided registration fee can be re-issued and is then invoiced again', async () => {
    const { store, qb, engine } = await setup();
    const cls = await store.createClass({ value: makeClassValue(), actor: 'owner:test' });
    const studentId = uid('stu');
    const enrolled = await enroll(store, cls.id, studentId);
    await engine.reconcileEnrollmentBilling(enrolled.enrollment.id);
    const fee = await store.getFee(`${studentId}__2026-27`);
    await engine.syncInvoice(fee.invoiceId);
    qb.voidInvoice((await store.getInvoice(fee.invoiceId)).quickbooksInvoiceId);
    await engine.syncPayments();
    assert.equal((await store.getFee(`${studentId}__2026-27`)).status, 'void');

    await store.releaseVoidedFee({ feeKey: `${studentId}__2026-27`, actor: 'owner:test' });
    const again = await engine.reconcileEnrollmentBilling(enrolled.enrollment.id);
    assert.equal(again.action, 'fee_invoiced');
    assert.notEqual(again.invoiceId, fee.invoiceId);
  });

  test('plain-English reasons are stored, not internal codes', async () => {
    const { store, qb, engine } = await setup();
    const created = await store.createRegistrationFeeInvoice({
      studentId: uid('stu'), studentName: 'Ava', familyEmail: 'a@example.com',
      schoolYear: '2026-27', tierId: 'standard', amountCents: 7500, actor: 'job:test'
    });
    const sent = await engine.syncInvoice(created.invoice.id);
    qb.remove(sent.invoice.quickbooksInvoiceId);
    await engine.syncPayments();
    assert.equal((await store.getInvoice(created.invoice.id)).lastError, 'No longer found in QuickBooks.');
  });

  // --- A family's whole month, every figure worked out by hand ---------------
  // November 2026. Mondays: 2, 9, 16, 23, 30. Wednesdays: 4, 11, 18, 25.
  // Thursdays: 5, 12, 19, 26.
  //   Ava, Math: $180.00 a month, Mon and Wed (9 classes). Joins Wed Nov 11,
  //     so 6 classes are left: 11, 16, 18, 23, 25, 30. $180.00 x 6 / 9 = $120.00
  //   Max, Art: $32.50 a class, Thursdays, billed weekly in advance. Joins
  //     Thu Nov 12. By Mon Nov 16 two weeks are due: Nov 12 and Nov 19.
  //     2 x $32.50 = $65.00
  //   One invoice for the family: $120.00 + $65.00 = $185.00
  test('a two-child family: proration, per-class tuition, QuickBooks amounts and balance all match the hand-worked figures', async () => {
    const { store, engine, qb, state } = await setup();
    const familyEmail = `${uid('fam')}@example.com`;
    const math = await store.createClass({
      value: makeClassValue({
        name: 'Math', schedule: { weekdays: [1, 3], startTime: '15:30', endTime: '16:30' },
        startDate: '2026-11-02', endDate: '2027-01-29',
        pricing: { model: 'monthly', amountCents: 18000 }, billing: { frequency: 'monthly', timing: 'advance' }
      }),
      actor: 'owner:test'
    });
    const art = await store.createClass({
      value: makeClassValue({
        name: 'Art', schedule: { weekdays: [4], startTime: '15:30', endTime: '16:30' },
        startDate: '2026-11-05', endDate: '2027-01-28',
        pricing: { model: 'per_session', amountCents: 3250 }, billing: { frequency: 'weekly', timing: 'advance' }
      }),
      actor: 'owner:test'
    });
    const kids = [[math, uid('ava'), 'Ava Lee', '2026-11-11'], [art, uid('max'), 'Max Lee', '2026-11-12']];
    for (const [cls, studentId, studentName, startDate] of kids) {
      await enroll(store, cls.id, studentId, { studentName, familyEmail, startDate });
      await store.waiveRegistrationFee({
        studentId, familyEmail, schoolYear: '2026-27', reason: 'test', automatic: false, actor: 'owner:test'
      });
    }

    state.today = '2026-11-16';
    const run = await engine.runBilling();
    assert.equal(run.created, 1);
    assert.equal(run.invoices[0].totalCents, 18500);
    assert.deepEqual(
      run.invoices[0].lines.map((line) => [line.periodKey.split(':')[0], line.qty, line.unitCents, line.amountCents]).sort(),
      [['monthly', 1, 12000, 12000], ['weekly', 1, 3250, 3250], ['weekly', 1, 3250, 3250]]
    );

    const stored = await store.getInvoice(run.invoices[0].invoiceId);
    assert.equal(stored.status, 'sent');
    const inQuickbooks = await qb.getInvoiceStatus(stored.quickbooksInvoiceId);
    assert.equal(inQuickbooks.totalCents, 18500);
    assert.equal(inQuickbooks.balanceCents, 18500);

    // The same day again bills nothing more.
    assert.equal((await engine.runBilling()).created, 0);
  });

  test('payments: a part payment is recorded as the balance still owed, and paying the rest settles it', async () => {
    const { store, engine, qb } = await setup();
    const cls = await store.createClass({ value: makeClassValue(), actor: 'owner:test' });
    const enrolled = await enroll(store, cls.id, uid('ava'));
    await engine.reconcileEnrollmentBilling(enrolled.enrollment.id);
    const [{ id }] = await store.listInvoicesByStatus(['pending']);
    await engine.syncInvoice(id);
    const quickbooksId = (await store.getInvoice(id)).quickbooksInvoiceId;

    // $75.00 fee, $50.00 paid: $25.00 left. Still open, fee not settled.
    qb.invoices.get(quickbooksId).balanceCents = 2500;
    await engine.syncPayments();
    let invoice = await store.getInvoice(id);
    assert.equal(invoice.status, 'sent');
    assert.equal(invoice.quickbooksTotalCents, 7500);
    assert.equal(invoice.quickbooksBalanceCents, 2500);
    assert.equal((await store.getEnrollment(enrolled.enrollment.id)).status, 'pending_payment');

    // Nothing changed: nothing is written again.
    const before = (await db.doc(`invoices/${id}`).get()).updateTime;
    await engine.syncPayments();
    assert.ok((await db.doc(`invoices/${id}`).get()).updateTime.isEqual(before));

    qb.pay(quickbooksId);
    await engine.syncPayments();
    invoice = await store.getInvoice(id);
    assert.equal(invoice.status, 'paid');
    assert.equal(invoice.quickbooksBalanceCents, 0);
  });

}
