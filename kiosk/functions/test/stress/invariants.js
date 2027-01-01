'use strict';

// Invariant checks run against the emulator's state after a stress round.
// Each returns an array of violation objects { invariant, ... }.

const money = require('../../money');
const states = require('../../classStates');
const { db, qbState } = require('./harness');

const LIVE_INVOICE = new Set(['pending', 'syncing', 'created', 'sent', 'paid', 'failed']);

const readAll = async (name) => {
  const snap = await db.collection(name).get();
  return snap.docs.map((doc) => ({ id: doc.id, ...doc.data() }));
};

const loadWorld = async () => {
  const [classes, enrollments, invoices, fees] = await Promise.all([
    readAll('classes'), readAll('enrollments'), readAll('invoices'), readAll('registrationFees')
  ]);
  const markers = [];
  for (const enrollment of enrollments) {
    const snap = await db.collection('enrollments').doc(enrollment.id).collection('billedPeriods').get();
    for (const doc of snap.docs) markers.push({ enrollmentId: enrollment.id, periodKey: doc.id, ...doc.data() });
  }
  return { classes, enrollments, invoices, fees, markers };
};

const checkSeats = (world) => {
  const out = [];
  for (const cls of world.classes) {
    const mine = world.enrollments.filter((e) => e.classId === cls.id);
    const seated = mine.filter((e) => states.holdsSeat(e.status)).length;
    const waiting = mine.filter((e) => e.status === 'waitlisted').length;
    if ((cls.seatsTaken || 0) !== seated) {
      out.push({ invariant: 'seatsTaken==seat holders', classId: cls.id, counter: cls.seatsTaken, actual: seated });
    }
    if ((cls.waitlistCount || 0) !== waiting) {
      out.push({ invariant: 'waitlistCount==waitlisted', classId: cls.id, counter: cls.waitlistCount, actual: waiting });
    }
    if (cls.capacity !== null && cls.capacity !== undefined && seated > cls.capacity) {
      out.push({ invariant: 'seats<=capacity', classId: cls.id, seated, capacity: cls.capacity });
    }
    if (cls.seatsTaken < 0 || cls.waitlistCount < 0) {
      out.push({ invariant: 'counters non-negative', classId: cls.id, seatsTaken: cls.seatsTaken, waitlistCount: cls.waitlistCount });
    }
  }
  for (const e of world.enrollments) {
    if (e.status === 'dropped' && !e.droppedOn && e.status === 'dropped') {
      // droppedOn is only set by the DROP event; enrollStudent never creates a dropped record.
      out.push({ invariant: 'dropped has droppedOn', enrollmentId: e.id });
    }
    if (e.status !== 'dropped' && e.droppedOn) {
      out.push({ invariant: 'non-dropped has no droppedOn', enrollmentId: e.id, status: e.status, droppedOn: e.droppedOn });
    }
    if (e.status === 'waitlisted' && !e.waitlistedSince) {
      out.push({ invariant: 'waitlisted has waitlistedSince', enrollmentId: e.id });
    }
    if (e.status !== 'waitlisted' && e.waitlistedSince) {
      out.push({ invariant: 'only waitlisted has waitlistedSince', enrollmentId: e.id, status: e.status });
    }
    if (e.status === 'pending_payment' && !e.billingEnabled) {
      out.push({ invariant: 'pending_payment implies billingEnabled', enrollmentId: e.id });
    }
  }
  return out;
};

const lineTotal = (invoice) => money.sumCents((invoice.lines || []).map((l) => l.amountCents));

