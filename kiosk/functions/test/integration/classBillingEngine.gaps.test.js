'use strict';

// Regression tests for behaviours of the billing engine that the mutation
// pass found untested: QuickBooks company (realm) checks, "never email a paid
// or already-emailed invoice", claim release, retry budgets and age limits,
// late fee waivers, run limits/ordering/deadlines and queue ordering/limits.

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  EMULATOR, db, clearDatabase, uid, makeClock, makeClassValue, makeFakeQuickbooks, transient, validation
} = require('./helpers');

if (!EMULATOR) {
  test('billing engine gap tests (skipped: Firestore emulator not running)', { skip: 'run via npm run test:integration' }, () => {});
} else {
  const { mock } = require('node:test');
  const { createClassStore } = require('../../classStore');
  const { createBillingEngine } = require('../../classBillingEngine');
  const { QuickbooksError } = require('../../quickbooksClient');
  const { ENROLLMENT_EVENTS: E } = require('../../classStates');

  const setup = async ({ settings = {}, connected = true, realm = null } = {}) => {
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
      realm,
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
      invalidateItemIds: async () => { state.invalidated += 1; },
      invalidateCustomer: async () => { state.invalidated += 1; },
      getRealmId: async () => state.realm,
      getToday: () => state.today,
      clock: clockHelper.clock,
      log: () => {}
    });
    return { store, qb, engine, state, clockHelper };
  };

  const newFeeInvoice = (store, overrides = {}) => store.createRegistrationFeeInvoice({
    studentId: uid('stu'), studentName: 'Ava Lee', familyEmail: `${uid('fam')}@example.com`,
    schoolYear: '2026-27', tierId: 'standard', amountCents: 7500, actor: 'job:test', ...overrides
  });

  // An invoice that exists in QuickBooks but whose email failed (status created).
  const makeCreated = async (ctx, overrides = {}) => {
    const created = await newFeeInvoice(ctx.store, overrides);
    ctx.qb.failNext('sendInvoice', transient());
    const result = await ctx.engine.syncInvoice(created.invoice.id);
    assert.equal(result.invoice.status, 'created');
    return created.invoice.id;
  };

  // An invoice that was created and emailed (status sent).
  const makeSent = async (ctx, overrides = {}) => {
    const created = await newFeeInvoice(ctx.store, overrides);
    const result = await ctx.engine.syncInvoice(created.invoice.id);
    assert.equal(result.invoice.status, 'sent');
    return created.invoice.id;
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

  const tuitionInvoicesFor = async (familyEmail) => {
    const snap = await db.collection('invoices').where('familyEmail', '==', familyEmail).get();
    return snap.docs.map((doc) => ({ id: doc.id, ...doc.data() })).filter((invoice) => invoice.kind === 'tuition');
  };

  const auditFor = async (store, invoiceId) => store.listAuditEvents({ invoiceId });

  const patchInvoice = (id, fields) => db.collection('invoices').doc(id).update(fields);

  // ------------------------------------------------------- send safety ---

  test('send: an invoice from another QuickBooks company is held, the claim is released, and the realm is recorded', async () => {
    const ctx = await setup({ realm: 'REALM-A' });
    const id = await makeCreated(ctx);
    assert.equal((await ctx.store.getInvoice(id)).quickbooksRealmId, 'REALM-A');

    ctx.state.realm = 'REALM-B';
    const held = await ctx.engine.resendInvoice(id, { actor: 'owner:test' });
    assert.equal(held.held, true);
    assert.equal(ctx.qb.counters.sent, 0, 'nothing is emailed from another company');
    const after = await ctx.store.getInvoice(id);
    assert.equal(after.status, 'created');
    assert.equal(after.sendClaimedAt, null, 'a held send releases its claim');

    // Back on the right company the very next attempt goes through (it would
    // be "busy" if the claim had been left behind).
    ctx.state.realm = 'REALM-A';
    const sent = await ctx.engine.resendInvoice(id, { actor: 'owner:test' });
    assert.equal(sent.invoice.status, 'sent');
    assert.equal(ctx.qb.counters.sent, 1);
  });

  test('send: an invoice that is already paid in QuickBooks is never emailed', async () => {
    const ctx = await setup();
    const id = await makeCreated(ctx);
    const { quickbooksInvoiceId } = await ctx.store.getInvoice(id);
    ctx.qb.pay(quickbooksInvoiceId);

    const result = await ctx.engine.resendInvoice(id, { actor: 'owner:test' });
    assert.equal(result.held, true);
    assert.equal(ctx.qb.counters.sent, 0);
    const after = await ctx.store.getInvoice(id);
    assert.equal(after.status, 'created');
    assert.equal(after.sendClaimedAt, null);
  });

  test('send: an invoice voided in QuickBooks is never emailed', async () => {
    const ctx = await setup();
    const id = await makeCreated(ctx);
    ctx.qb.voidInvoice((await ctx.store.getInvoice(id)).quickbooksInvoiceId);

    const result = await ctx.engine.resendInvoice(id, { actor: 'owner:test' });
    assert.equal(result.held, true);
    assert.equal(ctx.qb.counters.sent, 0);
  });

  test('send: an invoice QuickBooks already emailed is marked sent without emailing again', async () => {
    const ctx = await setup();
    const id = await makeCreated(ctx);
    const { quickbooksInvoiceId } = await ctx.store.getInvoice(id);
    ctx.qb.invoices.get(quickbooksInvoiceId).emailStatus = 'EmailSent';

    const result = await ctx.engine.resendInvoice(id, { actor: 'owner:test' });
    assert.equal(result.invoice.status, 'sent');
    assert.equal(ctx.qb.counters.sent, 0, 'no second email');
    const events = (await auditFor(ctx.store, id)).filter((event) => event.type === 'invoice_sent');
    assert.equal(events.length, 1);
    assert.equal(events[0].detail.event, 'EMAIL_ALREADY_SENT');
  });

  test('send: a lapsed QuickBooks connection defers the email without using up send attempts', async () => {
    const ctx = await setup();
    const id = await makeCreated(ctx);
    ctx.qb.failNext('sendInvoice', new QuickbooksError('auth', 'QuickBooks needs to be reconnected.'));

    const result = await ctx.engine.resendInvoice(id, { actor: 'owner:test' });
    assert.equal(result.invoice.status, 'created');
    const after = await ctx.store.getInvoice(id);
    assert.equal(after.sendAttempts || 0, 0);
    assert.match(after.lastError, /reconnected/);
  });

  test('send: a validation failure DOES use up a send attempt', async () => {
    const ctx = await setup();
    const id = await makeCreated(ctx);
    ctx.qb.failNext('sendInvoice', validation('mail rejected'));
    await ctx.engine.resendInvoice(id, { actor: 'owner:test' });
    assert.equal((await ctx.store.getInvoice(id)).sendAttempts, 1);
  });

  test('staff retry of a failed, held invoice forces the send through', async () => {
    const ctx = await setup();
    const created = await newFeeInvoice(ctx.store);
    ctx.qb.skewNextTotal(500);
    const synced = await ctx.engine.syncInvoice(created.invoice.id);
    assert.equal(synced.invoice.status, 'created');
    assert.equal((await ctx.store.getInvoice(created.invoice.id)).amountMismatch, true);
    assert.equal(ctx.qb.counters.sent, 0, 'held for the mismatch');

    for (let i = 0; i < 5; i += 1) ctx.qb.failNext('sendInvoice', validation('mail rejected'));
    for (let i = 0; i < 5; i += 1) {
      await ctx.engine.resendInvoice(created.invoice.id, { actor: 'owner:test' });
    }
    assert.equal((await ctx.store.getInvoice(created.invoice.id)).status, 'failed');

    const retried = await ctx.engine.retryInvoice(created.invoice.id, { actor: 'owner:test' });
    assert.equal(retried.invoice.status, 'sent');
    assert.equal(ctx.qb.counters.sent, 1);
    assert.equal(ctx.qb.counters.created, 1);
  });

  // ----------------------------------------------------------- resend ---

  test('resend: an invoice that is not in QuickBooks yet is skipped, not sent', async () => {
    const ctx = await setup();
    const created = await newFeeInvoice(ctx.store);
    const result = await ctx.engine.resendInvoice(created.invoice.id, { actor: 'owner:test' });
    assert.deepEqual(result, { skipped: true, reason: 'not_in_quickbooks' });
    assert.deepEqual(await ctx.engine.resendInvoice('does-not-exist', { actor: 'owner:test' }), { skipped: true, reason: 'not_in_quickbooks' });
    assert.equal(ctx.qb.counters.sent, 0);
  });

  test('resend: a sent invoice from another company, or one paid or removed since, is not re-emailed', async () => {
    const ctx = await setup({ realm: 'REALM-A' });
    const id = await makeSent(ctx);
    assert.equal(ctx.qb.counters.sent, 1);

    ctx.state.realm = 'REALM-B';
    assert.deepEqual(await ctx.engine.resendInvoice(id, { actor: 'owner:test' }), { skipped: true, reason: 'other_company' });
    assert.equal(ctx.qb.counters.sent, 1);

    ctx.state.realm = 'REALM-A';
    const again = await ctx.engine.resendInvoice(id, { actor: 'owner:test' });
    assert.equal(again.skipped, false);
    assert.equal(ctx.qb.counters.sent, 2);

    const { quickbooksInvoiceId } = await ctx.store.getInvoice(id);
    ctx.qb.pay(quickbooksInvoiceId);
    assert.deepEqual(await ctx.engine.resendInvoice(id, { actor: 'owner:test' }), { skipped: true, reason: 'not_payable' });
    ctx.qb.remove(quickbooksInvoiceId);
    assert.deepEqual(await ctx.engine.resendInvoice(id, { actor: 'owner:test' }), { skipped: true, reason: 'not_payable' });
    assert.equal(ctx.qb.counters.sent, 2);
  });

  // ------------------------------------------------------------- sync ---

  test('sync: an invoice nobody can claim (already sent, or missing) is skipped', async () => {
    const ctx = await setup();
    const id = await makeSent(ctx);
    assert.deepEqual(await ctx.engine.syncInvoice(id), { skipped: true });
    assert.deepEqual(await ctx.engine.syncInvoice('does-not-exist'), { skipped: true });
    assert.equal(ctx.qb.counters.created, 1);
  });

  test('sync: QuickBooks "not found" is permanent (fails the invoice); an outage or lapsed token is not', async () => {
    const ctx = await setup();
    const a = await newFeeInvoice(ctx.store);
    ctx.qb.failNext('createInvoice', new QuickbooksError('not_found', 'Object Not Found'));
    const failed = await ctx.engine.syncInvoice(a.invoice.id);
    assert.equal(failed.invoice.status, 'failed');

    const b = await newFeeInvoice(ctx.store);
    ctx.qb.failNext('createInvoice', new QuickbooksError('auth', 'token expired'));
    const waiting = await ctx.engine.syncInvoice(b.invoice.id);
    assert.equal(waiting.invoice.status, 'pending');
    assert.equal(waiting.invoice.attempts, 0, 'a lapsed token does not use the attempt budget');
  });

  test('sync: only a validation fault is treated as a stale reference to refresh', async () => {
    const ctx = await setup();
    const created = await newFeeInvoice(ctx.store);
    // Not a validation fault, even though the text mentions a reference.
    ctx.qb.failNext('createInvoice', new QuickbooksError('transient', 'ItemRef is invalid reference', { code: '2500' }));
    const result = await ctx.engine.syncInvoice(created.invoice.id);
    assert.equal(result.failed, true);
    assert.equal(result.invoice.status, 'pending');
    assert.equal(ctx.state.invalidated, 0, 'no reference cache was thrown away');
    assert.equal(ctx.qb.counters.created, 0);
  });

  test('sync: the attempt budget gives up at exactly 8 claims, not before or after', async () => {
    const ctx = await setup();
    const stuck = await newFeeInvoice(ctx.store);
    await patchInvoice(stuck.invoice.id, { attempts: 7 }); // the claim makes it 8
    ctx.qb.failNext('createInvoice', transient('busy'));
    const gaveUp = await ctx.engine.syncInvoice(stuck.invoice.id);
    assert.equal(gaveUp.invoice.status, 'failed');

    const fine = await newFeeInvoice(ctx.store);
    await patchInvoice(fine.invoice.id, { attempts: 6 }); // the claim makes it 7
    ctx.qb.failNext('createInvoice', transient('busy'));
    const retry = await ctx.engine.syncInvoice(fine.invoice.id);
    assert.equal(retry.invoice.status, 'pending');
  });

  test('sync: a pending invoice is given up on only after MORE than 7 days', async () => {
    const ctx = await setup();
    const ago = (ms) => new Date(Date.parse(ctx.clockHelper.clock()) - ms).toISOString();
    const day = 86400000;

    const twoDays = await newFeeInvoice(ctx.store);
    await patchInvoice(twoDays.invoice.id, { createdAt: ago(2 * day) });
    ctx.qb.failNext('createInvoice', transient('busy'));
    assert.equal((await ctx.engine.syncInvoice(twoDays.invoice.id)).invoice.status, 'pending');

    const exactly = await newFeeInvoice(ctx.store);
    await patchInvoice(exactly.invoice.id, { createdAt: ago(7 * day) });
    ctx.qb.failNext('createInvoice', transient('busy'));
    assert.equal((await ctx.engine.syncInvoice(exactly.invoice.id)).invoice.status, 'pending');

    const older = await newFeeInvoice(ctx.store);
    await patchInvoice(older.invoice.id, { createdAt: ago(7 * day + 60000) });
    ctx.qb.failNext('createInvoice', transient('busy'));
    assert.equal((await ctx.engine.syncInvoice(older.invoice.id)).invoice.status, 'failed');
  });

  test('sync: the connected company is stored on the invoice at creation', async () => {
    const ctx = await setup({ realm: 'REALM-A' });
    const id = await makeSent(ctx);
    assert.equal((await ctx.store.getInvoice(id)).quickbooksRealmId, 'REALM-A');
  });

  test('sync: a fee settled while QuickBooks was creating its invoice holds the invoice, a paid fee does not', async () => {
    const ctx = await setup();
    const hookFeeStatus = (feeKey, status) => {
      const original = ctx.qb.createInvoice;
      ctx.qb.createInvoice = async (args) => {
        const created = await original(args);
        ctx.qb.createInvoice = original;
        await db.collection('registrationFees').doc(feeKey).update({ status });
        return created;
      };
    };

    const waivedCase = await newFeeInvoice(ctx.store);
    hookFeeStatus(waivedCase.feeKey, 'waived');
    const held = await ctx.engine.syncInvoice(waivedCase.invoice.id);
    assert.equal(held.invoice.status, 'created');
    assert.equal(ctx.qb.counters.sent, 0, 'never emailed');
    const heldDoc = await ctx.store.getInvoice(waivedCase.invoice.id);
    assert.equal(heldDoc.feeWaived, true);

    const paidCase = await newFeeInvoice(ctx.store);
    hookFeeStatus(paidCase.feeKey, 'paid');
    const sent = await ctx.engine.syncInvoice(paidCase.invoice.id);
    assert.equal(sent.invoice.status, 'sent');
    assert.notEqual((await ctx.store.getInvoice(paidCase.invoice.id)).feeWaived, true);
  });

  // --------------------------------------------------- payment status ---

  test('payments: a voided invoice is voided, not also flagged as an amount mismatch', async () => {
    const ctx = await setup();
    const id = await makeSent(ctx);
    ctx.qb.voidInvoice((await ctx.store.getInvoice(id)).quickbooksInvoiceId);
    const summary = await ctx.engine.syncPayments();
    assert.equal(summary.voided, 1);
    assert.equal(summary.mismatched, 0);
    const after = await ctx.store.getInvoice(id);
    assert.equal(after.status, 'void');
    assert.notEqual(after.amountMismatch, true);
  });

  test('payments: an invoice with nothing to pay on either side is neither voided nor marked paid', async () => {
    const ctx = await setup();
    const created = await newFeeInvoice(ctx.store, { amountCents: 0 });
    ctx.qb.failNext('sendInvoice', transient());
    const synced = await ctx.engine.syncInvoice(created.invoice.id);
    assert.equal(synced.invoice.status, 'created');

    const summary = await ctx.engine.syncPayments();
    assert.equal(summary.voided, 0);
    assert.equal(summary.paid, 0);
    assert.equal((await ctx.store.getInvoice(created.invoice.id)).status, 'created');
  });

  test('payments: invoices from another company are not judged or queried', async () => {
    const ctx = await setup({ realm: 'REALM-A' });
    const foreign = await makeSent(ctx);
    ctx.state.realm = 'REALM-B';
    const own = await makeSent(ctx);
    const foreignQbId = (await ctx.store.getInvoice(foreign)).quickbooksInvoiceId;
    const ownQbId = (await ctx.store.getInvoice(own)).quickbooksInvoiceId;
    ctx.qb.pay(foreignQbId);
    ctx.qb.pay(ownQbId);

    const asked = [];
    const original = ctx.qb.getInvoiceStatuses;
    ctx.qb.getInvoiceStatuses = async (ids) => { asked.push(...ids); return original(ids); };
    const summary = await ctx.engine.syncPayments();
    assert.equal(summary.otherCompany, 1);
    assert.equal(summary.paid, 1);
    assert.deepEqual(asked, [ownQbId]);
    assert.equal((await ctx.store.getInvoice(foreign)).status, 'sent');
    assert.equal((await ctx.store.getInvoice(own)).status, 'paid');
  });

  test('payments: invoices without a QuickBooks id are not polled', async () => {
    const ctx = await setup();
    const created = await newFeeInvoice(ctx.store);
    await patchInvoice(created.invoice.id, { status: 'sent', quickbooksInvoiceId: null });
    const summary = await ctx.engine.syncPayments();
    assert.equal(summary.checked, 0);
    assert.equal((await ctx.store.getInvoice(created.invoice.id)).status, 'sent');
  });

  test('payments: nothing is processed once the deadline has passed', async () => {
    const ctx = await setup();
    const id = await makeSent(ctx);
    ctx.qb.pay((await ctx.store.getInvoice(id)).quickbooksInvoiceId);
    const late = await ctx.engine.syncPayments({ deadlineMs: Date.now() - 1000 });
    assert.equal(late.paid, 0);
    assert.equal((await ctx.store.getInvoice(id)).status, 'sent');
    const normal = await ctx.engine.syncPayments({ deadlineMs: Date.now() + 60000 });
    assert.equal(normal.paid, 1);
  });

  // ------------------------------------------------------------ queue ---

  test('queue: at most 25 pending invoices per run, least recently attempted first', async () => {
    const ctx = await setup();
    const ids = [];
    for (let i = 0; i < 26; i += 1) ids.push((await newFeeInvoice(ctx.store)).invoice.id);
    const at = (minutes) => new Date(Date.parse('2026-10-12T00:00:00.000Z') + minutes * 60000).toISOString();
    const batch = db.batch();
    ids.forEach((id, index) => {
      // ids[0] was created first but attempted most recently.
      batch.update(db.collection('invoices').doc(id), {
        createdAt: at(index), updatedAt: index === 0 ? at(500) : at(index)
      });
    });
    await batch.commit();

    const queue = await ctx.engine.processQueue();
    assert.equal(queue.synced, 25);
    const statuses = {};
    for (const id of ids) statuses[id] = (await ctx.store.getInvoice(id)).status;
    assert.equal(statuses[ids[0]], 'pending', 'the most recently attempted waits for the next run');
    for (const id of ids.slice(1)) assert.equal(statuses[id], 'sent');
  });

  test('queue: an invoice stuck in "syncing" is picked up again once its claim has expired', async () => {
    const ctx = await setup();
    const created = await newFeeInvoice(ctx.store);
    await patchInvoice(created.invoice.id, {
      status: 'syncing', attempts: 1, claimedAt: '2026-10-12T13:00:00.000Z'
    });
    const queue = await ctx.engine.processQueue();
    assert.equal(queue.synced, 1);
    assert.equal((await ctx.store.getInvoice(created.invoice.id)).status, 'sent');
  });

  test('queue: a created invoice is re-sent only after 15 minutes', async () => {
    const ctx = await setup();
    const id = await makeCreated(ctx);

    ctx.clockHelper.advanceMinutes(14);
    assert.equal((await ctx.engine.processQueue()).resent, 0);
    assert.equal((await ctx.store.getInvoice(id)).status, 'created');

    ctx.clockHelper.advanceMinutes(1);
    assert.equal((await ctx.engine.processQueue()).resent, 1);
    assert.equal((await ctx.store.getInvoice(id)).status, 'sent');
  });

  test('queue: held invoices do not use up the 25 re-send slots', async () => {
    const ctx = await setup();
    const okId = await makeCreated(ctx);
    const batch = db.batch();
    const base = Date.parse('2026-10-12T13:00:00.000Z');
    // Older than the good one, so they sort first.
    const heldDoc = (n, flag) => {
      const id = `held-${flag}-${n}`;
      ctx.qb.invoices.set(id, { id, totalCents: 7500, balanceCents: 7500, emailStatus: 'NotSet' });
      batch.set(db.collection('invoices').doc(id), {
        kind: 'tuition', familyEmail: 'held@example.com', feeKey: null, lines: [], status: 'created',
        quickbooksInvoiceId: id, quickbooksDocNumber: id, payUrl: null, attempts: 1, sendAttempts: 0,
        syncGeneration: 0, createdAt: new Date(base).toISOString(), updatedAt: new Date(base + n * 1000).toISOString(),
        feeWaived: flag === 'waived', amountMismatch: flag === 'mismatch', claimedAt: null
      });
    };
    for (let n = 0; n < 25; n += 1) { heldDoc(n, 'waived'); heldDoc(n, 'mismatch'); }
    batch.update(db.collection('invoices').doc(okId), { updatedAt: new Date(base + 600000).toISOString() });
    await batch.commit();
    ctx.clockHelper.set('2026-10-12T14:00:00.000Z');

    const queue = await ctx.engine.processQueue();
    assert.equal(queue.resent, 1);
    assert.equal(ctx.qb.counters.sent, 1);
    assert.equal((await ctx.store.getInvoice(okId)).status, 'sent');
  });

  test('queue: held or failed re-sends are not counted as resent', async () => {
    const ctx = await setup({ realm: 'REALM-A' });
    const inOtherCompany = await makeCreated(ctx);
    ctx.state.realm = 'REALM-B';
    const failing = await makeCreated(ctx);
    ctx.clockHelper.advanceMinutes(20);
    ctx.qb.failNext('sendInvoice', transient('mail down'));

    const queue = await ctx.engine.processQueue();
    assert.equal(queue.resent, 0);
    assert.equal(ctx.qb.counters.sent, 0);
    assert.equal((await ctx.store.getInvoice(inOtherCompany)).status, 'created');
    assert.equal((await ctx.store.getInvoice(failing)).status, 'created');
  });

  // ------------------------------------------------------ fee reconcile ---

  test('reconcile: only a billed, awaiting-fee enrollment with a fee key is touched', async () => {
    const ctx = await setup();
    const cls = await ctx.store.createClass({ value: makeClassValue(), actor: 'owner:test' });

    const unbilled = await enroll(ctx.store, cls.id, uid('stu'), { billingEnabled: false });
    assert.deepEqual(
      await ctx.engine.reconcileEnrollmentBilling(unbilled.enrollment.id),
      { action: 'skipped', reason: 'not_billed' }
    );

    const active = await enroll(ctx.store, cls.id, uid('stu'));
    await db.collection('enrollments').doc(active.enrollment.id).update({ status: 'active' });
    assert.deepEqual(
      await ctx.engine.reconcileEnrollmentBilling(active.enrollment.id),
      { action: 'skipped', reason: 'not_awaiting_fee' }
    );
    assert.equal((await db.collection('registrationFees').get()).size, 0);

    const noYear = await enroll(ctx.store, cls.id, uid('stu'), { schoolYear: null });
    assert.deepEqual(
      await ctx.engine.reconcileEnrollmentBilling(noYear.enrollment.id),
      { action: 'skipped', reason: 'no_fee_key' }
    );
    assert.equal(ctx.qb.counters.created, 0);
  });

  test('reconcile: a staff-waived fee activates the enrollment as waived', async () => {
    const ctx = await setup();
    const cls = await ctx.store.createClass({ value: makeClassValue(), actor: 'owner:test' });
    const studentId = uid('stu');
    const enrolled = await enroll(ctx.store, cls.id, studentId);
    await db.collection('registrationFees').doc(`${studentId}__2026-27`).set({
      studentId, familyEmail: enrolled.enrollment.familyEmail, schoolYear: '2026-27', tierId: null,
      status: 'waived', invoiceId: null, waivedReason: 'Scholarship', automatic: false,
      createdAt: '2026-10-12T14:00:00.000Z', paidAt: null
    });

    const result = await ctx.engine.reconcileEnrollmentBilling(enrolled.enrollment.id);
    assert.deepEqual(result, { action: 'activated', reason: 'fee_waived' });
    assert.equal((await ctx.store.getEnrollment(enrolled.enrollment.id)).status, 'active');
    const events = await ctx.store.listAuditEvents({ enrollmentId: enrolled.enrollment.id });
    const change = events.find((event) => event.type === 'status_changed');
    assert.equal(change.detail.event, E.FEE_WAIVED);
  });

  test('reconcile: a fee that never left our system is raised to the highest level, ties by lowest id', async () => {
    const ctx = await setup({
      settings: {
        registrationFeeTiers: [
          { id: 'beta', label: 'Beta', amountCents: 10000 },
          { id: 'alpha', label: 'Alpha', amountCents: 10000 },
          { id: 'standard', label: 'Standard', amountCents: 7500 }
        ],
        defaultRegistrationFeeTier: 'standard'
      }
    });
    const studentId = uid('stu');
    const familyEmail = `${uid('fam')}@example.com`;
    const classBeta = await ctx.store.createClass({ value: makeClassValue({ name: 'B', registrationFeeTier: 'beta' }), actor: 'owner:test' });
    const classAlpha = await ctx.store.createClass({ value: makeClassValue({ name: 'A', registrationFeeTier: 'alpha' }), actor: 'owner:test' });
    const first = await enroll(ctx.store, classBeta.id, studentId, { familyEmail });
    await enroll(ctx.store, classAlpha.id, studentId, { familyEmail });

    const result = await ctx.engine.reconcileEnrollmentBilling(first.enrollment.id);
    assert.equal(result.action, 'fee_invoiced');
    assert.equal((await ctx.store.getFee(`${studentId}__2026-27`)).tierId, 'alpha');
  });

  test('reconcile: a fee already invoiced is only raised when fee levels are configured, and never to a free level', async () => {
    const ctx = await setup();
    const cls = await ctx.store.createClass({ value: makeClassValue(), actor: 'owner:test' });
    const studentId = uid('stu');
    const enrolled = await enroll(ctx.store, cls.id, studentId);
    assert.equal((await ctx.engine.reconcileEnrollmentBilling(enrolled.enrollment.id)).action, 'fee_invoiced');
    const feeKey = `${studentId}__2026-27`;
    const feeInvoiceId = (await ctx.store.getFee(feeKey)).invoiceId;

    // The class moves to a level that costs more, but the owner has no saved
    // fee levels any more: suggested defaults never change a fee.
    await db.collection('classes').doc(cls.id).update({ registrationFeeTier: 'extended' });
    ctx.state.settings.registrationFeeTiers = [];
    const unconfigured = await ctx.engine.reconcileEnrollmentBilling(enrolled.enrollment.id);
    assert.deepEqual({ action: unconfigured.action, reason: unconfigured.reason }, { action: 'skipped', reason: 'fee_invoiced' });
    assert.equal((await ctx.store.getInvoice(feeInvoiceId)).lines[0].amountCents, 7500);

    // With levels configured it is raised, once.
    ctx.state.settings.registrationFeeTiers = [
      { id: 'standard', label: 'Standard', amountCents: 7500 },
      { id: 'extended', label: 'Extended', amountCents: 15000 }
    ];
    const raised = await ctx.engine.reconcileEnrollmentBilling(enrolled.enrollment.id);
    assert.equal(raised.reason, 'fee_raised');
    assert.equal((await ctx.store.getInvoice(feeInvoiceId)).lines[0].amountCents, 15000);
  });

  test('reconcile: a free level never turns an automatically waived fee into a $0 invoice', async () => {
    const ctx = await setup();
    const studentId = uid('stu');
    const familyEmail = `${uid('fam')}@example.com`;
    const freeOne = await ctx.store.createClass({ value: makeClassValue({ name: 'Free 1', registrationFeeTier: 'free' }), actor: 'owner:test' });
    const freeTwo = await ctx.store.createClass({ value: makeClassValue({ name: 'Free 2', registrationFeeTier: 'free' }), actor: 'owner:test' });

    const first = await enroll(ctx.store, freeOne.id, studentId, { familyEmail });
    const waived = await ctx.engine.reconcileEnrollmentBilling(first.enrollment.id);
    assert.equal(waived.action, 'fee_not_required');
    assert.equal((await ctx.store.getEnrollment(first.enrollment.id)).status, 'active');

    const second = await enroll(ctx.store, freeTwo.id, studentId, { familyEmail });
    assert.equal(second.enrollment.status, 'pending_payment', 'an automatic waiver is not a settled fee');
    const result = await ctx.engine.reconcileEnrollmentBilling(second.enrollment.id);
    assert.deepEqual(result, { action: 'activated', reason: 'fee_waived' });
    const invoices = await db.collection('invoices').get();
    assert.equal(invoices.size, 0, 'no invoice of any amount was created');
    assert.equal((await ctx.store.getFee(`${studentId}__2026-27`)).status, 'waived');
  });

  test('reconcile: a missing fee level is audited once, not on every run', async () => {
    const ctx = await setup();
    const cls = await ctx.store.createClass({ value: makeClassValue({ registrationFeeTier: 'ghost' }), actor: 'owner:test' });
    const enrolled = await enroll(ctx.store, cls.id, uid('stu'));
    const first = await ctx.engine.reconcileEnrollmentBilling(enrolled.enrollment.id);
    const second = await ctx.engine.reconcileEnrollmentBilling(enrolled.enrollment.id);
    assert.equal(first.reason, 'fee_tier_missing');
    assert.equal(second.reason, 'fee_tier_missing');
    const events = await ctx.store.listAuditEvents({ enrollmentId: enrolled.enrollment.id });
    assert.equal(events.filter((event) => event.type === 'fee_tier_missing').length, 1);
  });

  // --------------------------------------------------------- billing run ---

  const threeFamilies = async (ctx) => {
    const cls = await ctx.store.createClass({ value: makeClassValue(), actor: 'owner:test' });
    const emails = ['a-family@example.com', 'b-family@example.com', 'c-family@example.com'];
    // Enrolled out of order so list order cannot accidentally be the sort order.
    for (const email of [emails[1], emails[2], emails[0]]) {
      await settleFee({
        store: ctx.store, engine: ctx.engine, qb: ctx.qb, classId: cls.id, studentId: uid('stu'), familyEmail: email
      });
    }
    return { cls, emails };
  };

  test('run: the limit bounds invoices created and reports what remains, alphabetical by family', async () => {
    const ctx = await setup();
    const { emails } = await threeFamilies(ctx);

    const run = await ctx.engine.runBilling({ limit: 1 });
    assert.equal(run.created, 1);
    assert.equal(run.remaining, 2);
    assert.equal((await tuitionInvoicesFor(emails[0])).length, 1, 'the alphabetically first family goes first');
    assert.equal((await tuitionInvoicesFor(emails[1])).length, 0);
    assert.equal((await tuitionInvoicesFor(emails[2])).length, 0);

    const rest = await ctx.engine.runBilling({ limit: 5 });
    assert.equal(rest.created, 2);
    assert.equal(rest.remaining, 0);
  });

  test('run: a dry run never marks a dropped student as settled, a real run does', async () => {
    const ctx = await setup();
    const cls = await ctx.store.createClass({ value: makeClassValue(), actor: 'owner:test' });
    const enrollmentId = await settleFee({
      store: ctx.store, engine: ctx.engine, qb: ctx.qb, classId: cls.id, studentId: uid('stu'),
      familyEmail: `${uid('fam')}@example.com`
    });
    // Dropped the day before the class starts: nothing was ever billable.
    await ctx.store.applyEnrollmentEvent({ enrollmentId, event: E.DROP, actor: 'owner:test', todayStr: '2026-10-12' });

    const dry = await ctx.engine.runBilling({ dryRun: true });
    assert.equal(dry.invoices.length, 0);
    assert.equal((await ctx.store.getEnrollment(enrollmentId)).billingSettledAt, null);

    await ctx.engine.runBilling();
    assert.notEqual((await ctx.store.getEnrollment(enrollmentId)).billingSettledAt, null);
  });

  test('run: an enrollment whose fee is not settled is blocked, never planned', async () => {
    const ctx = await setup();
    const cls = await ctx.store.createClass({ value: makeClassValue(), actor: 'owner:test' });
    const studentId = uid('stu');
    const enrollmentId = await settleFee({
      store: ctx.store, engine: ctx.engine, qb: ctx.qb, classId: cls.id, studentId,
      familyEmail: `${uid('fam')}@example.com`
    });
    await db.collection('registrationFees').doc(`${studentId}__2026-27`).update({ status: 'invoiced' });

    const dry = await ctx.engine.runBilling({ dryRun: true });
    assert.equal(dry.invoices.length, 0);
    assert.deepEqual(dry.blocked.map((item) => [item.enrollmentId, item.code]), [[enrollmentId, 'fee_not_settled']]);
  });

  test('run: a family another run already invoiced is not counted as created', async () => {
    const ctx = await setup();
    await threeFamilies(ctx);
    const original = ctx.store.createTuitionInvoice;
    // A concurrent run wins every race: ours then finds nothing due.
    ctx.store.createTuitionInvoice = async (args) => {
      await original(args);
      return original(args);
    };
    const run = await ctx.engine.runBilling();
    assert.equal(run.created, 0);
    assert.equal(run.invoices.length, 0);
  });

  test('run: planning stops when the deadline is within 90 seconds', async () => {
    const ctx = await setup();
    await threeFamilies(ctx);
    const run = await ctx.engine.runBilling({ deadlineMs: Date.now() + 30000 });
    assert.equal(run.created, 0);
    assert.equal(run.invoices.length, 0);
    const later = await ctx.engine.runBilling({ deadlineMs: Date.now() + 600000 });
    assert.equal(later.created, 3);
  });

  test('run: families left when the deadline passes are reported as remaining', async () => {
    const ctx = await setup();
    await threeFamilies(ctx);
    const realNow = Date.now;
    let late = false;
    const original = ctx.store.createTuitionInvoice;
    ctx.store.createTuitionInvoice = async (args) => {
      const result = await original(args);
      late = true;
      return result;
    };
    mock.method(Date, 'now', () => (late ? realNow() + 3600000 : realNow()));
    try {
      const run = await ctx.engine.runBilling({ deadlineMs: realNow() + 600000 });
      assert.equal(run.created, 1);
      assert.equal(run.remaining, 2);
    } finally {
      mock.restoreAll();
    }
  });
}
