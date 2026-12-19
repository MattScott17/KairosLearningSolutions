'use strict';

// Scenario 2: concurrent runBilling / processQueue / syncInvoice /
// syncPayments / retry / resend from several "workers" against a chaotic
// fake QuickBooks (transient failures, validation faults, timeouts after the
// create succeeded, replayed request ids, stalled workers whose claim
// expires, send failures/timeouts, customer pays/voids/deletes).

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  EMULATOR, db, uid, mulberry32, BASE_SEED, iterations, makeEnv, randomClassValue,
  isExpectedError, isContention, snapshotMetrics, diffMetrics
} = require('./harness');
const { loadWorld, checkBilling, checkConverged, checkSeats } = require('./invariants');

if (!EMULATOR) {
  test('billing stress (skipped: emulator not running)', { skip: 'run via test/stress/run.sh' }, () => {});
} else {
  const ITER = iterations('BILLING_ITER', 30);

  const buildWorld = async (env, rng) => {
    const { store } = env;
    const classes = [];
    const classCount = rng.range(2, 5);
    for (let i = 0; i < classCount; i += 1) {
      classes.push(await store.createClass({
        value: randomClassValue(rng, { capacity: rng.pick([null, 40]) }), actor: 'owner:test'
      }));
    }
    const families = rng.range(4, 10);
    const enrollments = [];
    for (let f = 0; f < families; f += 1) {
      const email = `fam${f}-${uid('')}@example.com`.replace(/_/g, '');
      const kids = rng.range(1, 3);
      for (let k = 0; k < kids; k += 1) {
        const studentId = `stu${f}k${k}${uid('')}`.replace(/_/g, '');
        const enrolledIn = rng.shuffle(classes).slice(0, rng.range(1, Math.min(2, classes.length)));
        for (const cls of enrolledIn) {
          const res = await store.enrollStudent({
            classId: cls.id, studentId, studentName: `Kid ${f}-${k}`, familyEmail: email, source: 'admin',
            actor: 'owner:test', startDate: cls.startDate > '2026-10-12' ? cls.startDate : '2026-10-12',
            billingEnabled: true, schoolYear: '2026-27'
          });
          enrollments.push(res.enrollment);
        }
      }
    }
    return { classes, enrollments };
  };

  const listInvoices = async (filter = () => true) => (await db.collection('invoices').get()).docs
    .map((d) => ({ id: d.id, ...d.data() })).filter(filter);

  const runOne = async (iter) => {
    const seed = BASE_SEED + 1000 + iter;
    const rng = mulberry32(seed);
    const env = await makeEnv({
      rng,
      chaos: {
        stall: rng.pick([0, 0.03, 0.08]),
        skew: rng.pick([0, 0, 0.05]),
        createTransient: rng.pick([0.05, 0.15, 0.3]),
        createTimeoutAfter: rng.pick([0.05, 0.15, 0.3]),
        createValidation: rng.pick([0, 0.03, 0.08])
      }
    });
    const { qb, state, lc } = env;
    const out = {
      seed, violations: [], unexpected: [], expectedErrors: {}, contention: 0, ops: 0, created: 0
    };
    await buildWorld(env, rng);

    const noteError = (kind, error) => {
      if (isContention(error)) { out.contention += 1; return; }
      if (isExpectedError(error)) {
        const key = `${kind}:${error.code || error.name}:${String(error.message).slice(0, 60)}`;
        out.expectedErrors[key] = (out.expectedErrors[key] || 0) + 1;
        return;
      }
      out.unexpected.push({ kind, message: String(error && error.message).slice(0, 200), stack: String(error && error.stack).split('\n').slice(0, 3).join(' | ') });
    };

    const metricsBefore = snapshotMetrics();
    const rounds = rng.range(4, 8);
    for (let round = 0; round < rounds; round += 1) {
      if (rng.chance(0.7)) {
        const [y, m, d] = state.today.split('-').map(Number);
        const next = new Date(Date.UTC(y, m - 1, d + rng.range(1, 9)));
        state.today = next.toISOString().slice(0, 10);
      }
      lc.advanceMinutes(rng.pick([0, 1, 5, 20, 200]));

      const invoices = await listInvoices();
      // Families pay most registration fees so tuition actually flows.
      for (const inv of invoices) {
        if (inv.kind === 'registration' && inv.quickbooksInvoiceId && rng.chance(0.6)) qb.pay(inv.quickbooksInvoiceId);
      }
      const qbIds = [...qb.invoices.keys()];
      const workers = rng.range(3, 9);
      const tasks = [];
      for (let w = 0; w < workers; w += 1) {
        const kind = rng.pick([
          'runBilling', 'runBilling', 'processQueue', 'processQueue', 'syncPayments',
          'syncInvoice', 'syncInvoice', 'retry', 'resend', 'pay', 'void', 'remove'
        ]);
        const engineTag = (kind === 'retry' || kind === 'resend') ? 'staff' : `job${w}`;
        const engine = env.newEngine(engineTag);
        tasks.push({
          kind,
          run: async () => {
            switch (kind) {
              case 'runBilling': {
                const r = await engine.runBilling({ limit: rng.pick([1, 3, 10, 40]), actor: `job:w${w}` });
                out.created += r.created;
                return r;
              }
              case 'processQueue': return engine.processQueue({ actor: `job:q${w}` });
              case 'syncPayments': return engine.syncPayments({ actor: `job:p${w}` });
              case 'syncInvoice': {
                const pool = invoices.filter((i) => ['pending', 'syncing', 'failed'].includes(i.status));
                if (!pool.length) return null;
                return engine.syncInvoice(rng.pick(pool).id, { actor: `job:s${w}` });
              }
              case 'retry': {
                const pool = invoices.filter((i) => i.status === 'failed');
                if (!pool.length) return null;
                return engine.retryInvoice(rng.pick(pool).id, { actor: 'staff:test' });
              }
              case 'resend': {
                const pool = invoices.filter((i) => i.quickbooksInvoiceId);
                if (!pool.length) return null;
                return engine.resendInvoice(rng.pick(pool).id, { actor: 'staff:test' });
              }
              case 'pay':
                if (qbIds.length) qb.pay(rng.pick(qbIds));
                return null;
              case 'void':
                if (qbIds.length && rng.chance(0.3)) qb.voidInvoice(rng.pick(qbIds));
                return null;
              case 'remove':
                if (qbIds.length && rng.chance(0.2)) qb.remove(rng.pick(qbIds));
                return null;
              default: return null;
            }
          }
        });
      }

      // A stalled worker: wait, let the claim TTL pass, then release it.
      let roundDone = false;
      const releaser = (async () => {
        while (!roundDone) {
          await new Promise((resolve) => setTimeout(resolve, 15));
          if (qb.pendingStalls() > 0) {
            lc.advanceMinutes(rng.pick([1, 3, 10]));
            qb.releaseStalls();
          }
        }
      })();
      const results = await Promise.allSettled(tasks.map((t) => t.run()));
      roundDone = true;
      await releaser;
      qb.releaseStalls();
      results.forEach((r, i) => {
        out.ops += 1;
        if (r.status === 'rejected') noteError(tasks[i].kind, r.reason);
      });

      const world = await loadWorld();
      out.violations.push(...checkBilling(world, qb).map((v) => ({ round, ...v })));
      out.violations.push(...checkSeats(world).map((v) => ({ round, ...v })));
    }
    out.metrics = diffMetrics(metricsBefore);

    // Quiesce: chaos off, claims expire, staff retry everything failed.
    qb.cfg.on = false;
    qb.releaseStalls();
    lc.advanceMinutes(10);
    // customers pay what is open so tuition keeps flowing through fee settlement
    for (let pass = 0; pass < 3; pass += 1) {
      for (const inv of (await listInvoices((i) => i.status === 'failed'))) {
        try { await env.newEngine('staff').retryInvoice(inv.id, { actor: 'staff:test' }); } catch (e) { noteError('final-retry', e); }
      }
      try { await env.newEngine('job').processQueue(); } catch (e) { noteError('final-queue', e); }
      try { await env.newEngine('job').runBilling({ limit: 200 }); } catch (e) { noteError('final-run', e); }
      lc.advanceMinutes(20);
    }
    for (let pass = 0; pass < 2; pass += 1) {
      try { await env.newEngine('job').processQueue(); } catch (e) { noteError('final-queue', e); }
      lc.advanceMinutes(20);
    }
    const world = await loadWorld();
    out.violations.push(...checkBilling(world, qb));
    // validation chaos can leave a few invoices terminally failed: allowed.
    out.violations.push(...checkConverged(world, qb, { allowFailed: true }));
    out.counts = {
      invoices: world.invoices.length,
      byStatus: world.invoices.reduce((m, i) => ({ ...m, [i.status]: (m[i.status] || 0) + 1 }), {}),
      qbCreated: qb.counters.created,
      qbReplays: qb.counters.replays,
      autoSends: qb.counters.autoSends,
      staffSends: qb.counters.staffSends
    };
    return out;
  };

  test(`scenario 2: billing/queue/sync workers vs chaos QuickBooks (${ITER} iterations, base seed ${BASE_SEED + 1000})`, { timeout: 3000000 }, async () => {
    const failures = [];
    const agg = {
      ops: 0, created: 0, contention: 0, unexpected: 0, qbCreated: 0, qbReplays: 0, invoices: 0, txRuns: 0, txAttempts: 0, txFailures: 0
    };
    const errorKinds = {};
    const byInvariant = {};
    for (let i = 0; i < ITER; i += 1) {
      const res = await runOne(i);
      agg.ops += res.ops; agg.created += res.created; agg.contention += res.contention;
      agg.unexpected += res.unexpected.length;
      agg.qbCreated += res.counts.qbCreated; agg.qbReplays += res.counts.qbReplays; agg.invoices += res.counts.invoices;
      agg.txRuns += res.metrics.txRuns; agg.txAttempts += res.metrics.txAttempts; agg.txFailures += res.metrics.txFailures;
      for (const [k, v] of Object.entries(res.expectedErrors)) errorKinds[k] = (errorKinds[k] || 0) + v;
      for (const v of res.violations) byInvariant[v.invariant] = (byInvariant[v.invariant] || 0) + 1;
      if (res.violations.length || res.unexpected.length) {
        failures.push({ seed: res.seed, violations: res.violations.slice(0, 4), unexpected: res.unexpected.slice(0, 3) });
      }
    }
    console.log('STRESS[billing]', JSON.stringify({
      iterations: ITER, baseSeed: BASE_SEED + 1000, agg, byInvariant, expectedErrorKinds: errorKinds, failingIterations: failures.length
    }));
    if (failures.length) console.log('STRESS[billing] FAILURES', JSON.stringify(failures.slice(0, 6), null, 1));
    assert.equal(failures.length, 0, `seed(s): ${failures.map((f) => f.seed).join(',')}`);
  });
}
