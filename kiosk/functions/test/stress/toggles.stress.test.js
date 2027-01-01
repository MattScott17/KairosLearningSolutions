'use strict';

// Scenario 3: toggling billing on/off (per student and studio-wide), waiving
// fees, dropping/reinstating, cancelling sessions, rebilling voids and
// staff-overriding enrollments WHILE billing runs, the queue and payment
// sync execute against the chaotic QuickBooks.

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  EMULATOR, db, mulberry32, BASE_SEED, iterations, makeEnv, isExpectedError, isContention, snapshotMetrics, diffMetrics,
  addDaysStr
} = require('./harness');
const { loadWorld, checkBilling, checkConverged, checkSeats } = require('./invariants');
const { buildBillingWorld } = require('./world');

if (!EMULATOR) {
  test('toggle stress (skipped: emulator not running)', { skip: 'run via test/stress/run.sh' }, () => {});
} else {
  const E = require('../../classStates').ENROLLMENT_EVENTS;
  const billing = require('../../classBilling');
  const ITER = iterations('TOGGLES_ITER', 30);

  // When the database really saved something. Our own stamps are taken a moment
  // before the save, so two at once can carry them in the wrong order.
  const savedAt = (doc) => {
    const time = doc.createTime;
    return time.seconds * 1e6 + Math.floor(time.nanoseconds / 1000);
  };
  const billedTimes = async () => new Map((await db.collectionGroup('billedPeriods').get()).docs
    .map((doc) => [`${doc.ref.parent.parent.id}|${doc.id}`, savedAt(doc)]));

  // Billing must never be recorded for an enrollment while its own billing
  // switch is off: the marker was saved inside an off interval.
  const checkBilledWhileOff = async (world) => {
    const out = [];
    const snap = await db.collection('classAuditEvents').get();
    const events = snap.docs.map((d) => ({ ...d.data(), at: savedAt(d) })).filter((e) => e.enrollmentId);
    const billed = await billedTimes();
    const byEnrollment = new Map();
    for (const e of events) {
      if (!byEnrollment.has(e.enrollmentId)) byEnrollment.set(e.enrollmentId, []);
      byEnrollment.get(e.enrollmentId).push(e);
    }
    for (const [enrollmentId, list] of byEnrollment.entries()) {
      list.sort((a, b) => a.at - b.at);
      const intervals = [];
      let offSince = null;
      for (const e of list) {
        if (e.type === 'enrolled' && e.detail && e.detail.billingEnabled === false) offSince = e.at;
        if (e.type === 'billing_toggled' && e.detail) {
          if (e.detail.event === E.BILLING_DISABLED && offSince === null) offSince = e.at;
          if (e.detail.event === E.BILLING_ENABLED && offSince !== null) {
            intervals.push([offSince, e.at]);
            offSince = null;
          }
        }
      }
      if (offSince !== null) intervals.push([offSince, Infinity]);
      for (const marker of world.markers.filter((m) => m.enrollmentId === enrollmentId)) {
        const hit = intervals.find(([from, to]) => billed.get(`${enrollmentId}|${marker.periodKey}`) > from && billed.get(`${enrollmentId}|${marker.periodKey}`) < to);
        if (hit) {
          out.push({
            invariant: 'nothing billed while the student\'s billing is off', enrollmentId, periodKey: marker.periodKey, billedAt: marker.billedAt, off: hit
          });
        }
      }
    }
    return out;
  };

  // A session cancelled after its period was invoiced would leave the family
  // billed for a class that did not meet. setSessionCancelled refuses that,
  // except for a flat price, which does not depend on how many classes meet.
  const checkCancelledAfterBilled = async (world) => {
    const out = [];
    const snap = await db.collection('classAuditEvents').where('type', '==', 'session_cancelled').get();
    const events = snap.docs.map((d) => ({ ...d.data(), at: savedAt(d) })).sort((a, b) => a.at - b.at);
    const billed = await billedTimes();
    const last = new Map();
    for (const e of events) last.set(`${e.classId}|${e.detail.date}`, e);
    const invoiceById = new Map(world.invoices.map((i) => [i.id, i]));
    for (const [key, e] of last.entries()) {
      if (!e.detail.cancelled) continue;
      const cls = world.classes.find((c) => c.id === e.classId);
      if (!cls || cls.pricing.model === 'flat') continue;
      const periodKey = billing.getPeriodKeyForDate(cls, e.detail.date);
      if (!periodKey) continue;
      for (const m of world.markers) {
        const inv = invoiceById.get(m.invoiceId);
        const enrollment = world.enrollments.find((en) => en.id === m.enrollmentId);
        if (!enrollment || enrollment.classId !== e.classId || m.periodKey !== periodKey) continue;
        if (inv && inv.status === 'void' && inv.rebilledAt) continue;
        if (billed.get(`${m.enrollmentId}|${m.periodKey}`) < e.at) {
          out.push({
            invariant: 'no session cancelled after its period was invoiced', key, billedAt: m.billedAt, cancelledAt: e.at, invoiceId: m.invoiceId
          });
        }
      }
    }
    return out;
  };

  const listInvoices = async () => (await db.collection('invoices').get()).docs.map((d) => ({ id: d.id, ...d.data() }));

  const runOne = async (iter) => {
    const seed = BASE_SEED + 2000 + iter;
    const rng = mulberry32(seed);
    const env = await makeEnv({
      rng,
      chaos: {
        stall: rng.pick([0, 0.04]),
        createTransient: rng.pick([0.05, 0.2]),
        createTimeoutAfter: rng.pick([0.1, 0.3]),
        createValidation: rng.pick([0, 0.04])
      }
    });
    const { qb, state, lc, store } = env;
    const out = {
      seed, violations: [], unexpected: [], expectedErrors: {}, contention: 0, ops: 0
    };
    const world0 = await buildBillingWorld(env, rng);
    const { classes, students } = world0;

    const noteError = (kind, error) => {
      if (isContention(error)) { out.contention += 1; return; }
      if (isExpectedError(error)) {
        const key = `${kind}:${error.code || error.name}`;
        out.expectedErrors[key] = (out.expectedErrors[key] || 0) + 1;
        return;
      }
      out.unexpected.push({ kind, message: String(error && error.message).slice(0, 200), stack: String(error && error.stack).split('\n').slice(0, 4).join(' | ') });
    };

    const metricsBefore = snapshotMetrics();
    const rounds = rng.range(5, 9);
    for (let round = 0; round < rounds; round += 1) {
      if (rng.chance(0.6)) state.today = addDaysStr(state.today, rng.range(1, 8));
      lc.advanceMinutes(rng.pick([0, 1, 20, 200]));

      const [enrollSnap, invoices] = [(await db.collection('enrollments').get()).docs.map((d) => ({ id: d.id, ...d.data() })), await listInvoices()];
      for (const inv of invoices) {
        if (inv.kind === 'registration' && inv.quickbooksInvoiceId && rng.chance(0.4)) qb.pay(inv.quickbooksInvoiceId);
      }
      const qbIds = [...qb.invoices.keys()];
      const tasks = [];
      const count = rng.range(6, 16);
      for (let w = 0; w < count; w += 1) {
        const kind = rng.pick([
          'runBilling', 'runBilling', 'processQueue', 'processQueue', 'syncPayments', 'syncInvoice',
          'billing_off', 'billing_off', 'billing_on', 'billing_on', 'studio_toggle',
          'waive', 'waive', 'override', 'drop', 'reinstate', 'cancel_session', 'uncancel_session',
          'rebill', 'ack_void', 'release_fee', 'add_class', 'retry', 'resend', 'pay', 'void'
        ]);
        const target = enrollSnap.length ? rng.pick(enrollSnap) : null;
        const engine = env.newEngine(kind === 'retry' || kind === 'resend' ? 'staff' : `job${w}`);
        tasks.push({
          kind,
          run: async () => {
            const today = state.today;
            switch (kind) {
              case 'runBilling': return engine.runBilling({ limit: rng.pick([2, 10, 40]), actor: `job:r${w}` });
              case 'processQueue': return engine.processQueue({ actor: `job:q${w}` });
              case 'syncPayments': return engine.syncPayments({ actor: `job:p${w}` });
              case 'syncInvoice': {
                const pool = invoices.filter((i) => ['pending', 'syncing', 'failed'].includes(i.status));
                return pool.length ? engine.syncInvoice(rng.pick(pool).id, { actor: `job:s${w}` }) : null;
              }
              case 'billing_off':
              case 'billing_on':
                if (!target) return null;
                return store.applyEnrollmentEvent({
                  enrollmentId: target.id, event: kind === 'billing_off' ? E.BILLING_DISABLED : E.BILLING_ENABLED,
                  actor: 'owner:test', todayStr: today
                });
              case 'studio_toggle': {
                state.settings = { ...state.settings, classBillingEnabled: false };
                await new Promise((resolve) => setTimeout(resolve, rng.int(10)));
                state.settings = { ...state.settings, classBillingEnabled: true };
                return null;
              }
              case 'waive':
                if (!target) return null;
                return store.waiveRegistrationFee({
                  studentId: target.studentId, familyEmail: target.familyEmail, schoolYear: '2026-27',
                  reason: 'hardship', actor: 'owner:test'
                });
              case 'override':
                if (!target) return null;
                return store.applyEnrollmentEvent({
                  enrollmentId: target.id, event: E.OVERRIDE_ACTIVATE, actor: 'owner:test', reason: 'staff decision'
                });
              case 'drop':
                if (!target) return null;
                return store.applyEnrollmentEvent({ enrollmentId: target.id, event: E.DROP, actor: 'owner:test', todayStr: today });
              case 'reinstate': {
                const dropped = enrollSnap.filter((e) => e.status === 'dropped');
                if (!dropped.length) return null;
                const e = rng.pick(dropped);
                return store.enrollStudent({
                  classId: e.classId, studentId: e.studentId, studentName: e.studentName, familyEmail: e.familyEmail,
                  source: 'admin', actor: 'owner:test', startDate: addDaysStr(today, rng.range(1, 10)),
                  billingEnabled: true, schoolYear: '2026-27'
                });
              }
              case 'cancel_session':
              case 'uncancel_session': {
                const cls = rng.pick(classes);
                const sessions = billing.getScheduledSessions({ ...cls, cancelledDates: [] });
                if (!sessions.length) return null;
                return store.setSessionCancelled({
                  classId: cls.id, date: rng.pick(sessions), cancelled: kind === 'cancel_session', actor: 'owner:test'
                });
              }
              case 'rebill': {
                const pool = invoices.filter((i) => i.status === 'void' && i.kind === 'tuition');
                return pool.length ? store.rebillVoidedInvoice({ invoiceId: rng.pick(pool).id, actor: 'owner:test' }) : null;
              }
              case 'ack_void': {
                const pool = invoices.filter((i) => i.status === 'void' && i.kind === 'tuition');
                return pool.length ? store.acknowledgeVoidedInvoice({ invoiceId: rng.pick(pool).id, actor: 'owner:test' }) : null;
              }
              case 'release_fee': {
                const fees = (await db.collection('registrationFees').get()).docs.filter((d) => d.data().status === 'void');
                return fees.length ? store.releaseVoidedFee({ feeKey: rng.pick(fees).id, actor: 'owner:test' }) : null;
              }
              case 'add_class': {
                const s = rng.pick(students);
                const cls = rng.pick(classes);
                const r = await store.enrollStudent({
                  classId: cls.id, studentId: s.id, studentName: s.name, familyEmail: s.email, source: 'admin',
                  actor: 'owner:test', startDate: today, billingEnabled: true, schoolYear: '2026-27'
                });
                return engine.reconcileEnrollmentBilling(r.enrollment.id);
              }
              case 'retry': {
                const pool = invoices.filter((i) => i.status === 'failed');
                return pool.length ? engine.retryInvoice(rng.pick(pool).id, { actor: 'staff:test' }) : null;
              }
              case 'resend': {
                const pool = invoices.filter((i) => i.quickbooksInvoiceId);
                return pool.length ? engine.resendInvoice(rng.pick(pool).id, { actor: 'staff:test' }) : null;
              }
              case 'pay':
                if (qbIds.length) qb.pay(rng.pick(qbIds));
                return null;
              case 'void':
                if (qbIds.length && rng.chance(0.4)) qb.voidInvoice(rng.pick(qbIds));
                return null;
              default: return null;
            }
          }
        });
      }

      let roundDone = false;
      const releaser = (async () => {
        while (!roundDone) {
          await new Promise((resolve) => setTimeout(resolve, 15));
          if (qb.pendingStalls() > 0) { lc.advanceMinutes(rng.pick([1, 3, 10])); qb.releaseStalls(); }
        }
      })();
      const results = await Promise.allSettled(tasks.map((t) => t.run()));
      roundDone = true;
      await releaser;
      qb.releaseStalls();
      state.settings = { ...state.settings, classBillingEnabled: true };
      results.forEach((r, i) => {
        out.ops += 1;
        if (r.status === 'rejected') noteError(tasks[i].kind, r.reason);
      });

      const world = await loadWorld();
      out.violations.push(...checkBilling(world, qb).map((v) => ({ round, ...v })));
      out.violations.push(...checkSeats(world).map((v) => ({ round, ...v })));
      out.violations.push(...(await checkBilledWhileOff(world)).map((v) => ({ round, ...v })));
      out.violations.push(...(await checkCancelledAfterBilled(world)).map((v) => ({ round, ...v })));
    }
    out.metrics = diffMetrics(metricsBefore);

    qb.cfg.on = false;
    qb.releaseStalls();
    lc.advanceMinutes(10);
    for (let pass = 0; pass < 4; pass += 1) {
      for (const inv of (await listInvoices()).filter((i) => i.status === 'failed')) {
        try { await env.newEngine('staff').retryInvoice(inv.id, { actor: 'staff:test' }); } catch (e) { noteError('final-retry', e); }
      }
      try { await env.newEngine('job').processQueue(); } catch (e) { noteError('final-queue', e); }
      try { await env.newEngine('job').runBilling({ limit: 200 }); } catch (e) { noteError('final-run', e); }
      lc.advanceMinutes(20);
    }
    const world = await loadWorld();
    out.violations.push(...checkBilling(world, qb));
    out.violations.push(...checkSeats(world));
    out.violations.push(...(await checkBilledWhileOff(world)));
    out.violations.push(...checkConverged(world, qb, { allowFailed: true }));
    out.counts = {
      invoices: world.invoices.length, qbCreated: qb.counters.created, qbReplays: qb.counters.replays
    };
    return out;
  };

  test(`scenario 3: toggles/waives/drops during runs (${ITER} iterations, base seed ${BASE_SEED + 2000})`, { timeout: 3000000 }, async () => {
    const failures = [];
    const agg = { ops: 0, contention: 0, unexpected: 0, invoices: 0, qbCreated: 0, txRuns: 0, txAttempts: 0, txFailures: 0 };
    const byInvariant = {};
    const errorKinds = {};
    for (let i = 0; i < ITER; i += 1) {
      const res = await runOne(i);
      agg.ops += res.ops; agg.contention += res.contention; agg.unexpected += res.unexpected.length;
      agg.invoices += res.counts.invoices; agg.qbCreated += res.counts.qbCreated;
      agg.txRuns += res.metrics.txRuns; agg.txAttempts += res.metrics.txAttempts; agg.txFailures += res.metrics.txFailures;
      for (const v of res.violations) byInvariant[v.invariant] = (byInvariant[v.invariant] || 0) + 1;
      for (const [k, v] of Object.entries(res.expectedErrors)) errorKinds[k] = (errorKinds[k] || 0) + v;
      if (res.violations.length || res.unexpected.length) {
        failures.push({ seed: res.seed, violations: res.violations.slice(0, 4), unexpected: res.unexpected.slice(0, 3) });
      }
    }
    console.log('STRESS[toggles]', JSON.stringify({
      iterations: ITER, baseSeed: BASE_SEED + 2000, agg, byInvariant, expectedErrorKinds: errorKinds, failingIterations: failures.length
    }));
    if (failures.length) console.log('STRESS[toggles] FAILURES', JSON.stringify(failures.slice(0, 8), null, 1));
    assert.equal(failures.length, 0, `seed(s): ${failures.map((f) => f.seed).join(',')}`);
  });
}
