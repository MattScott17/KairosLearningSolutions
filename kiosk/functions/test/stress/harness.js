'use strict';

// Shared machinery for the stress tests: seeded PRNG, Firestore operation
// counters, a chaos QuickBooks, an engine factory and a world builder. Test
// code only — nothing here touches production code or production Firebase
// (it only runs against the emulator, see run.sh).

const fsLib = require('@google-cloud/firestore');
const money = require('../../money');
const { QuickbooksError } = require('../../quickbooksClient');
const {
  EMULATOR, db, clearDatabase, uid, makeClassValue
} = require('../integration/helpers');

// ------------------------------------------------------------------ PRNG ---

const mulberry32 = (seed) => {
  let a = seed >>> 0;
  const next = () => {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const rng = {
    seed,
    float: next,
    int: (n) => Math.floor(next() * n),
    range: (lo, hi) => lo + Math.floor(next() * (hi - lo + 1)),
    chance: (p) => next() < p,
    pick: (arr) => arr[Math.floor(next() * arr.length)],
    shuffle: (arr) => {
      const out = [...arr];
      for (let i = out.length - 1; i > 0; i -= 1) {
        const j = Math.floor(next() * (i + 1));
        [out[i], out[j]] = [out[j], out[i]];
      }
      return out;
    }
  };
  return rng;
};

const BASE_SEED = Number(process.env.STRESS_SEED) || 20261011;
const iterations = (name, fallback) => Number(process.env[`STRESS_${name}`]) || fallback;

// -------------------------------------------------------- Firestore metrics ---

const metrics = {
  docReads: 0, queryGets: 0, docGets: 0, txGets: 0, writes: 0, txRuns: 0, txAttempts: 0, txFailures: 0
};
const snapshotMetrics = () => ({ ...metrics });
const diffMetrics = (before) => Object.fromEntries(Object.keys(metrics).map((k) => [k, metrics[k] - before[k]]));

if (EMULATOR && !fsLib.__stressPatched) {
  fsLib.__stressPatched = true;
  const countResult = (result) => {
    if (result && typeof result.size === 'number' && result.docs) return result.size;
    return 1;
  };
  const wrapGet = (proto, key, counter) => {
    const original = proto[key];
    proto[key] = async function patched(...args) {
      const result = await original.apply(this, args);
      metrics[counter] += 1;
      metrics.docReads += countResult(result);
      return result;
    };
  };
  wrapGet(fsLib.Query.prototype, 'get', 'queryGets');
  wrapGet(fsLib.DocumentReference.prototype, 'get', 'docGets');
  wrapGet(fsLib.Transaction.prototype, 'get', 'txGets');
  for (const key of ['set', 'update', 'delete', 'create']) {
    for (const proto of [fsLib.Transaction.prototype, fsLib.WriteBatch.prototype]) {
      const original = proto[key];
      proto[key] = function patched(...args) {
        metrics.writes += 1;
        return original.apply(this, args);
      };
    }
    const originalRef = fsLib.DocumentReference.prototype[key];
    fsLib.DocumentReference.prototype[key] = function patched(...args) {
      metrics.writes += 1;
      return originalRef.apply(this, args);
    };
  }
  const originalRun = fsLib.Firestore.prototype.runTransaction;
  fsLib.Firestore.prototype.runTransaction = async function patched(fn, opts) {
    metrics.txRuns += 1;
    try {
      return await originalRun.call(this, (tx) => {
        metrics.txAttempts += 1;
        return fn(tx);
      }, opts);
    } catch (error) {
      metrics.txFailures += 1;
      throw error;
    }
  };
}

// ----------------------------------------------------------------- clock ---

// A logical clock: every call returns a strictly later instant (1ms apart),
// so audit timestamps order operations; `advanceMinutes` jumps forward.
const makeLogicalClock = (startIso = '2026-10-12T14:00:00.000Z') => {
  let ms = Date.parse(startIso);
  return {
    clock: () => {
      ms += 1;
      return new Date(ms).toISOString();
    },
    advanceMinutes: (minutes) => { ms += minutes * 60000; },
    nowMs: () => ms
  };
};

// ------------------------------------------------------- chaos QuickBooks ---

const qbState = (invoice) => {
  if (invoice.totalCents === 0) return 'void';
  if (invoice.balanceCents === 0) return 'paid';
  return 'open';
};

const defaultChaos = {
  createTransient: 0.10,
  createValidation: 0.03,
  createTimeoutAfter: 0.10,
  createInvalidRef: 0.0,
  sendFail: 0.08,
  sendTimeoutAfter: 0.05,
  statusBatchFail: 0.05,
  statusOneFail: 0.05,
  linkFail: 0.05,
  stall: 0.0,
  skew: 0.0
};

const makeChaosQuickbooks = ({ rng, chaos = {} }) => {
  const cfg = { on: true, ...defaultChaos, ...chaos };
  const invoices = new Map();
  const byRequest = new Map();
  const lastSeen = new Map();
  const stalls = [];
  const counters = {
    createCalls: 0, created: 0, replays: 0, sends: 0, autoSends: 0, staffSends: 0, statusCalls: 0, statusOneCalls: 0, linkCalls: 0
  };
  const log = { violations: [], sends: new Map(), creates: [] };
  let nextId = 1000;

  const jitter = async () => {
    const roll = rng.int(4);
    if (roll === 0) return;
    if (roll === 1) { await new Promise((resolve) => setImmediate(resolve)); return; }
    await new Promise((resolve) => setTimeout(resolve, rng.int(4)));
  };
  const hit = (p) => cfg.on && p > 0 && rng.chance(p);
  const noteOf = (invoice) => invoice.body && invoice.body.PrivateNote ? invoice.body.PrivateNote.replace('kairos-invoice:', '') : null;

  const ourFlags = async (id) => {
    const note = noteOf(invoices.get(String(id)) || {});
    if (!note) return null;
    const snap = await db.collection('invoices').doc(note).get();
    if (!snap.exists) return null;
    const data = snap.data();
    return {
      ourId: note, status: data.status, feeWaived: Boolean(data.feeWaived), amountMismatch: Boolean(data.amountMismatch)
    };
  };

  const impl = (tag) => ({
    async createInvoice({ body, requestId }) {
      counters.createCalls += 1;
      await jitter();
      if (hit(cfg.stall)) {
        await new Promise((resolve) => stalls.push(resolve));
      }
      if (hit(cfg.createTransient)) throw new QuickbooksError('transient', 'chaos: service unavailable', { status: 503 });
      // QuickBooks answers a replayed request id with the stored response, so
      // a replay cannot newly fail validation.
      const isReplay = byRequest.has(requestId);
      if (!isReplay && hit(cfg.createValidation)) throw new QuickbooksError('validation', 'chaos: validation fault', { code: '2020' });
      if (!isReplay && hit(cfg.createInvalidRef)) {
        throw new QuickbooksError('validation', 'Invalid Reference Id: ItemRef', { code: '2500', element: 'ItemRef' });
      }
      let result;
      if (byRequest.has(requestId)) {
        counters.replays += 1;
        result = byRequest.get(requestId);
      } else {
        const base = body.Line.reduce((sum, line) => sum + money.dollarsNumberToCents(line.Amount), 0);
        const skew = hit(cfg.skew) ? 100 : 0;
        nextId += 1;
        const created = {
          id: String(nextId),
          docNumber: String(nextId),
          totalCents: base + skew,
          balanceCents: base + skew,
          emailStatus: 'NotSet',
          body,
          requestId
        };
        invoices.set(created.id, created);
        result = {
          id: created.id, docNumber: created.docNumber, totalCents: created.totalCents, balanceCents: created.balanceCents
        };
        byRequest.set(requestId, result);
        counters.created += 1;
        log.creates.push({ id: created.id, requestId, note: noteOf(created), tag });
      }
      if (hit(cfg.createTimeoutAfter)) throw new QuickbooksError('transient', 'chaos: timeout after the invoice was created', { status: 504 });
      return result;
    },
    async findInvoiceByNote(note) {
      await jitter();
      if (hit(cfg.statusBatchFail)) throw new QuickbooksError('transient', 'chaos: search failed');
      const found = [...invoices.values()].find((invoice) => invoice.body.PrivateNote === note && invoice.totalCents > 0);
      return found ? {
        id: found.id, docNumber: found.docNumber, totalCents: found.totalCents, customerId: found.body.CustomerRef.value
      } : null;
    },
    async sendInvoice(id) {
      counters.sends += 1;
      await jitter();
      const invoice = invoices.get(String(id));
      if (!invoice) throw new QuickbooksError('not_found', 'Object Not Found', { code: '610' });
      if (hit(cfg.sendFail)) throw new QuickbooksError('transient', 'chaos: send failed', { status: 503 });

      const flags = await ourFlags(id);
      const state = qbState(invoice);
      const seen = lastSeen.get(String(id));
      const isStaff = tag.startsWith('staff');
      if (state !== 'open') {
        log.violations.push({
          kind: seen && seen.state === 'open' ? 'email_after_qb_state_change_race' : `email_while_qb_${state}`,
          qbId: id, ourId: flags && flags.ourId, tag
        });
      }
      if (flags && !isStaff && (flags.feeWaived || flags.amountMismatch)) {
        log.violations.push({
          kind: seen && seen.flags && (seen.flags.feeWaived || seen.flags.amountMismatch)
            ? 'auto_email_while_held_stale_snapshot'
            : 'auto_email_while_held_race',
          qbId: id, ourId: flags.ourId, tag, flags
        });
      }
      if (flags && (flags.status === 'void' || flags.status === 'paid')) {
        log.violations.push({ kind: `email_while_our_${flags.status}`, qbId: id, ourId: flags.ourId, tag });
      }
      invoice.emailStatus = 'EmailSent';
      if (isStaff) counters.staffSends += 1; else counters.autoSends += 1;
      const list = log.sends.get(String(id)) || [];
      list.push({ tag, ourStatus: flags && flags.status });
      log.sends.set(String(id), list);
      if (hit(cfg.sendTimeoutAfter)) throw new QuickbooksError('transient', 'chaos: timeout after send', { status: 504 });
      return { emailStatus: 'EmailSent' };
    },
    async getInvoiceLink(id) {
      counters.linkCalls += 1;
      await jitter();
      if (hit(cfg.linkFail)) throw new QuickbooksError('transient', 'chaos: link unavailable');
      return `https://pay.test/${id}`;
    },
    async getInvoiceStatuses(ids) {
      counters.statusCalls += 1;
      await jitter();
      if (hit(cfg.statusBatchFail)) throw new QuickbooksError('transient', 'chaos: status batch failed');
      const map = new Map();
      for (const id of ids) {
        const invoice = invoices.get(String(id));
        if (invoice) {
          const status = {
            id: String(id), totalCents: invoice.totalCents, balanceCents: invoice.balanceCents, emailStatus: invoice.emailStatus
          };
          map.set(String(id), status);
          const flags = ids.length <= 3 ? await ourFlags(id) : null;
          lastSeen.set(String(id), { state: qbState(invoice), flags });
        }
      }
      return map;
    },
    async getInvoiceStatus(id) {
      counters.statusOneCalls += 1;
      await jitter();
      if (hit(cfg.statusOneFail)) throw new QuickbooksError('transient', 'chaos: status read failed');
      const invoice = invoices.get(String(id));
      if (!invoice) return null;
      lastSeen.set(String(id), { state: qbState(invoice), flags: null });
      return {
        id: String(id), totalCents: invoice.totalCents, balanceCents: invoice.balanceCents, emailStatus: invoice.emailStatus
      };
    }
  });

  return {
    cfg,
    invoices,
    counters,
    log,
    view: (tag) => impl(tag),
    // QuickBooks-side events (a customer pays, staff void or delete).
    pay(id) { const inv = invoices.get(String(id)); if (inv && inv.totalCents > 0) inv.balanceCents = 0; },
    voidInvoice(id) { const inv = invoices.get(String(id)); if (inv && inv.balanceCents > 0) { inv.totalCents = 0; inv.balanceCents = 0; } },
    remove(id) { const inv = invoices.get(String(id)); if (inv && inv.balanceCents > 0) invoices.delete(String(id)); },
    releaseStalls() { while (stalls.length) stalls.shift()(); },
    pendingStalls: () => stalls.length
  };
};

// ------------------------------------------------------------------ env ---

const makeEnv = async ({
  rng, chaos = {}, settings = {}, today = '2026-10-12', keepData = false, logicalClock = true
} = {}) => {
  if (!keepData) await clearDatabase();
  const { createClassStore } = require('../../classStore');
  const { createBillingEngine } = require('../../classBillingEngine');
  const lc = logicalClock
    ? makeLogicalClock()
    : { clock: () => '2026-10-12T14:00:00.000Z', advanceMinutes() {}, nowMs: () => Date.parse('2026-10-12T14:00:00.000Z') };
  const store = createClassStore({ db, clock: lc.clock });
  const qb = makeChaosQuickbooks({ rng, chaos });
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
      invoiceLeadDays: 3,
      ...settings
    },
    today,
    connected: true,
    itemIds: { tuition: '11', registration: '12' },
    customerOverride: null
  };
  const newEngine = (tag = 'job') => createBillingEngine({
    store,
    quickbooks: qb.view(tag),
    getSettings: async () => state.settings,
    isQuickbooksConnected: async () => state.connected,
    ensureCustomer: async (email) => (state.customerOverride ? state.customerOverride(email) : `cust-${email.length}`),
    getItemIds: async () => state.itemIds,
    invalidateItemIds: async () => {},
    invalidateCustomer: async () => {},
    getToday: () => state.today,
    clock: lc.clock,
    log: () => {}
  });
  return {
    db, store, qb, state, lc, newEngine, rng
  };
};