const checkBilling = (world, qb) => {
  const out = [];
  const invoiceById = new Map(world.invoices.map((i) => [i.id, i]));

  // --- each billing period billed at most once -----------------------------
  const byPeriod = new Map();
  for (const invoice of world.invoices) {
    if (invoice.kind !== 'tuition') continue;
    for (const line of invoice.lines || []) {
      const key = `${line.enrollmentId}|${line.periodKey}`;
      if (!byPeriod.has(key)) byPeriod.set(key, []);
      byPeriod.get(key).push(invoice);
    }
  }
  for (const [key, list] of byPeriod.entries()) {
    // A voided invoice that staff released ("bill again") no longer claims the period.
    const claims = list.filter((inv) => inv.status !== 'void' || !inv.rebilledAt);
    if (claims.length > 1) {
      out.push({
        invariant: 'period billed at most once',
        period: key,
        invoices: claims.map((c) => ({ id: c.id, status: c.status, runKey: c.runKey }))
      });
    }
    const marker = world.markers.find((m) => `${m.enrollmentId}|${m.periodKey}` === key);
    if (claims.length > 0 && (!marker || !claims.some((c) => c.id === marker.invoiceId))) {
      out.push({ invariant: 'live invoice line has its billedPeriods marker', period: key, marker: marker || null });
    }
  }
  // Within one invoice a period must appear once.
  for (const invoice of world.invoices) {
    const seen = new Set();
    for (const line of invoice.lines || []) {
      const key = `${line.enrollmentId}|${line.periodKey}`;
      if (seen.has(key)) out.push({ invariant: 'period at most once per invoice', invoiceId: invoice.id, period: key });
      seen.add(key);
    }
  }
  for (const marker of world.markers) {
    if (!invoiceById.has(marker.invoiceId)) {
      out.push({ invariant: 'marker references existing invoice', marker });
    }
  }

  // --- totals: every invoice's total equals the sum of its lines -----------
  for (const invoice of world.invoices) {
    for (const line of invoice.lines || []) {
      if (money.multiplyCents(line.unitCents, line.qty) !== line.amountCents) {
        out.push({ invariant: 'line qty*unit==amount', invoiceId: invoice.id, line });
      }
      if (!(line.amountCents > 0)) out.push({ invariant: 'line amount > 0', invoiceId: invoice.id, line });
    }
    if ((invoice.lines || []).length === 0) out.push({ invariant: 'invoice has lines', invoiceId: invoice.id });
  }

  if (qb) {
    // --- no logical invoice created twice in QuickBooks -------------------
    const byNote = new Map();
    for (const inv of qb.invoices.values()) {
      const note = inv.body && inv.body.PrivateNote ? inv.body.PrivateNote.replace('kairos-invoice:', '') : null;
      if (!byNote.has(note)) byNote.set(note, []);
      byNote.get(note).push(inv);
    }
    // Includes invoices later "deleted" in QuickBooks: use the create log too.
    const createdByNote = new Map();
    for (const c of qb.log.creates) {
      if (!createdByNote.has(c.note)) createdByNote.set(c.note, new Set());
      createdByNote.get(c.note).add(c.id);
    }
    for (const [note, ids] of createdByNote.entries()) {
      if (ids.size > 1) {
        out.push({ invariant: 'one QuickBooks invoice per logical invoice', ourInvoiceId: note, qbIds: [...ids], requestIds: qb.log.creates.filter((c) => c.note === note).map((c) => c.requestId) });
      }
    }
    for (const invoice of world.invoices) {
      const created = createdByNote.get(invoice.id);
      if (invoice.quickbooksInvoiceId && created && !created.has(String(invoice.quickbooksInvoiceId))) {
        out.push({ invariant: 'our quickbooksInvoiceId is the one QuickBooks created', invoiceId: invoice.id });
      }
      if (invoice.quickbooksInvoiceId) {
        const qbInvoice = qb.invoices.get(String(invoice.quickbooksInvoiceId));
        if (qbInvoice) {
          // QuickBooks body lines must equal our lines (amount multiset).
          const ours = (invoice.lines || []).map((l) => l.amountCents).sort((a, b) => a - b);
          const theirs = qbInvoice.body.Line.map((l) => money.dollarsNumberToCents(l.Amount)).sort((a, b) => a - b);
          if (JSON.stringify(ours) !== JSON.stringify(theirs)) {
            out.push({ invariant: 'QuickBooks lines equal our lines', invoiceId: invoice.id, ours, theirs });
          }
          const total = lineTotal(invoice);
          if (qbInvoice.body && qbInvoice.totalCents !== total && qbInvoice.totalCents !== 0 && !invoice.amountMismatch && qb.cfg.skew === 0) {
            out.push({ invariant: 'QuickBooks total == our total unless flagged', invoiceId: invoice.id, ours: total, theirs: qbInvoice.totalCents });
          }
        }
      }
    }
    // --- email safety (recorded live by the fake) --------------------------
    for (const v of qb.log.violations) out.push({ invariant: 'email safety', ...v });
    // An invoice should be auto-emailed at most once.
    for (const [qbId, sends] of qb.log.sends.entries()) {
      const auto = sends.filter((s) => !s.tag.startsWith('staff'));
      if (auto.length > 1) out.push({ invariant: 'auto email at most once per QuickBooks invoice', qbId, sends: auto.length, detail: sends });
    }
  }

  // --- fee records consistent with their invoice ---------------------------
  const feeInvoices = new Map();
  for (const invoice of world.invoices) {
    if (invoice.kind !== 'registration') continue;
    if (!feeInvoices.has(invoice.feeKey)) feeInvoices.set(invoice.feeKey, []);
    feeInvoices.get(invoice.feeKey).push(invoice);
  }
  for (const [feeKey, list] of feeInvoices.entries()) {
    const live = list.filter((inv) => inv.status !== 'void');
    if (live.length > 1) {
      out.push({ invariant: 'at most one live registration invoice per fee', feeKey, invoices: live.map((i) => ({ id: i.id, status: i.status })) });
    }
  }
  for (const fee of world.fees) {
    const invoice = fee.invoiceId ? invoiceById.get(fee.invoiceId) : null;
    if (fee.invoiceId && !invoice) {
      out.push({ invariant: 'fee references existing invoice', feeKey: fee.id });
      continue;
    }
    if (fee.status === 'paid' && (!invoice || invoice.status !== 'paid')) {
      out.push({ invariant: 'paid fee has paid invoice', feeKey: fee.id, invoice: invoice && invoice.status });
    }
    if (fee.status === 'invoiced' && invoice && !['pending', 'syncing', 'created', 'sent', 'failed'].includes(invoice.status)) {
      out.push({ invariant: 'invoiced fee has open invoice', feeKey: fee.id, invoice: invoice.status });
    }
    if (fee.status === 'void' && invoice && invoice.status !== 'void') {
      out.push({ invariant: 'void fee has void invoice', feeKey: fee.id, invoice: invoice.status });
    }
    if (invoice && invoice.status === 'paid' && fee.status === 'invoiced') {
      out.push({ invariant: 'paid invoice settles its fee', feeKey: fee.id });
    }
  }
  return out;
};

