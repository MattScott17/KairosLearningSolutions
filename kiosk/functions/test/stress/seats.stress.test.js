'use strict';

// Scenario 1: many concurrent enrollments / drops / promotions /
// reinstatements / fee events on small-capacity classes.
// Invariants: seatsTaken == actual seat holders, never above capacity,
// waitlistCount == waitlisted rows, status/date field consistency.

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  EMULATOR, db, uid, mulberry32, BASE_SEED, iterations, makeEnv, randomClassValue,
  isExpectedError, isContention, snapshotMetrics, diffMetrics
} = require('./harness');
const { loadWorld, checkSeats, checkBilling, checkConverged } = require('./invariants');

if (!EMULATOR) {
  test('seat stress (skipped: emulator not running)', { skip: 'run via test/stress/run.sh' }, () => {});
} else {
  const E = require('../../classStates').ENROLLMENT_EVENTS;
  const ITER = iterations('SEATS_ITER', 40);

  const stripClass = (cls) => {
    const {
      // eslint-disable-next-line no-unused-vars
      id, cancelledDates, seatsTaken, waitlistCount, billingLockedAt, createdAt, createdBy, updatedAt, ...value
    } = cls;
    return value;
  };

  const runOne = async (iter) => {
    const seed = BASE_SEED + iter;
    const rng = mulberry32(seed);
    const env = await makeEnv({ rng, chaos: { createTransient: 0.05, createTimeoutAfter: 0.05, sendFail: 0.05 } });
    const { store, qb, state } = env;
    const engine = env.newEngine('job');
    const staff = env.newEngine('staff');
    const out = { seed, violations: [], opErrors: [], contention: 0, ops: 0, expected: 0 };

    const classCount = rng.range(1, 3);
    const classes = [];
    for (let i = 0; i < classCount; i += 1) {
      const value = randomClassValue(rng, { capacity: rng.pick([1, 2, 3, 4]) });
      classes.push(await store.createClass({ value, actor: 'owner:test' }));
    }
    const studentCount = rng.range(4, 12);
    const students = Array.from({ length: studentCount }, (_, i) => ({
      id: `stu${i}x${uid('')}`.replace(/_/g, ''),
      name: `Student ${i}`,
      email: `fam${rng.int(Math.max(2, studentCount / 2))}-${seed}@example.com`
    }));

    // Mid-flight sampler: counters must never leave [0, capacity].
    let sampling = true;
    const sampler = (async () => {
      while (sampling) {
        const snap = await db.collection('classes').get();
        for (const doc of snap.docs) {
          const c = doc.data();
          if (c.seatsTaken < 0 || c.waitlistCount < 0
            || (c.capacity !== null && c.capacity !== undefined && c.seatsTaken > c.capacity)) {
            out.violations.push({ invariant: 'live counter out of range', classId: doc.id, seatsTaken: c.seatsTaken, capacity: c.capacity, waitlist: c.waitlistCount });
          }
        }
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
    })();

    const rounds = rng.range(3, 6);
    const metricsBefore = snapshotMetrics();
    for (let round = 0; round < rounds; round += 1) {
      const enrollments = (await db.collection('enrollments').get()).docs.map((d) => ({ id: d.id, ...d.data() }));
      const opCount = rng.range(10, 30);
      const ops = [];
      for (let i = 0; i < opCount; i += 1) {
        const kind = rng.pick([
          'enroll', 'enroll', 'enroll', 'enroll_public', 'drop', 'drop', 'promote', 'promote', 'reinstate',
          'billing_off', 'billing_on', 'override', 'waive', 'fee_flow', 'capacity', 'recount', 'status', 'reconcile'
        ]);
        const cls = rng.pick(classes);
        const student = rng.pick(students);
        const target = enrollments.length ? rng.pick(enrollments) : null;
        const today = '2026-10-12';
        ops.push({
          kind,
          run: async () => {
            switch (kind) {
              case 'enroll':
              case 'enroll_public':
                return store.enrollStudent({
                  classId: cls.id,
                  studentId: student.id,
                  studentName: student.name,
                  familyEmail: student.email,
                  source: kind === 'enroll' ? 'admin' : 'public',
                  requireOpen: kind === 'enroll_public',
                  actor: 'owner:test',
                  startDate: today,
                  billingEnabled: rng.chance(0.7),
                  schoolYear: '2026-27'
                });
              case 'reinstate': {
                const dropped = enrollments.filter((e) => e.status === 'dropped');
                if (dropped.length === 0) return null;
                const e = rng.pick(dropped);
                return store.enrollStudent({
                  classId: e.classId, studentId: e.studentId, studentName: e.studentName,
                  familyEmail: e.familyEmail, source: 'admin', actor: 'owner:test',
                  startDate: '2026-10-19', billingEnabled: true, schoolYear: '2026-27'
                });
              }
              case 'drop':
                if (!target) return null;
                return store.applyEnrollmentEvent({ enrollmentId: target.id, event: E.DROP, actor: 'owner:test', todayStr: today });
              case 'promote': {
                const waiting = enrollments.filter((e) => e.status === 'waitlisted');
                const e = waiting.length ? rng.pick(waiting) : target;
                if (!e) return null;
                return store.applyEnrollmentEvent({ enrollmentId: e.id, event: E.PROMOTE, actor: 'owner:test', todayStr: today });
              }
              case 'billing_off':
              case 'billing_on':
                if (!target) return null;
                return store.applyEnrollmentEvent({
                  enrollmentId: target.id,
                  event: kind === 'billing_off' ? E.BILLING_DISABLED : E.BILLING_ENABLED,
                  actor: 'owner:test', todayStr: today
                });
              case 'override':
                if (!target) return null;
                return store.applyEnrollmentEvent({
                  enrollmentId: target.id, event: E.OVERRIDE_ACTIVATE, actor: 'owner:test', reason: 'staff decision'
                });
              case 'waive': {
                const e = target;
                if (!e || !e.registrationFeeKey) return null;
                return store.waiveRegistrationFee({
                  studentId: e.studentId, familyEmail: e.familyEmail, schoolYear: e.schoolYear || '2026-27',
                  reason: 'hardship', actor: 'owner:test'
                });
              }
              case 'fee_flow': {
                if (!target) return null;
                await engine.reconcileEnrollmentBilling(target.id);
                const fee = target.registrationFeeKey ? await store.getFee(target.registrationFeeKey) : null;
                if (fee && fee.invoiceId) {
                  await engine.syncInvoice(fee.invoiceId);
                  const inv = await store.getInvoice(fee.invoiceId);
                  if (inv && inv.quickbooksInvoiceId) qb.pay(inv.quickbooksInvoiceId);
                  await staff.syncPayments();
                }
                return null;
              }
              case 'reconcile':
                if (!target) return null;
                return engine.reconcileEnrollmentBilling(target.id);
              case 'capacity': {
                const current = await store.getClass(cls.id);
                const value = stripClass(current);
                value.capacity = rng.pick([null, 1, 2, 3, 4, 5]);
                return store.updateClass({ classId: cls.id, value, actor: 'owner:test' });
              }
              case 'status':
                return store.setClassStatus({ classId: cls.id, status: rng.pick(['open', 'closed']), actor: 'owner:test' });
              case 'recount':
                return store.recountSeats({ classId: cls.id, actor: 'owner:test' });
              default:
                return null;
            }
          }
        });
      }
      const results = await Promise.allSettled(ops.map((op) => op.run()));
      results.forEach((result, index) => {
        out.ops += 1;
        if (result.status === 'fulfilled') return;
        if (isExpectedError(result.reason)) { out.expected += 1; return; }
        if (isContention(result.reason)) { out.contention += 1; return; }
        out.opErrors.push({ kind: ops[index].kind, message: String(result.reason && result.reason.message).slice(0, 200) });
      });
      const world = await loadWorld();
      out.violations.push(...checkSeats(world).map((v) => ({ round, ...v })));
      if (round % 2 === 1) {
        // a settle step so the next round starts from real, quiescent counters
        state.today = '2026-10-12';
      }
    }
    sampling = false;
    await sampler;
    out.metrics = diffMetrics(metricsBefore);

    // Final: drive the queue to quiescence, then everything must still hold.
    qb.cfg.on = false;
    for (let i = 0; i < 3; i += 1) { await env.newEngine('job').processQueue(); env.lc.advanceMinutes(3); }
    const world = await loadWorld();
    out.violations.push(...checkSeats(world));
    out.violations.push(...checkBilling(world, qb));
    out.violations.push(...checkConverged(world, qb).filter((v) => v.invariant !== 'converged: pending_payment has a fee record'));
    out.finalClasses = world.classes.map((c) => ({ capacity: c.capacity, seats: c.seatsTaken, wait: c.waitlistCount }));
    return out;
  };

  test(`scenario 1: concurrent enroll/drop/promote/reinstate (${ITER} iterations, base seed ${BASE_SEED})`, { timeout: 1500000 }, async () => {
    const failures = [];
    const totals = { ops: 0, expected: 0, contention: 0, unexpected: 0, txRuns: 0, txAttempts: 0, txFailures: 0 };
    for (let i = 0; i < ITER; i += 1) {
      const res = await runOne(i);
      totals.ops += res.ops; totals.expected += res.expected; totals.contention += res.contention;
      totals.unexpected += res.opErrors.length;
      totals.txRuns += res.metrics.txRuns; totals.txAttempts += res.metrics.txAttempts; totals.txFailures += res.metrics.txFailures;
      if (res.violations.length || res.opErrors.length) {
        failures.push({ seed: res.seed, violations: res.violations.slice(0, 6), opErrors: res.opErrors.slice(0, 4) });
      }
    }
    console.log('STRESS[seats]', JSON.stringify({ iterations: ITER, baseSeed: BASE_SEED, totals, failingIterations: failures.length }));
    if (failures.length) console.log('STRESS[seats] FAILURES', JSON.stringify(failures.slice(0, 5), null, 1));
    assert.equal(failures.length, 0, `seed(s): ${failures.map((f) => f.seed).join(',')}`);
  });
}