// -------------------------------------------------------- world builders ---

const addDaysStr = (dateStr, days) => {
  const d = new Date(`${dateStr}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
};

const randomClassValue = (rng, { today = '2026-10-12', capacity = undefined } = {}) => {
  const model = rng.pick(['flat', 'per_session', 'per_session', 'monthly']);
  const startDate = addDaysStr(today, rng.range(-14, 10));
  const endDate = addDaysStr(startDate, rng.range(30, 120));
  const weekdays = rng.shuffle([1, 2, 3, 4, 5]).slice(0, rng.range(1, 3)).sort((a, b) => a - b);
  const frequency = model === 'flat' ? 'once' : model === 'monthly' ? 'monthly' : rng.pick(['weekly', 'biweekly', 'per_session']);
  return makeClassValue({
    name: `Class ${uid('c')}`,
    schedule: { weekdays, startTime: '15:00', endTime: '16:00' },
    startDate,
    endDate,
    capacity: capacity === undefined ? rng.pick([1, 2, 3, 5, null]) : capacity,
    registrationFeeTier: rng.pick([null, null, 'standard', 'extended', 'free']),
    pricing: { model, amountCents: rng.pick([2500, 4000, 6500, 9900, 12000]) },
    billing: { frequency, timing: rng.pick(['advance', 'arrears']) }
  });
};

// Wait for every promise; split into fulfilled / rejected and classify errors.
const settleAll = async (promises) => {
  const results = await Promise.allSettled(promises);
  return results;
};

const isExpectedError = (error) => {
  if (!error) return false;
  if (error.name === 'StoreError' || error.name === 'InvalidTransition' || error.name === 'QuickbooksError') return true;
  return false;
};
// "invalid or closed" is how the emulator says a busy transaction timed out.
const isContention = (error) => /Transaction is invalid or closed|too much contention|ABORTED|10 ABORTED|aborted/i.test(String(error && error.message));

module.exports = {
  EMULATOR,
  db,
  uid,
  clearDatabase,
  mulberry32,
  BASE_SEED,
  iterations,
  metrics,
  snapshotMetrics,
  diffMetrics,
  makeLogicalClock,
  makeChaosQuickbooks,
  makeEnv,
  randomClassValue,
  addDaysStr,
  settleAll,
  isExpectedError,
  isContention,
  qbState
};
