'use strict';

// Deterministic / minimised reproductions for things the randomised
// scenarios found or that need a precisely timed interleaving. Each test
// asserts the CORRECT behaviour, so a failure here is a reproduced defect.

const nodeTest = require('node:test');

const ONLY = process.env.STRESS_ONLY ? new RegExp(process.env.STRESS_ONLY) : null;
const test = (name, ...rest) => (ONLY && !ONLY.test(name) ? undefined : nodeTest(name, ...rest));
const assert = require('node:assert/strict');
const {
  EMULATOR, db, mulberry32, makeEnv, snapshotMetrics, diffMetrics
} = require('./harness');
const { makeClassValue } = require('../integration/helpers');
const { loadWorld, checkBilling, checkSeats } = require('./invariants');

if (!EMULATOR) {
  test('targeted stress (skipped: emulator not running)', { skip: 'run via test/stress/run.sh' }, () => {});
} else {
  const E = require('../../classStates').ENROLLMENT_EVENTS;
  const { createBillingEngine } = require('../../classBillingEngine');
  const { QuickbooksError } = require('../../quickbooksClient');

  const quiet = (env) => {
    for (const key of Object.keys(env.qb.cfg)) if (typeof env.qb.cfg[key] === 'number') env.qb.cfg[key] = 0;
    env.qb.cfg.on = true;
    return env;
  };

  const enroll = (env, classId, studentId, overrides = {}) => env.store.enrollStudent({
    classId, studentId, studentName: `Kid ${studentId}`, familyEmail: `${studentId}@example.com`, source: 'admin',
    actor: 'owner:test', startDate: '2026-10-13', billingEnabled: true, schoolYear: '2026-27', ...overrides
  });

  const feeInvoiceFor = async (env, studentId) => {
    const fee = await env.store.getFee(`${studentId}__2026-27`);
    return fee && fee.invoiceId ? env.store.getInvoice(fee.invoiceId) : null;
  };

  // ---------------------------------------------------------------- seats ---

  for (const burst of [10, 25, 50]) {
    test(`T-seats: ${burst} simultaneous public registrations for a capacity-3 class`, async () => {
      const env = quiet(await makeEnv({ rng: mulberry32(1) }));
      const cls = await env.store.createClass({ value: makeClassValue({ capacity: 3 }), actor: 'owner:test' });
      const before = snapshotMetrics();
      const results = await Promise.allSettled(Array.from({ length: burst }, (_, i) => enroll(env, cls.id, `s${i}`, {
        source: 'public', requireOpen: true
      })));
      const failed = results.filter((r) => r.status === 'rejected');
      const outcomes = results.filter((r) => r.status === 'fulfilled').map((r) => r.value.outcome);
      const delta = diffMetrics(before);
      const world = await loadWorld();
      console.log('STRESS[T-seats]', JSON.stringify({
        burst, enrolled: outcomes.filter((o) => o === 'enrolled').length, waitlisted: outcomes.filter((o) => o === 'waitlisted').length,
        failed: failed.length, errors: [...new Set(failed.map((f) => String(f.reason.message).slice(0, 70)))],
        txRuns: delta.txRuns, txAttempts: delta.txAttempts
      }));
      assert.deepEqual(checkSeats(world), []);
      assert.equal(failed.length, 0, 'every simultaneous registration must succeed (enrolled or waitlisted)');
      assert.equal(outcomes.filter((o) => o === 'enrolled').length, 3);
    });
  }

  test('T-seats: 5 simultaneous promotions into 1 free seat promote exactly one', async () => {
    for (let round = 0; round < 10; round += 1) {
      const env = quiet(await makeEnv({ rng: mulberry32(2 + round) }));
      const cls = await env.store.createClass({ value: makeClassValue({ capacity: 1, pricing: { model: 'per_session', amountCents: 0 } }), actor: 'owner:test' });
      await enroll(env, cls.id, 'holder', { billingEnabled: false });
      const waiting = [];
      for (let i = 0; i < 5; i += 1) waiting.push((await enroll(env, cls.id, `w${i}`, { billingEnabled: false })).enrollment.id);
      await env.store.applyEnrollmentEvent({ enrollmentId: `${cls.id}__holder`, event: E.DROP, actor: 'owner:test', todayStr: '2026-10-12' });
      const results = await Promise.allSettled(waiting.map((id) => env.store.applyEnrollmentEvent({
        enrollmentId: id, event: E.PROMOTE, actor: 'owner:test', todayStr: '2026-10-12'
      })));
      const rejected = results.filter((r) => r.status === 'rejected').map((r) => String(r.reason.message).slice(0, 70));
      console.log('STRESS[T-promote]', JSON.stringify({ round, fulfilled: results.length - rejected.length, rejected }));
      assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1, `round ${round}`);
      assert.deepEqual(checkSeats(await loadWorld()), []);
    }
  });

  test('T-fee: dropping two sibling pending_payment enrollments at once withdraws the fee invoice (write-skew check x25)', async () => {
    let skewed = 0;
    let errored = 0;
    const errorSamples = new Set();
    for (let i = 0; i < 25; i += 1) {
      const env = quiet(await makeEnv({ rng: mulberry32(100 + i) }));
      const a = await env.store.createClass({ value: makeClassValue({ name: 'A' }), actor: 'owner:test' });
      const b = await env.store.createClass({ value: makeClassValue({ name: 'B' }), actor: 'owner:test' });
      const ea = await enroll(env, a.id, 'kid');
      const eb = await enroll(env, b.id, 'kid');
      const engine = env.newEngine();
      await engine.reconcileEnrollmentBilling(ea.enrollment.id);
      const dropResults = await Promise.allSettled([
        env.store.applyEnrollmentEvent({ enrollmentId: ea.enrollment.id, event: E.DROP, actor: 'owner:test', todayStr: '2026-10-12' }),
        env.store.applyEnrollmentEvent({ enrollmentId: eb.enrollment.id, event: E.DROP, actor: 'owner:test', todayStr: '2026-10-12' })
      ]);
      if (dropResults.some((r) => r.status === 'rejected')) {
        errored += 1;
        errorSamples.add(String(dropResults.find((r) => r.status === 'rejected').reason.message).slice(0, 80));
        continue;
      }
      const invoice = await feeInvoiceFor(env, 'kid');
      const fee = await env.store.getFee('kid__2026-27');
      // Both dropped: nobody is waiting, so the fee invoice must not stay queued.
      if (invoice && invoice.status === 'pending' && !invoice.feeWaived) skewed += 1;
      void fee;
    }
    console.log('STRESS[T-fee]', JSON.stringify({ iterations: 25, skewed, errored, errorSamples: [...errorSamples] }));
    assert.equal(skewed, 0, 'a fee invoice stayed queued although both students dropped (write skew)');
  });

  // -------------------------------------------------------------- billing ---

  test('T-orphan: fee waived while a timed-out-but-created fee invoice is still pending leaves an unlinked QuickBooks invoice', async () => {
    const env = quiet(await makeEnv({ rng: mulberry32(7) }));
    const cls = await env.store.createClass({ value: makeClassValue(), actor: 'owner:test' });
    const e = await enroll(env, cls.id, 'orphan');
    const engine = env.newEngine();
    await engine.reconcileEnrollmentBilling(e.enrollment.id);
    const invoice = await feeInvoiceFor(env, 'orphan');

    // QuickBooks creates the invoice but the response is lost.
    env.qb.cfg.on = true;
    env.qb.cfg.createTimeoutAfter = 1;
    const first = await engine.syncInvoice(invoice.id);
    assert.equal(first.failed, true);
    env.qb.cfg.on = false;
    assert.equal(env.qb.invoices.size, 1, 'QuickBooks has the invoice');
    assert.equal((await env.store.getInvoice(invoice.id)).status, 'pending');
    assert.equal((await env.store.getInvoice(invoice.id)).quickbooksInvoiceId, null);

    // Staff waive the fee.
    await env.store.waiveRegistrationFee({
      studentId: 'orphan', familyEmail: e.enrollment.familyEmail, schoolYear: '2026-27', reason: 'hardship', actor: 'owner:test'
    });
    const after = await env.store.getInvoice(invoice.id);
    const qbInvoice = [...env.qb.invoices.values()][0];
    console.log('STRESS[T-orphan]', JSON.stringify({ ourStatus: after.status, ourQbId: after.quickbooksInvoiceId, qbState: qbInvoice.balanceCents > 0 ? 'open' : 'closed' }));
    // Correct behaviour: either never voided locally without confirming QuickBooks
    // has nothing, or the QuickBooks invoice id is known so staff can void it,
    // or staff are told to look for it there.
    assert.ok(after.status !== 'void' || after.quickbooksInvoiceId || after.qbMayExist || qbInvoice.totalCents === 0,
      'invoice voided locally with no QuickBooks id while an open QuickBooks invoice exists for it');
  });

  test('T-dup-email: queue resend and staff Retry/Resend racing on a created invoice emails twice', async () => {
    let duplicates = 0;
    let invoicesTried = 0;
    for (let i = 0; i < 6; i += 1) {
      const env = quiet(await makeEnv({ rng: mulberry32(300 + i) }));
      const cls = await env.store.createClass({ value: makeClassValue({ registrationFeeTier: 'free' }), actor: 'owner:test' });
      const ids = [];
      for (let k = 0; k < 8; k += 1) {
        const e = await enroll(env, cls.id, `d${k}`);
        await env.newEngine().reconcileEnrollmentBilling(e.enrollment.id);
      }
      // free fee level: enrollments become active, bill tuition
      const engine = env.newEngine();
      env.state.today = '2026-10-13';
      // first send fails for every invoice, leaving them "created"
      env.qb.cfg.on = true;
      env.qb.cfg.sendFail = 1;
      await engine.runBilling({ limit: 40 });
      env.qb.cfg.on = false;
      env.qb.cfg.sendFail = 0;
      const created = (await db.collection('invoices').where('status', '==', 'created').get()).docs.map((d) => d.id);
      ids.push(...created);
      invoicesTried += ids.length;
      env.lc.advanceMinutes(30);
      await Promise.allSettled([
        env.newEngine('jobA').processQueue(),
        env.newEngine('jobB').processQueue(),
        env.newEngine('jobC').processQueue()
      ]);
      for (const [, sends] of env.qb.log.sends.entries()) {
        if (sends.filter((s) => !s.tag.startsWith('staff')).length > 1) duplicates += 1;
      }
    }
    console.log('STRESS[T-dup-email]', JSON.stringify({ invoicesTried, duplicates }));
    assert.equal(duplicates, 0, 'an invoice was emailed more than once by concurrent senders');
  });

  test('T-stale-settle: a dropped student is stamped "settled" from a stale plan after staff restored a session', async () => {
    const env = quiet(await makeEnv({ rng: mulberry32(11), logicalClock: true }));
    // Thursday-only class, weekly in arrears.
    const cls = await env.store.createClass({
      value: makeClassValue({
        schedule: { weekdays: [4], startTime: '15:30', endTime: '16:30' },
        startDate: '2026-10-08', endDate: '2026-11-12', pricing: { model: 'per_session', amountCents: 4000 },
        billing: { frequency: 'weekly', timing: 'arrears' }, registrationFeeTier: 'free'
      }),
      actor: 'owner:test'
    });
    const e = await enroll(env, cls.id, 'stale', { startDate: '2026-10-08' });
    await env.newEngine().reconcileEnrollmentBilling(e.enrollment.id);
    // Oct 15 is cancelled, then the student drops on Oct 15 (last billable day).
    await env.store.setSessionCancelled({ classId: cls.id, date: '2026-10-15', cancelled: true, actor: 'owner:test' });
    await env.store.applyEnrollmentEvent({ enrollmentId: e.enrollment.id, event: E.DROP, actor: 'owner:test', todayStr: '2026-10-15' });
    env.state.today = '2026-10-20';

    // Run 1 bills the Oct 8 session.
    await env.newEngine().runBilling({ limit: 10 });

    // Run 2 plans from the class as it is now (Oct 15 cancelled => nothing
    // left to bill => settle). Just before the settle write lands, staff
    // restore Oct 15 (its period is not billed yet, so that is allowed).
    const realSettle = env.store.markBillingSettled;
    let interfered = false;
    const proxied = {
      ...env.store,
      markBillingSettled: async (id, seen) => {
        if (!interfered) {
          interfered = true;
          await env.store.setSessionCancelled({ classId: cls.id, date: '2026-10-15', cancelled: false, actor: 'owner:staff' });
        }
        return realSettle(id, seen);
      }
    };
    const engine = createBillingEngine({
      store: proxied, quickbooks: env.qb.view('job'), getSettings: async () => env.state.settings, isQuickbooksConnected: async () => true,
      ensureCustomer: async () => 'cust', getItemIds: async () => env.state.itemIds, getToday: () => env.state.today, clock: env.lc.clock, log: () => {}
    });
    await engine.runBilling({ limit: 10 });
    const settled = (await env.store.getEnrollment(e.enrollment.id)).billingSettledAt;
    // Run 3 and 4: the restored session must now be billed.
    await env.newEngine().runBilling({ limit: 10 });
    await env.newEngine().runBilling({ limit: 10 });
    const lines = (await db.collection('invoices').get()).docs.flatMap((d) => d.data().lines || []);
    const total = lines.reduce((sum, l) => sum + l.amountCents, 0);
    console.log('STRESS[T-stale-settle]', JSON.stringify({ interfered, billingSettledAt: settled, totalBilledCents: total, lines: lines.length }));
    assert.equal(total, 8000, 'the restored Oct 15 session was never billed (student left settled by a stale plan)');
  });

  test('T-7day: a timed-out create followed by a post-7-day failure is "failed"; staff Retry then creates a duplicate in QuickBooks', async () => {
    const env = quiet(await makeEnv({ rng: mulberry32(13) }));
    const cls = await env.store.createClass({ value: makeClassValue({ registrationFeeTier: 'free' }), actor: 'owner:test' });
    const e = await enroll(env, cls.id, 'old');
    await env.newEngine().reconcileEnrollmentBilling(e.enrollment.id);
    env.state.today = '2026-10-13';
    env.qb.cfg.on = true;
    env.qb.cfg.createTimeoutAfter = 1; // QuickBooks creates it, the response is lost
    const engine = env.newEngine();
    await engine.runBilling({ limit: 5 });
    const [inv] = (await db.collection('invoices').where('kind', '==', 'tuition').get()).docs;
    assert.equal(inv.data().status, 'pending');
    assert.equal(env.qb.counters.created, 1);

    // QuickBooks stays unreachable for over a week.
    env.qb.cfg.createTimeoutAfter = 0;
    env.qb.cfg.createTransient = 1;
    env.lc.advanceMinutes(8 * 24 * 60);
    await engine.syncInvoice(inv.id);
    // Service comes back; staff press Retry if it gave up. (It may instead
    // have found the invoice QuickBooks made, and be done.)
    env.qb.cfg.on = false;
    if ((await env.store.getInvoice(inv.id)).status === 'failed') {
      await env.newEngine('staff').retryInvoice(inv.id, { actor: 'staff:test' });
    }
    assert.equal((await env.store.getInvoice(inv.id)).status, 'sent');
    const forNote = [...env.qb.invoices.values()].filter((q) => q.body.PrivateNote === `kairos-invoice:${inv.id}`);
    console.log('STRESS[T-7day]', JSON.stringify({ qbInvoicesForOneLogicalInvoice: forNote.length, requestIds: forNote.map((q) => q.requestId) }));
    assert.equal(forNote.length, 1, 'Retry created a second QuickBooks invoice for the same logical invoice');
  });

  test('T-customer: a lost create followed by a different customer id for the same family creates a second QuickBooks invoice', async () => {
    const env = quiet(await makeEnv({ rng: mulberry32(17) }));
    const cls = await env.store.createClass({ value: makeClassValue({ registrationFeeTier: 'free' }), actor: 'owner:test' });
    const e = await enroll(env, cls.id, 'cust');
    await env.newEngine().reconcileEnrollmentBilling(e.enrollment.id);
    env.state.today = '2026-10-13';
    env.qb.cfg.on = true;
    env.qb.cfg.createTimeoutAfter = 1;
    await env.newEngine().runBilling({ limit: 5 });
    env.qb.cfg.on = false;
    // the customer is merged / re-resolved to another QuickBooks id
    env.state.customerOverride = () => 'cust-merged-999';
    env.lc.advanceMinutes(5);
    await env.newEngine().processQueue();
    const byNote = new Map();
    for (const q of env.qb.invoices.values()) byNote.set(q.body.PrivateNote, (byNote.get(q.body.PrivateNote) || 0) + 1);
    const dup = [...byNote.values()].some((n) => n > 1);
    console.log('STRESS[T-customer]', JSON.stringify({ perLogicalInvoice: [...byNote.values()] }));
    assert.equal(dup, false, 'two QuickBooks invoices exist for one logical invoice');
  });

  test('T-stall: a worker stalled past the claim TTL and a second worker converge on one QuickBooks invoice and one email', async () => {
    const env = quiet(await makeEnv({ rng: mulberry32(19) }));
    const cls = await env.store.createClass({ value: makeClassValue({ registrationFeeTier: 'free' }), actor: 'owner:test' });
    const e = await enroll(env, cls.id, 'stall');
    await env.newEngine().reconcileEnrollmentBilling(e.enrollment.id);
    env.state.today = '2026-10-13';
    await env.newEngine().runBilling({ limit: 5, dryRun: false }); // creates + sends normally
    // fresh invoice to stall on
    env.state.today = '2026-10-20';
    env.qb.cfg.on = true;
    env.qb.cfg.createTransient = 0; env.qb.cfg.createTimeoutAfter = 0; env.qb.cfg.createValidation = 0;
    env.qb.cfg.sendFail = 0; env.qb.cfg.sendTimeoutAfter = 0; env.qb.cfg.statusBatchFail = 0; env.qb.cfg.linkFail = 0;
    env.qb.cfg.stall = 1; // every create stalls
    const slow = env.newEngine('slow').runBilling({ limit: 5 });
    await new Promise((resolve) => setTimeout(resolve, 150));
    const pendingInvoice = (await db.collection('invoices').where('status', '==', 'syncing').get()).docs[0];
    assert.ok(pendingInvoice, 'the slow worker holds a claim');
    env.lc.advanceMinutes(5); // claim expires
    env.qb.cfg.stall = 0;
    await env.newEngine('fast').syncInvoice(pendingInvoice.id);
    env.qb.releaseStalls();
    await slow.catch(() => null);
    const world = await loadWorld();
    const violations = checkBilling(world, env.qb);
    const inv = await env.store.getInvoice(pendingInvoice.id);
    console.log('STRESS[T-stall]', JSON.stringify({ status: inv.status, violations: violations.length, sends: env.qb.counters.sends }));
    assert.deepEqual(violations, []);
    assert.equal(inv.status, 'sent');
  });

  test('T-hammer: 12 simultaneous runBilling workers across 3 due weeks bill every period exactly once', async () => {
    const rng = mulberry32(23);
    const env = quiet(await makeEnv({ rng }));
    const classes = [];
    for (let i = 0; i < 3; i += 1) {
      classes.push(await env.store.createClass({
        value: makeClassValue({
          name: `Hammer ${i}`, startDate: '2026-10-12', endDate: '2026-12-18', capacity: null,
          schedule: { weekdays: [1 + i, 3 + (i % 2)], startTime: '15:00', endTime: '16:00' },
          registrationFeeTier: 'free', pricing: { model: 'per_session', amountCents: 3000 + i * 500 },
          billing: { frequency: i === 0 ? 'per_session' : 'weekly', timing: 'advance' }
        }),
        actor: 'owner:test'
      }));
    }
    for (let f = 0; f < 10; f += 1) {
      for (const cls of classes) {
        const e = await enroll(env, cls.id, `h${f}`, { familyEmail: `fam${f % 4}@example.com`, startDate: '2026-10-12' });
        await env.newEngine().reconcileEnrollmentBilling(e.enrollment.id);
      }
    }
    let invoicesSeen = 0;
    for (const today of ['2026-10-12', '2026-10-19', '2026-10-26']) {
      env.state.today = today;
      await Promise.allSettled(Array.from({ length: 12 }, (_, i) => env.newEngine(`w${i}`).runBilling({ limit: 40 })));
      invoicesSeen = (await db.collection('invoices').get()).size;
    }
    const world = await loadWorld();
    const violations = checkBilling(world, env.qb);
    console.log('STRESS[T-hammer]', JSON.stringify({
      invoices: world.invoices.length, markers: world.markers.length, qbCreated: env.qb.counters.created, violations: violations.length, invoicesSeen
    }));
    assert.ok(world.markers.length > 100, 'the hammer must actually bill many periods');
    assert.deepEqual(violations, []);
  });

  test('T-hol: 26 invoices that keep failing transiently starve every newer invoice of its QuickBooks sync (oldest-first, 25 per pass)', async () => {
    const env = quiet(await makeEnv({ rng: mulberry32(29) }));
    const cls = await env.store.createClass({ value: makeClassValue({ capacity: null }), actor: 'owner:test' });
    env.state.customerOverride = (email) => {
      if (email.startsWith('bad')) throw new QuickbooksError('transient', 'QuickBooks 500 for this payload', { status: 500 });
      return `cust-${email.length}`;
    };
    const mk = async (prefix, i) => {
      const e = await enroll(env, cls.id, `${prefix}${i}`, { familyEmail: `${prefix}${i}@example.com` });
      await env.newEngine().reconcileEnrollmentBilling(e.enrollment.id);
    };
    for (let i = 0; i < 26; i += 1) await mk('bad', i);
    for (let i = 0; i < 5; i += 1) await mk('good', i);
    for (let pass = 0; pass < 4; pass += 1) {
      await env.newEngine('job').processQueue();
      env.lc.advanceMinutes(20);
    }
    const allReg = (await db.collection('invoices').where('kind', '==', 'registration').get()).docs.map((d) => d.data());
    const goodInvoices = allReg.filter((i) => i.familyEmail.startsWith('good'));
    console.log('STRESS[T-hol] registration invoices', allReg.length, 'bad statuses', JSON.stringify(allReg.filter((i) => i.familyEmail.startsWith('bad')).reduce((m, i) => ({ ...m, [i.status]: (m[i.status] || 0) + 1 }), {})));
    const statuses = goodInvoices.map((i) => i.status);
    console.log('STRESS[T-hol]', JSON.stringify({ healthyInvoices: goodInvoices.length, statuses }));
    assert.ok(statuses.every((st) => st === 'sent'), 'healthy invoices were never synced while 26 older invoices kept failing');
  });

  test('T-held-stale: a fee waived after the queue listed a created invoice is still emailed (hold flags are not re-read before send)', async () => {
    const env = quiet(await makeEnv({ rng: mulberry32(31) }));
    const cls = await env.store.createClass({ value: makeClassValue({ capacity: null }), actor: 'owner:test' });
    const e = await enroll(env, cls.id, 'held');
    await env.newEngine().reconcileEnrollmentBilling(e.enrollment.id);
    const invoice = await feeInvoiceFor(env, 'held');
    // QuickBooks creates the invoice, the first email fails: it sits "created".
    env.qb.cfg.sendFail = 1;
    await env.newEngine().syncInvoice(invoice.id);
    env.qb.cfg.sendFail = 0;
    assert.equal((await env.store.getInvoice(invoice.id)).status, 'created');
    env.lc.advanceMinutes(30);

    // The queue lists the created invoices; before it reaches this one, staff waive the fee.
    let waived = false;
    const proxied = {
      ...env.store,
      listInvoicesByStatus: async (statuses) => {
        const list = await env.store.listInvoicesByStatus(statuses);
        if (!waived && statuses.length === 1 && statuses[0] === 'created') {
          waived = true;
          await env.store.waiveRegistrationFee({
            studentId: 'held', familyEmail: e.enrollment.familyEmail, schoolYear: '2026-27', reason: 'hardship', actor: 'owner:staff'
          });
        }
        return list;
      }
    };
    const engine = createBillingEngine({
      store: proxied, quickbooks: env.qb.view('job'), getSettings: async () => env.state.settings, isQuickbooksConnected: async () => true,
      ensureCustomer: async () => 'cust', getItemIds: async () => env.state.itemIds, getToday: () => env.state.today, clock: env.lc.clock, log: () => {}
    });
    await engine.processQueue();
    const after = await env.store.getInvoice(invoice.id);
    const emailed = [...env.qb.log.sends.values()].flat().length;
    console.log('STRESS[T-held-stale]', JSON.stringify({ waived, feeWaivedFlag: after.feeWaived, status: after.status, emailsSent: emailed }));
    assert.ok(waived);
    assert.equal(emailed, 0, 'an invoice for a waived fee was emailed');
  });
}
