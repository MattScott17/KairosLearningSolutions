'use strict';

// Orchestrates class invoicing: ensures registration fees are invoiced,
// computes and records tuition invoices, syncs invoices to QuickBooks and
// reads payment status back. All side effects go through injected
// dependencies (the transactional classStore, the QuickBooks invoice client,
// and a few lookups), so the same code runs in production, in the dry-run
// preview, and in tests with a fake QuickBooks.
//
// It never mutates a status directly: every change is a classStates
// transition applied by classStore.

const billing = require('./classBilling');
const states = require('./classStates');
const money = require('./money');
const { QuickbooksError } = require('./quickbooksClient');

const MAX_SYNC_ATTEMPTS = 8;
const CREATED_RESEND_AFTER_MS = 15 * 60 * 1000;
const DEFAULT_RUN_LIMIT = 40;
const QUEUE_SYNC_LIMIT = 25;

const E = states.ENROLLMENT_EVENTS;
const V = states.INVOICE_EVENTS;

const errorMessage = (error) => (error && error.message ? String(error.message).slice(0, 500) : 'Unknown error');

const createBillingEngine = ({
  store,
  quickbooks,
  getSettings,
  isQuickbooksConnected,
  ensureCustomer,
  getItemIds,
  getToday,
  clock = () => new Date().toISOString(),
  log = () => {}
}) => {
  const loadSettings = async () => billing.normalizeBillingSettings(await getSettings());

  // ----------------------------------------------------------------- fees ---

  // Idempotently makes sure a pending-payment enrollment's registration fee
  // is invoiced (or applies an already-settled fee). Safe to call from any
  // number of paths: the fee record is created in the same transaction as
  // its invoice, so a second caller creates nothing.
  const reconcileEnrollmentBilling = async (enrollmentId, { actor = 'job:billing' } = {}) => {
    const settings = await loadSettings();
    if (!settings.classBillingEnabled) return { action: 'skipped', reason: 'billing_disabled' };

    const enrollment = await store.getEnrollment(enrollmentId);
    if (!enrollment || !enrollment.billingEnabled) return { action: 'skipped', reason: 'not_billed' };
    if (enrollment.status !== 'pending_payment') return { action: 'skipped', reason: 'not_awaiting_fee' };
    if (!enrollment.registrationFeeKey) return { action: 'skipped', reason: 'no_fee_key' };

    const fee = await store.getFee(enrollment.registrationFeeKey);
    if (fee) {
      if (fee.status === 'paid' || fee.status === 'waived') {
        await store.applyEnrollmentEvent({
          enrollmentId,
          event: fee.status === 'paid' ? E.FEE_PAID : E.FEE_WAIVED,
          actor
        });
        return { action: 'activated', reason: `fee_${fee.status}` };
      }
      return { action: 'skipped', reason: `fee_${fee.status}` };
    }

    if (!(await isQuickbooksConnected())) return { action: 'skipped', reason: 'quickbooks_disconnected' };

    const cls = await store.getClass(enrollment.classId);
    if (!cls) return { action: 'skipped', reason: 'class_missing' };
    const tier = billing.resolveFeeTier(cls, settings);
    if (!tier) {
      await store.appendAuditEvent({
        actor, type: 'fee_tier_missing', classId: cls.id, enrollmentId,
        studentId: enrollment.studentId, detail: { wanted: cls.registrationFeeTier || settings.defaultRegistrationFeeTier }
      });
      return { action: 'skipped', reason: 'fee_tier_missing' };
    }

    const schoolYear = enrollment.registrationFeeKey.split('__')[1];
    const created = await store.createRegistrationFeeInvoice({
      studentId: enrollment.studentId,
      studentName: enrollment.studentName,
      familyEmail: enrollment.familyEmail,
      schoolYear,
      tierId: tier.id,
      amountCents: tier.amountCents,
      actor
    });
    return { action: created.created ? 'fee_invoiced' : 'skipped', reason: created.created ? null : 'fee_exists', invoiceId: created.created ? created.invoice.id : created.fee.invoiceId };
  };

  // ---------------------------------------------------------- tuition run ---

  // Plans (and, unless dryRun, executes) a billing run. The dry run goes
  // through exactly the same selection, pricing, grouping and payload
  // building as a real run and stops only at the persistence boundary.
  const runBilling = async ({ dryRun = false, limit = DEFAULT_RUN_LIMIT, actor = 'job:billing' } = {}) => {
    const settings = await loadSettings();
    const result = { dryRun, todayStr: null, invoices: [], blocked: [], created: 0, remaining: 0, skipped: null };
    if (!settings.classBillingEnabled) return { ...result, skipped: 'billing_disabled' };
    if (!(await isQuickbooksConnected())) return { ...result, skipped: 'quickbooks_disconnected' };

    const todayStr = getToday(settings.timezone);
    result.todayStr = todayStr;

    const [active, dropped] = await Promise.all([
      store.listEnrollmentsByStatus('active', { billingEnabled: true }),
      store.listEnrollmentsByStatus('dropped', { billingEnabled: true })
    ]);
    const candidates = [...active, ...dropped.filter((enrollment) => !enrollment.billingSettledAt)];

    const classCache = new Map();
    const getClassCached = async (classId) => {
      if (!classCache.has(classId)) classCache.set(classId, await store.getClass(classId));
      return classCache.get(classId);
    };
    const feeCache = new Map();
    const getFeeCached = async (feeKey) => {
      if (!feeCache.has(feeKey)) feeCache.set(feeKey, await store.getFee(feeKey));
      return feeCache.get(feeKey);
    };

    const byFamily = new Map();
    for (const enrollment of candidates) {
      const cls = await getClassCached(enrollment.classId);
      if (!cls) continue;

      const fee = enrollment.registrationFeeKey ? await getFeeCached(enrollment.registrationFeeKey) : null;
      const feeSettled = fee && (fee.status === 'paid' || fee.status === 'waived');
      if (!feeSettled) {
        result.blocked.push({
          enrollmentId: enrollment.id,
          studentName: enrollment.studentName,
          className: cls.name,
          code: 'fee_not_settled',
          message: 'Registration fee not paid yet.'
        });
        continue;
      }

      const billedPeriodKeys = await store.getBilledPeriodKeys(enrollment.id);
      const lines = billing.getDueLines({
        cls,
        enrollment,
        todayStr,
        billedPeriodKeys,
        leadDays: settings.invoiceLeadDays
      });

      if (enrollment.status === 'dropped' && !dryRun
        && !billing.hasRemainingBillable({ cls, enrollment, billedPeriodKeys, leadDays: settings.invoiceLeadDays })) {
        await store.markBillingSettled(enrollment.id);
      }
      if (lines.length === 0) continue;

      const email = enrollment.familyEmail;
      if (!byFamily.has(email)) byFamily.set(email, []);
      byFamily.get(email).push(...lines);
    }

    const itemIds = dryRun ? { tuition: 'ITEM_TUITION', registration: 'ITEM_REGISTRATION' } : null;
    const families = Array.from(byFamily.entries()).sort(([a], [b]) => (a < b ? -1 : 1));
    result.remaining = Math.max(0, families.length - limit);

    for (const [familyEmail, lines] of families.slice(0, limit)) {
      const totalCents = money.sumCents(lines.map((line) => line.amountCents));
      if (dryRun) {
        const previewInvoice = { id: 'NEW', familyEmail, lines };
        const payload = billing.buildQuickbooksInvoicePayload({
          invoice: previewInvoice,
          customerId: 'CUSTOMER',
          itemIds,
          requestId: billing.buildRequestId('NEW', 0)
        });
        result.invoices.push({ familyEmail, lines, totalCents, payload: payload.body, requestId: payload.requestId });
        continue;
      }

      const created = await store.createTuitionInvoice({ familyEmail, lines, runKey: todayStr, actor });
      if (!created.created) continue;
      result.created += 1;
      result.invoices.push({ familyEmail, lines, totalCents, invoiceId: created.invoice.id });
      try {
        await syncInvoice(created.invoice.id, { actor });
      } catch (error) {
        // The invoice record exists; the queue job will pick it up again.
        log('sync after run failed', created.invoice.id, errorMessage(error));
      }
    }
    return result;
  };

  // ------------------------------------------------------- QuickBooks sync ---

  // Emails an invoice that exists in QuickBooks. The QuickBooks calls are
  // wrapped; the resulting state change is applied (and any store error
  // surfaces) outside that wrapper, so a persistence failure is never
  // mistaken for a failed send.
  const sendStep = async (invoice, { actor }) => {
    let event;
    let patch;
    try {
      const statuses = await quickbooks.getInvoiceStatuses([invoice.quickbooksInvoiceId]);
      const known = statuses.get(String(invoice.quickbooksInvoiceId));
      const alreadySent = Boolean(known && known.emailStatus === 'EmailSent');

      let payUrl = invoice.payUrl;
      if (!payUrl) {
        try {
          payUrl = await quickbooks.getInvoiceLink(invoice.quickbooksInvoiceId);
        } catch (linkError) {
          log('pay link unavailable', errorMessage(linkError));
        }
      }
      if (!alreadySent) {
        await quickbooks.sendInvoice(invoice.quickbooksInvoiceId, invoice.familyEmail);
      }
      event = alreadySent ? V.EMAIL_ALREADY_SENT : V.QB_SENT;
      patch = { payUrl: payUrl || null, lastError: null };
    } catch (error) {
      event = V.SEND_FAILED;
      patch = { lastError: errorMessage(error) };
    }
    return store.applyInvoiceEvent({ invoiceId: invoice.id, event, patch, actor });
  };

  // Claims a pending invoice, creates it in QuickBooks (idempotently), then
  // emails it. Every failure lands in a defined state with lastError set.
  const syncInvoice = async (invoiceId, { actor = 'job:billing' } = {}) => {
    const claimed = await store.claimInvoiceForSync({ invoiceId, actor });
    if (!claimed) return { skipped: true };

    const requestId = billing.buildRequestId(claimed.id, claimed.syncGeneration || 0);
    let created;
    let customerId;
    let payload;
    try {
      customerId = await ensureCustomer(claimed.familyEmail);
      const itemIds = await getItemIds();
      payload = billing.buildQuickbooksInvoicePayload({
        invoice: claimed, customerId, itemIds, requestId
      });
      created = await quickbooks.createInvoice({ body: payload.body, requestId });
    } catch (error) {
      const message = errorMessage(error);
      const giveUp = (claimed.attempts || 0) >= MAX_SYNC_ATTEMPTS;
      const permanent = giveUp
        || (error instanceof QuickbooksError && (error.kind === 'validation' || error.kind === 'not_found'));
      log('invoice sync failed', claimed.id, message);
      const failed = await store.applyInvoiceEvent({
        invoiceId: claimed.id,
        event: permanent ? V.VALIDATION_ERROR : V.TRANSIENT_ERROR,
        patch: { lastError: message },
        actor,
        quickbooksRequestId: requestId
      });
      return { skipped: false, invoice: failed.invoice, failed: true };
    }

    if (created.totalCents !== payload.totalCents) {
      await store.appendAuditEvent({
        actor, type: 'amount_mismatch', invoiceId: claimed.id,
        quickbooksRequestId: requestId, quickbooksInvoiceId: created.id,
        detail: { ours: payload.totalCents, quickbooks: created.totalCents }
      });
      await store.flagAmountMismatch(claimed.id);
    }

    // If persisting fails here the claim simply expires and the next run
    // re-creates with the same requestid, which QuickBooks de-duplicates.
    const after = await store.applyInvoiceEvent({
      invoiceId: claimed.id,
      event: V.QB_CREATED,
      patch: {
        quickbooksCustomerId: String(customerId),
        quickbooksInvoiceId: created.id,
        quickbooksDocNumber: created.docNumber,
        lastError: null
      },
      actor,
      quickbooksRequestId: requestId
    });
    const sent = await sendStep(after.invoice, { actor });
    return { skipped: false, invoice: sent.invoice };
  };

  // Staff "Retry" on a failed invoice.
  const retryInvoice = async (invoiceId, { actor }) => {
    await store.applyInvoiceEvent({ invoiceId, event: V.STAFF_RETRY, actor });
    return syncInvoice(invoiceId, { actor });
  };

  // Staff "Resend" for an invoice that exists in QuickBooks but may not have
  // been emailed.
  const resendInvoice = async (invoiceId, { actor }) => {
    const invoice = await store.getInvoice(invoiceId);
    if (!invoice || !invoice.quickbooksInvoiceId) {
      return { skipped: true, reason: 'not_in_quickbooks' };
    }
    if (invoice.status !== 'created') {
      if (invoice.status === 'sent') {
        await quickbooks.sendInvoice(invoice.quickbooksInvoiceId, invoice.familyEmail);
        await store.appendAuditEvent({
          actor, type: 'invoice_resent', invoiceId, quickbooksInvoiceId: invoice.quickbooksInvoiceId
        });
        return { skipped: false, invoice };
      }
      return { skipped: true, reason: `status_${invoice.status}` };
    }
    return sendStep(invoice, { actor });
  };

  // ------------------------------------------------------ payment status ---

  const syncPayments = async ({ actor = 'job:billing' } = {}) => {
    const open = (await store.listInvoicesByStatus(['created', 'sent']))
      .filter((invoice) => invoice.quickbooksInvoiceId);
    const summary = { checked: open.length, paid: 0, voided: 0, activated: 0, mismatched: 0 };
    if (open.length === 0) return summary;

    const statuses = await quickbooks.getInvoiceStatuses(open.map((invoice) => invoice.quickbooksInvoiceId));

    for (const invoice of open) {
      let status = statuses.get(String(invoice.quickbooksInvoiceId)) || null;
      if (!status) {
        // Absent from the batch query: confirm with a direct read before
        // concluding it was deleted in QuickBooks.
        status = await quickbooks.getInvoiceStatus(invoice.quickbooksInvoiceId);
        if (!status) {
          const missing = await store.applyInvoiceEvent({
            invoiceId: invoice.id, event: V.MISSING_IN_QUICKBOOKS,
            patch: { lastError: 'missing_in_quickbooks' }, actor
          });
          summary.voided += 1;
          log('invoice missing in quickbooks', missing.invoice.id);
          continue;
        }
      }

      const ourTotal = money.sumCents(invoice.lines.map((line) => line.amountCents));
      if (status.totalCents !== ourTotal && status.totalCents !== 0 && !invoice.amountMismatch) {
        summary.mismatched += 1;
        await store.appendAuditEvent({
          actor, type: 'amount_mismatch', invoiceId: invoice.id,
          quickbooksInvoiceId: invoice.quickbooksInvoiceId,
          detail: { ours: ourTotal, quickbooks: status.totalCents }
        });
        await store.flagAmountMismatch(invoice.id);
      }

      if (status.totalCents === 0 && ourTotal > 0) {
        await store.applyInvoiceEvent({
          invoiceId: invoice.id, event: V.VOIDED, patch: { lastError: 'voided_in_quickbooks' }, actor
        });
        summary.voided += 1;
      } else if (status.balanceCents === 0 && status.totalCents > 0) {
        const paid = await store.applyInvoiceEvent({
          invoiceId: invoice.id, event: V.BALANCE_ZERO, patch: {}, actor
        });
        summary.paid += 1;
        if (paid.feeStatus === 'paid' && paid.feeKey) {
          summary.activated += await store.activateEnrollmentsForFee({
            feeKey: paid.feeKey, event: E.FEE_PAID, actor
          });
        }
      }
    }
    return summary;
  };

  // The 15-minute queue: fees → pending invoices → stale created invoices →
  // payments. Each stage is independent and bounded.
  const processQueue = async ({ actor = 'job:queue' } = {}) => {
    const settings = await loadSettings();
    const summary = { skipped: null, reconciled: 0, synced: 0, resent: 0, payments: null };
    if (!settings.classBillingEnabled) return { ...summary, skipped: 'billing_disabled' };
    if (!(await isQuickbooksConnected())) return { ...summary, skipped: 'quickbooks_disconnected' };

    // One bad record must never stop the rest of the queue.
    const attempt = async (label, id, work) => {
      try {
        return await work();
      } catch (error) {
        log(`queue ${label} failed`, id, errorMessage(error));
        return null;
      }
    };

    const awaiting = await store.listEnrollmentsByStatus('pending_payment', { billingEnabled: true });
    for (const enrollment of awaiting) {
      const outcome = await attempt('reconcile', enrollment.id, () => reconcileEnrollmentBilling(enrollment.id, { actor }));
      if (outcome && outcome.action !== 'skipped') summary.reconciled += 1;
    }

    const pending = await store.listInvoicesByStatus(['pending', 'syncing']);
    for (const invoice of pending.slice(0, QUEUE_SYNC_LIMIT)) {
      const outcome = await attempt('sync', invoice.id, () => syncInvoice(invoice.id, { actor }));
      if (outcome && !outcome.skipped) summary.synced += 1;
    }

    const created = await store.listInvoicesByStatus(['created']);
    const cutoff = Date.parse(clock()) - CREATED_RESEND_AFTER_MS;
    for (const invoice of created.slice(0, QUEUE_SYNC_LIMIT)) {
      if (Date.parse(invoice.updatedAt) > cutoff) continue;
      const outcome = await attempt('resend', invoice.id, () => sendStep(invoice, { actor }));
      if (outcome) summary.resent += 1;
    }

    summary.payments = await syncPayments({ actor });
    return summary;
  };

  return {
    reconcileEnrollmentBilling,
    runBilling,
    syncInvoice,
    retryInvoice,
    resendInvoice,
    syncPayments,
    processQueue
  };
};

module.exports = { createBillingEngine, MAX_SYNC_ATTEMPTS };
