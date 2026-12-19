'use strict';

// Scenario 4: load. ~300 families / ~600 enrollments. Measures wall time and
// Firestore operations for runBilling and processQueue against the 300s
// queue-job timeout (240s internal deadline) and the 540s daily-job timeout
// (480s internal deadline). QuickBooks is the in-memory fake with zero
// latency, so the call counts are reported for extrapolation.

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  EMULATOR, db, mulberry32, BASE_SEED, iterations, makeEnv, snapshotMetrics, diffMetrics, clearDatabase, uid
} = require('./harness');
const { loadWorld, checkBilling, checkSeats } = require('./invariants');

if (!EMULATOR) {
  test('load stress (skipped: emulator not running)', { skip: 'run via test/stress/run.sh' }, () => {});
} else {
  const FAMILIES = iterations('LOAD_FAMILIES', 300);

  const classValues = (rng) => {
    const base = (name, weekdays, pricing, billing, extra = {}) => ({
      name,
      description: '',
      subject: '',
      gradeMin: null,
      gradeMax: null,
      instructorId: null,
      roomId: null,
      schedule: { weekdays, startTime: '15:00', endTime: '16:00' },
      startDate: '2026-09-14',
      endDate: '2027-01-29',
      capacity: null,
      status: 'open',
      term: null,
      registrationFeeTier: null,
      pricing,
      billing,
      ...extra
    });
    return [
      base('Writing weekly', [2, 4], { model: 'per_session', amountCents: 4000 }, { frequency: 'weekly', timing: 'advance' }),
      base('Math biweekly', [1, 3], { model: 'per_session', amountCents: 3500 }, { frequency: 'biweekly', timing: 'advance' }),
      base('Art per session', [5], { model: 'per_session', amountCents: 2500 }, { frequency: 'per_session', timing: 'advance' }),
      base('Science monthly', [2], { model: 'monthly', amountCents: 12000 }, { frequency: 'monthly', timing: 'arrears' }),
      base('Robotics flat', [3], { model: 'flat', amountCents: 25000 }, { frequency: 'once', timing: 'advance' }),
      base('Chess weekly arrears', [4], { model: 'per_session', amountCents: 3000 }, { frequency: 'weekly', timing: 'arrears' }),
      base('Latin monthly adv', [1, 4], { model: 'monthly', amountCents: 9000 }, { frequency: 'monthly', timing: 'advance' }),
      base('Music weekly', [3, 5], { model: 'per_session', amountCents: 5000 }, { frequency: 'weekly', timing: 'advance', }, { registrationFeeTier: 'extended' }),
      base('Free club', [2], { model: 'per_session', amountCents: 1500 }, { frequency: 'weekly', timing: 'advance' }, { registrationFeeTier: 'free' }),
      base('Coding biweekly', [2, 4], { model: 'per_session', amountCents: 4500 }, { frequency: 'biweekly', timing: 'arrears' })
    ].map((v) => ({ ...v, _rng: rng.float() }));
  };

  const commitInBatches = async (writes) => {
    for (let i = 0; i < writes.length; i += 400) {
      const batch = db.batch();
      for (const [ref, data] of writes.slice(i, i + 400)) batch.set(ref, data);
      await batch.commit();
    }
  };

  const seed = async (env, rng, { familyCount, awaitingFeeFamilies }) => {
    const now = '2026-10-12T14:00:00.000Z';
    const writes = [];
    const classes = [];
    for (const value of classValues(rng)) {
      const { _rng, ...v } = value;
      const ref = db.collection('classes').doc();
      writes.push([ref, {
        ...v, cancelledDates: [], seatsTaken: 0, waitlistCount: 0, billingLockedAt: null, createdAt: now, createdBy: 'seed', updatedAt: now
      }]);
      classes.push({ id: ref.id, name: v.name });
    }
    let enrollmentCount = 0;
    const classSeats = new Map(classes.map((c) => [c.id, 0]));
    for (let f = 0; f < familyCount; f += 1) {
      const email = `family${f}@load.test`;
      const awaiting = f >= familyCount - awaitingFeeFamilies;
      const kids = rng.pick([1, 2, 2, 3]);
      for (let k = 0; k < kids; k += 1) {
        const studentId = `s${f}k${k}`;
        const feeKey = `${studentId}__2026-27`;
        const myClasses = rng.shuffle(classes).slice(0, rng.pick([1, 1, 2]));
        if (!awaiting) {
          writes.push([db.collection('registrationFees').doc(feeKey), {
            studentId, familyEmail: email, schoolYear: '2026-27', tierId: 'standard', status: 'paid', invoiceId: null,
            waivedReason: null, createdAt: now, paidAt: now
          }]);
        }
        for (const cls of myClasses) {
          const id = `${cls.id}__${studentId}`;
          classSeats.set(cls.id, classSeats.get(cls.id) + 1);
          enrollmentCount += 1;
          writes.push([db.collection('enrollments').doc(id), {
            classId: cls.id, className: cls.name, studentId, studentName: `Student ${f}-${k}`, source: 'admin',
            activatedReason: null, staffNotifiedAt: now, createdAt: now, createdBy: 'seed',
            familyEmail: email, contactName: `Family ${f}`, status: awaiting ? 'pending_payment' : 'active',
            startDate: '2026-09-14', gaps: [], droppedOn: null, billingEnabled: true, billingSettledAt: null,
            registrationFeeKey: feeKey, schoolYear: '2026-27', waitlistedSince: null, billingFrom: null, billingOffAt: null,
            statusChangedAt: now
          }]);
        }
      }
    }
    for (const cls of classes) {
      const entry = writes.find(([ref]) => ref.id === cls.id);
      entry[1].seatsTaken = classSeats.get(cls.id);
    }
    await commitInBatches(writes);
    return { enrollmentCount, classes };
  };

  const timed = async (label, fn, sink) => {
    const before = snapshotMetrics();
    const t0 = Date.now();
    const result = await fn();
    const ms = Date.now() - t0;
    const delta = diffMetrics(before);
    sink.push({ label, ms, ...delta });
    return { result, ms, delta };
  };

  test(`scenario 4: load (${FAMILIES} families)`, { timeout: 3000000 }, async () => {
    const rng = mulberry32(BASE_SEED + 3000);
    const env = await makeEnv({ rng, chaos: {}, logicalClock: false });
    env.qb.cfg.on = false;
    env.state.today = '2026-10-12';
    const awaitingFeeFamilies = Math.round(FAMILIES / 6);
    const timings = [];
    const { enrollmentCount } = await seed(env, rng, { familyCount: FAMILIES, awaitingFeeFamilies });
    const engineFor = () => env.newEngine('job');

    // 1. Dry run (the "Preview" button) over the whole studio.
    const dry = await timed('runBilling dryRun limit=10000', () => engineFor().runBilling({ dryRun: true, limit: 10000 }), timings);

    // 2. Real daily runs exactly as the job calls them (limit 200).
    let totalCreated = 0;
    let runs = 0;
    for (;;) {
      runs += 1;
      const r = await timed(`runBilling #${runs} (limit 200, deadline 480s)`, () => engineFor().runBilling({
        actor: 'job:daily', limit: 200, deadlineMs: Date.now() + 480000
      }), timings);
      totalCreated += r.result.created;
      if (r.result.remaining === 0 || r.result.created === 0 || runs >= 6) {
        if (r.result.remaining > 0) console.log('STRESS[load] note: runs ended with remaining', r.result.remaining);
        break;
      }
    }
    const afterRuns = await loadWorld();

    // 3. The 15-minute queue with a fee backlog: awaiting-fee enrollments to
    //    reconcile + invoices to sync + payments to check.
    const queue1 = await timed('processQueue #1 (fee backlog)', () => engineFor().processQueue({ deadlineMs: Date.now() + 240000 }), timings);

    // 4. Families pay half of everything open, then the queue + payments.
    let paidCount = 0;
    for (const q of env.qb.invoices.values()) {
      if (paidCount % 2 === 0) env.qb.pay(q.id);
      paidCount += 1;
    }
    const queue2 = await timed('processQueue #2 (half paid)', () => engineFor().processQueue({ deadlineMs: Date.now() + 240000 }), timings);
    const pay = await timed('syncPayments alone', () => engineFor().syncPayments({ deadlineMs: Date.now() + 240000 }), timings);

    // 5. Queue under a QuickBooks outage with many pending invoices.
    env.qb.cfg.on = true;
    env.qb.cfg.createTransient = 1;
    await engineFor().runBilling({ actor: 'job:daily', limit: 200 });
    env.qb.cfg.createTransient = 0;
    env.qb.cfg.on = false;
    const pendingBefore = (await db.collection('invoices').where('status', '==', 'pending').get()).size;
    const queue3 = await timed('processQueue #3 (backlog of pending invoices)', () => engineFor().processQueue({ deadlineMs: Date.now() + 240000 }), timings);

    const world = await loadWorld();
    // Seeded paid fees have no invoice (they were not created through the flow).
    const violations = [
      ...checkBilling(world, env.qb), ...checkSeats(world)
    ].filter((v) => v.invariant !== 'paid fee has paid invoice');

    const rows = timings.map((t) => ({
      label: t.label,
      ms: t.ms,
      docReads: t.docReads,
      queryGets: t.queryGets,
      docGets: t.docGets,
      txGets: t.txGets,
      txRuns: t.txRuns,
      txAttempts: t.txAttempts,
      writes: t.writes,
      // begin + commit per attempt, plus every get: a rough round-trip count
      roundTrips: t.queryGets + t.docGets + t.txGets + 2 * t.txAttempts
    }));
    const qbCounters = env.qb.counters;
    console.log('STRESS[load]', JSON.stringify({
      families: FAMILIES, enrollments: enrollmentCount, awaitingFeeFamilies, invoicesTotal: world.invoices.length,
      totalCreatedByRuns: totalCreated, runs, pendingBeforeQueue3: pendingBefore,
      dryRunInvoices: dry.result.invoices.length, dryRunBlocked: dry.result.blocked.length,
      queue1: queue1.result, queue2: { ...queue2.result, payments: queue2.result.payments }, queue3: queue3.result,
      syncPayments: pay.result,
      qbCalls: qbCounters, afterRunsStatus: afterRuns.invoices.reduce((m, i) => ({ ...m, [i.status]: (m[i.status] || 0) + 1 }), {}),
      timings: rows, violations: violations.slice(0, 5)
    }, null, 1));
    assert.equal(violations.length, 0);
    await clearDatabase();
    void uid;
  });
}
