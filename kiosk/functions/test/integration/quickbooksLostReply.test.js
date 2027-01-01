'use strict';

// QuickBooks makes the invoice, but its answer never reaches us. Whatever
// happens next, the family must be billed once, and staff must be told when
// an invoice we no longer want may be sitting in QuickBooks.

const test = require('node:test');
const assert = require('node:assert/strict');
const { EMULATOR, db, clearDatabase, makeClock, makeFakeQuickbooks, transient } = require('./helpers');

if (!EMULATOR) {
  test('lost QuickBooks reply tests (skipped: Firestore emulator not running)', { skip: 'run via npm run test:integration' }, () => {});
} else {
  const { createClassStore } = require('../../classStore');
  const { createBillingEngine } = require('../../classBillingEngine');

  const setup = async () => {
    await clearDatabase();
    const clockHelper = makeClock('2026-10-12T14:00:00.000Z');
    const store = createClassStore({ db, clock: clockHelper.clock });
    const qb = makeFakeQuickbooks();
    const state = { customer: '58', loseReply: true };
    const engine = createBillingEngine({
      store,
      quickbooks: {
        ...qb,
        createInvoice: async (input) => {
          const made = await qb.createInvoice(input);
          if (state.loseReply) throw transient('no answer');
          return made;
        }
      },
      getSettings: async () => ({
        classBillingEnabled: true,
        timezone: 'America/Los_Angeles',
        registrationFeeTiers: [{ id: 'standard', label: 'Standard', amountCents: 7500 }, { id: 'extended', label: 'Extended', amountCents: 15000 }],
        defaultRegistrationFeeTier: 'standard'
      }),
      isQuickbooksConnected: async () => true,
      ensureCustomer: async () => state.customer,
      getItemIds: async () => ({ tuition: '11', registration: '12' }),
      getToday: () => '2026-10-12',
      clock: clockHelper.clock
    });
    const { invoice } = await store.createRegistrationFeeInvoice({
      studentId: 'ava', studentName: 'Ava', familyEmail: 'a@example.com',
      schoolYear: '2026-27', tierId: 'standard', amountCents: 7500, actor: 'job:test'
    });
    const first = await engine.syncInvoice(invoice.id);
    assert.equal(first.failed, true);
    assert.equal(qb.counters.created, 1);
    return { store, qb, engine, state, clockHelper, id: invoice.id };
  };

  test('the family was merged into another QuickBooks customer before the next try', async () => {
    const { qb, engine, state, store, id } = await setup();
    Object.assign(state, { customer: '99', loseReply: false });
    await engine.processQueue();
    assert.equal(qb.counters.created, 1);
    const invoice = await store.getInvoice(id);
    assert.equal(invoice.status, 'sent');
    assert.equal(invoice.quickbooksCustomerId, '58', 'the customer it was really made for');
  });

  test('QuickBooks stays down for a week, then staff press Retry', async () => {
    const { qb, engine, state, store, clockHelper, id } = await setup();
    clockHelper.advanceMinutes(8 * 24 * 60);
    await engine.syncInvoice(id);
    if ((await store.getInvoice(id)).status === 'failed') {
      state.loseReply = false;
      await engine.retryInvoice(id, { actor: 'owner:test' });
    }
    assert.equal(qb.counters.created, 1);
    assert.equal((await store.getInvoice(id)).status, 'sent');
  });

  test('the fee is waived meanwhile: staff are told to look in QuickBooks', async () => {
    const { store, id } = await setup();
    await store.waiveRegistrationFee({
      studentId: 'ava', familyEmail: 'a@example.com', schoolYear: '2026-27', reason: 'hardship', actor: 'owner:test'
    });
    const invoice = await store.getInvoice(id);
    assert.equal(invoice.status, 'void');
    assert.equal(invoice.qbMayExist, true);
    assert.match(invoice.lastError, /may already have created/);
  });

  test('a higher fee level does not change an invoice QuickBooks may already have', async () => {
    const { store, id } = await setup();
    const raised = await store.upgradeFee({
      studentId: 'ava', studentName: 'Ava', familyEmail: 'a@example.com', schoolYear: '2026-27',
      tierId: 'extended', amountCents: 15000, actor: 'job:test'
    });
    assert.equal(raised.upgraded, false);
    assert.equal((await store.getInvoice(id)).lines[0].amountCents, 7500);
  });
}