// After chaos stops and the queue has run to quiescence.
const checkConverged = (world, qb, { allowFailed = true } = {}) => {
  const out = [];
  for (const invoice of world.invoices) {
    const st = invoice.status;
    if (st === 'pending' || st === 'syncing') {
      out.push({ invariant: 'converged: no pending/syncing invoice', invoiceId: invoice.id, kind: invoice.kind, status: st, error: invoice.lastError });
    }
    if (st === 'created' && !invoice.feeWaived && !invoice.amountMismatch) {
      out.push({ invariant: 'converged: created invoice emailed', invoiceId: invoice.id, error: invoice.lastError });
    }
    if (st === 'failed' && !allowFailed) {
      out.push({ invariant: 'converged: no failed invoice', invoiceId: invoice.id, error: invoice.lastError });
    }
    if (qb && invoice.quickbooksInvoiceId) {
      const q = qb.invoices.get(String(invoice.quickbooksInvoiceId));
      if (!q && st !== 'void') out.push({ invariant: 'converged: deleted-in-QB invoice is void', invoiceId: invoice.id, status: st });
      if (q) {
        const s = qbState(q);
        if (s === 'paid' && st !== 'paid') out.push({ invariant: 'converged: paid in QB => paid here', invoiceId: invoice.id, status: st });
        if (s === 'void' && st !== 'void') out.push({ invariant: 'converged: void in QB => void here', invoiceId: invoice.id, status: st });
        if (s === 'open' && (st === 'paid' || st === 'void')) {
          out.push({ invariant: 'converged: open in QB but closed here', invoiceId: invoice.id, status: st });
        }
      }
    }
    if (invoice.quickbooksInvoiceId && (st === 'pending')) {
      out.push({ invariant: 'converged: pending invoice has no QB id', invoiceId: invoice.id });
    }
  }
  // orphans: QuickBooks invoices our record does not know about
  if (qb) {
    const known = new Set(world.invoices.filter((i) => i.quickbooksInvoiceId).map((i) => String(i.quickbooksInvoiceId)));
    for (const q of qb.invoices.values()) {
      if (!known.has(q.id)) {
        const ourId = q.body.PrivateNote.replace('kairos-invoice:', '');
        const ours = world.invoices.find((i) => i.id === ourId);
        // Withdrawn while QuickBooks was being asked: staff are told to look.
        if (ours && ours.status === 'void' && ours.qbMayExist === true) continue;
        out.push({
          invariant: 'converged: no orphan QuickBooks invoice',
          qbId: q.id,
          ourInvoice: ours ? { status: ours.status, kind: ours.kind, feeWaived: ours.feeWaived, lastError: ours.lastError, qbId: ours.quickbooksInvoiceId } : null,
          qbState: qbState(q)
        });
      }
    }
  }
  for (const e of world.enrollments) {
    if (e.status === 'pending_payment') {
      const fee = world.fees.find((f) => f.id === e.registrationFeeKey);
      if (fee && (fee.status === 'paid' || (fee.status === 'waived' && fee.automatic !== true))) {
        out.push({ invariant: 'converged: pending_payment with a settled fee', enrollmentId: e.id, fee: fee.status });
      }
      if (!fee) out.push({ invariant: 'converged: pending_payment has a fee record', enrollmentId: e.id });
    }
  }
  return out;
};

module.exports = { loadWorld, checkSeats, checkBilling, checkConverged, lineTotal, LIVE_INVOICE };
