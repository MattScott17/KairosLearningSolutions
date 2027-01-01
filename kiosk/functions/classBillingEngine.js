'use strict';

const crypto = require('node:crypto');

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

// Only failures that retrying cannot fix count against this budget; an
// outage or an expired token never exhausts it. A pending invoice that is
// still unsent after this many days is surfaced as failed instead.
const MAX_SYNC_ATTEMPTS = 8;
const MAX_PENDING_DAYS = 7;
const CREATED_RESEND_AFTER_MS = 15 * 60 * 1000;
const DEFAULT_RUN_LIMIT = 40;
const QUEUE_SYNC_LIMIT = 25;

const E = states.ENROLLMENT_EVENTS;
const V = states.INVOICE_EVENTS;

const errorMessage = (error) => (error && error.message ? String(error.message).slice(0, 500) : 'Unknown error');

// QuickBooks says a reference on the invoice is bad. Which one decides what
// to refresh: a customer id (customer deleted/merged, or a different
// QuickBooks company) or an item id (deleted/renamed item, or ids cached from
// a previous company).
const isInvalidReference = (error) => (
  error instanceof QuickbooksError
  && error.kind === 'validation'
  && (error.code === '2500' || /invalid reference|itemref|customerref/i.test(error.message))
);
// The fault names the offending element ("CustomerRef" / "ItemRef"); the
// message text is generic ("...accounts, customers, items, vendors...") so it
// cannot be used to tell them apart.
const isCustomerReference = (error) => (
  /customer/i.test(String(error.element || ''))
  || (!error.element && /customerref|customer id|customer \d/i.test(error.message))
);
const isInfrastructureError = (error) => (
  error instanceof QuickbooksError && (error.kind === 'transient' || error.kind === 'auth')
);

const createBillingEngine = ({
  store,
  quickbooks,
  getSettings,
  isQuickbooksConnected,
  ensureCustomer,
  getItemIds,
  invalidateItemIds = async () => {},
  invalidateCustomer = async () => {},
  getRealmId = async () => null,
  getToday,
  clock = () => new Date().toISOString(),
  log = () => {}
}) => {
  const loadSettings = async () => billing.normalizeBillingSettings(await getSettings());

  // Item ids are re-read from the cache at most once per engine (one run);
  // dropping them forces a fresh lookup.
  let memoItemIds = null;
  const resolveItemIds = async () => {
    if (!memoItemIds) memoItemIds = await getItemIds();
    return memoItemIds;
  };

  // ----------------------------------------------------------------- fees ---

  // The fee level for a student's school year. Several classes can carry
  // different levels for the same student/year; the fee is one amount, so the
  // rule must not depend on which class happens to reconcile first: the
  // highest configured level among the student's awaiting enrollments wins
  // (ties broken by level id).
  const chooseFeeTier = async (enrollment, settings) => {
    const siblings = await store.listEnrollmentsByFeeKey(enrollment.registrationFeeKey, 'pending_payment');
    const candidates = siblings.some((item) => item.id === enrollment.id) ? siblings : [...siblings, enrollment];
    let chosen = null;
    let missing = false;
    for (const item of candidates) {
      const cls = await store.getClass(item.classId);
      const tier = cls ? billing.resolveFeeTier(cls, settings) : null;
      if (!tier) {
        missing = true;
        continue;
      }
      if (!chosen || tier.amountCents > chosen.amountCents
        || (tier.amountCents === chosen.amountCents && tier.id < chosen.id)) {
        chosen = tier;
      }
    }
    return { tier: chosen, missing };
  };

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

    let fee = await store.getFee(enrollment.registrationFeeKey);

    // A fee that has not reached the family yet follows the highest level
    // among the student's classes, whichever order they were enrolled in.
    const upgradable = fee && ((fee.status === 'waived' && fee.automatic === true) || fee.status === 'invoiced');
    if (upgradable && settings.tiersConfigured) {
      const { tier } = await chooseFeeTier(enrollment, settings);
      if (tier && tier.amountCents > 0) {
        const parsedKey = billing.parseRegistrationFeeKey(enrollment.registrationFeeKey);
        const upgraded = await store.upgradeFee({
          studentId: enrollment.studentId,
          studentName: enrollment.studentName,
          familyEmail: enrollment.familyEmail,
          schoolYear: enrollment.schoolYear || (parsedKey && parsedKey.schoolYear),
          tierId: tier.id,
          amountCents: tier.amountCents,
          actor
        });
        if (upgraded.upgraded) return { action: 'fee_invoiced', reason: 'fee_raised', invoiceId: upgraded.invoiceId };
      }
    }
    fee = fee || null;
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

    if (!settings.tiersConfigured) return { action: 'skipped', reason: 'fee_levels_not_configured' };
    if (!(await isQuickbooksConnected())) return { action: 'skipped', reason: 'quickbooks_disconnected' };

    const { tier, missing } = await chooseFeeTier(enrollment, settings);
    if (!tier) {
      if (!enrollment.feeTierMissingAt) {
        await store.markFeeTierMissing(enrollment.id);
        await store.appendAuditEvent({
          actor, type: 'fee_tier_missing', classId: enrollment.classId, enrollmentId,
          studentId: enrollment.studentId, detail: { missing }
        });
      }
      return { action: 'skipped', reason: 'fee_tier_missing' };
    }

    const parsed = billing.parseRegistrationFeeKey(enrollment.registrationFeeKey);
    const schoolYear = enrollment.schoolYear || (parsed && parsed.schoolYear);

    // A free level means there is nothing to invoice or wait for.
    if (tier.amountCents === 0) {
      const waived = await store.waiveRegistrationFee({
        studentId: enrollment.studentId,
        familyEmail: enrollment.familyEmail,
        schoolYear,
        reason: 'No registration fee at this fee level.',
        automatic: true,
        actor
      });
      return { action: 'fee_not_required', reason: null, activated: waived.activated };
    }

    const created = await store.createRegistrationFeeInvoice({
      studentId: enrollment.studentId,
      studentName: enrollment.studentName,
      familyEmail: enrollment.familyEmail,
      schoolYear,
      tierId: tier.id,
      amountCents: tier.amountCents,
      actor
    });
    return {
      action: created.created ? 'fee_invoiced' : 'skipped',
      reason: created.created ? null : 'fee_exists',
      invoiceId: created.created ? created.invoice.id : created.fee.invoiceId
    };
  };

  // ---------------------------------------------------------- tuition run ---

  // Plans (and, unless dryRun, executes) a billing run. The dry run goes
  // through exactly the same selection, pricing, grouping and payload
  // building as a real run and stops only at the persistence boundary. It
  // also runs while invoicing is switched off — reporting that fact in
  // `notices` — so the owner can see what turning it on would do.
  const runBilling = async ({
    dryRun = false, limit = DEFAULT_RUN_LIMIT, actor = 'job:billing', deadlineMs = null
  } = {}) => {
    const settings = await loadSettings();
    const connected = await isQuickbooksConnected();
    const result = {
      dryRun, todayStr: null, invoices: [], blocked: [], created: 0, remaining: 0, skipped: null, notices: []
    };
    if (!settings.classBillingEnabled) result.notices.push('billing_disabled');
    if (!connected) result.notices.push('quickbooks_disconnected');
    if (!dryRun) {
      if (!settings.classBillingEnabled) return { ...result, skipped: 'billing_disabled' };
      if (!connected) return { ...result, skipped: 'quickbooks_disconnected' };
    }

    const todayStr = getToday(settings.timezone);
    // An unusable "today" would make every future period look due.
    if (!billing.isDateString(todayStr)) {
      throw new Error('Could not work out today’s date for the studio timezone.');
    }
    result.todayStr = todayStr;

    const [active, dropped, billingOff] = await Promise.all([
      store.listEnrollmentsByStatus('active', { billingEnabled: true }),
      store.listEnrollmentsByStatus('dropped', { billingEnabled: true }),
      dryRun ? store.listEnrollmentsByStatus('active', { billingEnabled: false }) : []
    ]);
    result.billingOffEnrollments = billingOff.length;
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

    // family -> { lines, enrollmentIds }. Planning only: the lines are
    // recomputed from fresh data inside the write transaction.
    const byFamily = new Map();
    for (const enrollment of candidates) {
      // Planning reads per enrollment; leave time to actually create invoices.
      if (deadlineMs !== null && Date.now() > deadlineMs - 90000) break;
      try {
        const cls = await getClassCached(enrollment.classId);
        if (!cls) continue;

        const fee = enrollment.registrationFeeKey ? await getFeeCached(enrollment.registrationFeeKey) : null;
        const feeSettled = fee && (fee.status === 'paid' || fee.status === 'waived');
        if (!feeSettled) {
          // A dropped student whose fee is not settled is not billed (yet).
          // They stay candidates — settling the fee later, by any route,
          // makes what they attended billable — but they are not something
          // staff can act on from this list.
          if (enrollment.status === 'dropped') continue;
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
          cls, enrollment, todayStr, billedPeriodKeys, leadDays: settings.invoiceLeadDays
        });

        if (enrollment.status === 'dropped' && !dryRun
          && !billing.hasRemainingBillable({ cls, enrollment, billedPeriodKeys, leadDays: settings.invoiceLeadDays })) {
          await store.markBillingSettled(enrollment.id, { classId: cls.id, classUpdatedAt: cls.updatedAt || null });
        }
        if (lines.length === 0) continue;

        const email = enrollment.familyEmail;
        if (!byFamily.has(email)) byFamily.set(email, { lines: [], enrollmentIds: new Set() });
        const family = byFamily.get(email);
        family.lines.push(...lines);
        family.enrollmentIds.add(enrollment.id);
      } catch (error) {
        // One malformed class/enrollment must not stop everyone else's run.
        log('billing plan failed for enrollment', enrollment.id, errorMessage(error));
        result.blocked.push({
          enrollmentId: enrollment.id,
          studentName: enrollment.studentName,
          className: enrollment.className,
          code: 'plan_failed',
          message: 'Could not work out what this student owes — check the class settings.'
        });
      }
    }

    const itemIds = dryRun ? { tuition: 'ITEM_TUITION', registration: 'ITEM_REGISTRATION' } : null;
    const families = Array.from(byFamily.entries()).sort(([a], [b]) => (a < b ? -1 : 1));
    result.remaining = Math.max(0, families.length - limit);

    for (const [index, [familyEmail, family]] of families.slice(0, limit).entries()) {
      // Stop cleanly before the function's own timeout; whatever is left is
      // reported as `remaining` and picked up by the next run.
      if (deadlineMs !== null && Date.now() > deadlineMs) {
        result.remaining = families.length - index;
        break;
      }
      try {
        const totalCents = money.sumCents(family.lines.map((line) => line.amountCents));
        if (dryRun) {
          // The same line shape the real invoice record stores (no billOn).
          const storedShape = family.lines.map(({ billOn, ...line }) => line); // eslint-disable-line no-unused-vars
          const payload = billing.buildQuickbooksInvoicePayload({
            invoice: { id: 'NEW', familyEmail, lines: storedShape },
            customerId: 'CUSTOMER',
            itemIds,
            requestId: billing.buildRequestId('NEW', 0)
          });
          result.invoices.push({
            familyEmail, lines: storedShape, totalCents, payload: payload.body, requestId: payload.requestId
          });
          continue;
        }

        const created = await store.createTuitionInvoice({
          familyEmail,
          enrollmentIds: Array.from(family.enrollmentIds),
          todayStr,
          leadDays: settings.invoiceLeadDays,
          runKey: todayStr,
          actor
        });
        if (!created.created) continue;
        result.created += 1;
        const recordedTotal = money.sumCents(created.invoice.lines.map((line) => line.amountCents));
        result.invoices.push({
          familyEmail, lines: created.invoice.lines, totalCents: recordedTotal, invoiceId: created.invoice.id
        });
        try {
          await syncInvoice(created.invoice.id, { actor });
        } catch (error) {
          // The invoice record exists; the queue job will pick it up again.
          log('sync after run failed', created.invoice.id, errorMessage(error));
        }
      } catch (error) {
        log('billing run failed for a family', errorMessage(error));
      }
    }
    return result;
  };

  // ------------------------------------------------------- QuickBooks sync ---

  // Emails an invoice that exists in QuickBooks. The QuickBooks calls are
  // wrapped; the resulting state change is applied (and any store error
  // surfaces) outside that wrapper, so a persistence failure is never
  // mistaken for a failed send. An invoice whose QuickBooks total differs
  // from ours is held — never auto-sent — until staff explicitly resend it.
  const sendStep = async (invoiceIn, { actor, force = false }) => {
    // Claim first: a stale list, a second worker, or staff clicking while the
    // queue runs must never email the same invoice twice or send a held one.
    const claim = await store.claimInvoiceForSend({ invoiceId: invoiceIn.id, force });
    if (!claim.ok) {
      return { invoice: claim.invoice || invoiceIn, held: true, reason: claim.reason };
    }
    let applied = false;
    try {
      return await sendClaimed(claim.invoice, { actor }, () => { applied = true; });
    } finally {
      if (!applied) await store.releaseInvoiceSend(invoiceIn.id);
    }
  };

  const sendClaimed = async (invoice, { actor }, markApplied) => {
    // Created in a different QuickBooks company than the one connected now:
    // its id means something else here, so never act on it.
    if (invoice.quickbooksRealmId) {
      const connectedRealm = await getRealmId();
      if (connectedRealm && invoice.quickbooksRealmId !== connectedRealm) return { invoice, held: true };
    }
    let event;
    let patch;
    try {
      const statuses = await quickbooks.getInvoiceStatuses([invoice.quickbooksInvoiceId]);
      const known = statuses.get(String(invoice.quickbooksInvoiceId));
      // Voided or already paid in QuickBooks: never email it. The payment
      // sync settles its status.
      if (known && (known.totalCents === 0 || known.balanceCents === 0)) {
        return { invoice, held: true };
      }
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
      patch = { payUrl: payUrl || null, lastError: null, sendClaimedAt: null };
    } catch (error) {
      // An outage or lapsed token is not this invoice's fault and must not
      // use up its send attempts.
      event = isInfrastructureError(error) ? V.SEND_DEFERRED : V.SEND_FAILED;
      patch = { lastError: errorMessage(error), sendClaimedAt: null };
    }
    const result = await store.applyInvoiceEvent({ invoiceId: invoice.id, event, patch, actor });
    markApplied();
    return result;
  };

  // The request id is tied to the references the body carries: a retry with
  // the same references replays the same id (so a create that actually
  // landed is returned, not duplicated), while a body built on refreshed
  // references gets a new id.
  const referenceRequestId = (claimed, customerId, itemIds) => billing.buildRequestId(
    claimed.id,
    `${claimed.syncGeneration || 0}h${crypto.createHash('sha1')
      .update(JSON.stringify([
        customerId, itemIds.tuition, itemIds.registration, claimed.familyEmail,
        (claimed.lines || []).map((line) => [line.lineId, line.description, line.qty, line.unitCents, line.amountCents])
      ])).digest('hex').slice(0, 8)}`
  );

  const createInQuickbooks = async (claimed) => {
    // An earlier try may have reached QuickBooks with only the answer lost.
    // The request id catches that for an identical retry, but not once the
    // customer changed or staff pressed Retry, and then the family would be
    // billed twice. So look for it first.
    if (claimed.firstTriedAt) {
      const existing = await quickbooks.findInvoiceByNote(billing.invoiceNote(claimed.id), claimed.firstTriedAt);
      if (existing) {
        return {
          created: existing,
          payload: { totalCents: money.sumCents(claimed.lines.map((line) => line.amountCents)) },
          customerId: existing.customerId,
          requestId: null
        };
      }
    }
    const attemptCreate = async () => {
      const customerId = await ensureCustomer(claimed.familyEmail);
      const itemIds = await resolveItemIds();
      const id = referenceRequestId(claimed, customerId, itemIds);
      const payload = billing.buildQuickbooksInvoicePayload({
        invoice: claimed, customerId, itemIds, requestId: id
      });
      const created = await quickbooks.createInvoice({ body: payload.body, requestId: id });
      return { created, payload, customerId, requestId: id };
    };
    try {
      return await attemptCreate();
    } catch (error) {
      if (!isInvalidReference(error)) throw error;
      // A stale reference: refresh whichever it was and try once more.
      if (isCustomerReference(error)) {
        await invalidateCustomer(claimed.familyEmail);
      } else {
        memoItemIds = null;
        await invalidateItemIds();
      }
      return attemptCreate();
    }
  };

  // Claims a pending invoice, creates it in QuickBooks (idempotently), then
  // emails it. Every failure lands in a defined state with lastError set.
  const syncInvoice = async (invoiceId, { actor = 'job:billing' } = {}) => {
    const claimed = await store.claimInvoiceForSync({ invoiceId, actor });
    if (!claimed) return { skipped: true };

    const requestId = billing.buildRequestId(claimed.id, claimed.syncGeneration || 0);
    let outcome;
    try {
      outcome = await createInQuickbooks(claimed);
    } catch (error) {
      const message = errorMessage(error);
      // Our own inconsistent data, or a request QuickBooks will always
      // reject, cannot be fixed by retrying. Everything else (outage, rate
      // limit, expired token, unknown) is transient and is NOT charged
      // against the attempt budget.
      const permanent = error instanceof billing.BillingDataError
        || (error instanceof QuickbooksError && (error.kind === 'validation' || error.kind === 'not_found'));
      const ageDays = (Date.parse(clock()) - Date.parse(claimed.createdAt)) / 86400000;
      const giveUp = permanent
        || (claimed.attempts || 0) >= MAX_SYNC_ATTEMPTS
        || ageDays > MAX_PENDING_DAYS;
      log('invoice sync failed', claimed.id, message);
      const failed = await store.applyInvoiceEvent({
        invoiceId: claimed.id,
        event: giveUp ? V.VALIDATION_ERROR : V.TRANSIENT_ERROR,
        patch: {
          lastError: message,
          ...(permanent ? {} : { attempts: Math.max(0, (claimed.attempts || 1) - 1) })
        },
        actor,
        quickbooksRequestId: requestId
      });
      return { skipped: false, invoice: failed.invoice, failed: true };
    }

    const { created, payload, customerId } = outcome;
    const realmId = await getRealmId();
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
        quickbooksCustomerId: customerId ? String(customerId) : null,
        quickbooksInvoiceId: created.id,
        quickbooksDocNumber: created.docNumber,
        quickbooksRealmId: realmId || null,
        quickbooksTotalCents: created.totalCents,
        quickbooksBalanceCents: created.totalCents,
        lastError: created.totalCents !== payload.totalCents
          ? 'QuickBooks total differs from ours — review the invoice before it is emailed.'
          : null
      },
      actor,
      quickbooksRequestId: outcome.requestId
    });
    let flagged = created.totalCents !== payload.totalCents
      ? { ...after.invoice, amountMismatch: true }
      : after.invoice;

    // The fee may have been waived while QuickBooks was creating this
    // invoice (the claim-time check cannot see that): hold it, never email it.
    if (claimed.kind === 'registration' && claimed.feeKey) {
      const fee = await store.getFee(claimed.feeKey);
      if (fee && fee.status !== 'invoiced' && fee.status !== 'paid') {
        await store.flagInvoiceFeeWaived(claimed.id);
        flagged = { ...flagged, feeWaived: true };
      }
    }
    const sent = await sendStep(flagged, { actor });
    return { skipped: false, invoice: sent.invoice };
  };

  // Staff "Retry" on a failed invoice. A failure after QuickBooks already
  // created the invoice only needs re-sending.
  const retryInvoice = async (invoiceId, { actor }) => {
    const retried = await store.applyInvoiceEvent({ invoiceId, event: V.STAFF_RETRY, actor });
    if (retried.invoice.status === 'created') {
      return sendStep(retried.invoice, { actor, force: true });
    }
    return syncInvoice(invoiceId, { actor });
  };

  // Staff "Resend" for an invoice that exists in QuickBooks but may not have
  // been emailed (or should be emailed again).
  const resendInvoice = async (invoiceId, { actor }) => {
    const invoice = await store.getInvoice(invoiceId);
    if (!invoice || !invoice.quickbooksInvoiceId) {
      return { skipped: true, reason: 'not_in_quickbooks' };
    }
    if (invoice.status === 'created') {
      return sendStep(invoice, { actor, force: true });
    }
    if (invoice.status === 'sent') {
      // Never re-email an invoice from another company, or one that has been
      // paid or removed since our last payment check.
      const realmId = await getRealmId();
      if (invoice.quickbooksRealmId && realmId && invoice.quickbooksRealmId !== realmId) {
        return { skipped: true, reason: 'other_company' };
      }
      const live = await quickbooks.getInvoiceStatus(invoice.quickbooksInvoiceId);
      if (!live || live.balanceCents === 0) {
        return { skipped: true, reason: 'not_payable' };
      }
      await quickbooks.sendInvoice(invoice.quickbooksInvoiceId, invoice.familyEmail);
      await store.appendAuditEvent({
        actor, type: 'invoice_resent', invoiceId, quickbooksInvoiceId: invoice.quickbooksInvoiceId
      });
      return { skipped: false, invoice };
    }
    return { skipped: true, reason: `status_${invoice.status}` };
  };

  // ------------------------------------------------------ payment status ---

  const syncOnePayment = async (invoice, status, summary, actor) => {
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

    // Kept on the invoice so the parent portal shows what is still owed after
    // a part payment, a credit, or a change made in QuickBooks.
    await store.recordQuickbooksAmounts(invoice, status);

    if (status.totalCents === 0 && ourTotal > 0) {
      await store.applyInvoiceEvent({
        invoiceId: invoice.id, event: V.VOIDED, patch: { lastError: 'Voided in QuickBooks.' }, actor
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
  };

  const syncPayments = async ({ actor = 'job:billing', deadlineMs = null } = {}) => {
    const open = (await store.listInvoicesByStatus(['created', 'sent']))
      .filter((invoice) => invoice.quickbooksInvoiceId);
    const summary = {
      checked: open.length, paid: 0, voided: 0, activated: 0, mismatched: 0, failed: 0, otherCompany: 0
    };
    if (open.length === 0) return summary;

    // An invoice created in another QuickBooks company is never judged
    // against this one (the same id could be an unrelated, paid invoice).
    const realmId = await getRealmId();
    const current = open.filter((invoice) => {
      const foreign = Boolean(invoice.quickbooksRealmId && realmId && invoice.quickbooksRealmId !== realmId);
      if (foreign) summary.otherCompany += 1;
      return !foreign;
    });

    let statuses = new Map();
    try {
      statuses = await quickbooks.getInvoiceStatuses(current.map((invoice) => invoice.quickbooksInvoiceId));
    } catch (error) {
      // A failing batch falls back to reading each invoice on its own below.
      log('batch invoice status failed', errorMessage(error));
    }

    // Each invoice is isolated: one deleted/odd invoice must never stop the
    // payments of everyone behind it.
    for (const invoice of current) {
      // The rest is picked up by the next scheduled sync.
      if (deadlineMs !== null && Date.now() > deadlineMs) break;
      try {
        let status = statuses.get(String(invoice.quickbooksInvoiceId)) || null;
        if (!status) {
          // Absent from the batch query: confirm with a direct read before
          // concluding it was deleted in QuickBooks.
          status = await quickbooks.getInvoiceStatus(invoice.quickbooksInvoiceId);
          if (!status) {
            await store.applyInvoiceEvent({
              invoiceId: invoice.id, event: V.MISSING_IN_QUICKBOOKS,
              patch: { lastError: 'No longer found in QuickBooks.' }, actor
            });
            summary.voided += 1;
            continue;
          }
        }
        await syncOnePayment(invoice, status, summary, actor);
      } catch (error) {
        summary.failed += 1;
        log('payment sync failed for invoice', invoice.id, errorMessage(error));
      }
    }
    return summary;
  };

  // The 15-minute queue: fees → pending invoices → stale created invoices →
  // payments. Each stage is independent and bounded.
  const processQueue = async ({ actor = 'job:queue', deadlineMs = null } = {}) => {
    const outOfTime = () => deadlineMs !== null && Date.now() > deadlineMs;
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
      if (outOfTime()) break;
      const outcome = await attempt('reconcile', enrollment.id, () => reconcileEnrollmentBilling(enrollment.id, { actor }));
      if (outcome && outcome.action !== 'skipped') summary.reconciled += 1;
    }

    // Least recently attempted first, so invoices that keep failing rotate
    // to the back instead of starving the rest.
    const stamp = (invoice) => invoice.updatedAt || invoice.createdAt || '';
    const byAge = (a, b) => (stamp(a) < stamp(b) ? -1 : 1);
    const pending = (await store.listInvoicesByStatus(['pending', 'syncing'])).sort(byAge);
    for (const invoice of pending.slice(0, QUEUE_SYNC_LIMIT)) {
      if (outOfTime()) break;
      const outcome = await attempt('sync', invoice.id, () => syncInvoice(invoice.id, { actor }));
      if (outcome && !outcome.skipped) summary.synced += 1;
    }

    const created = (await store.listInvoicesByStatus(['created'])).sort(byAge);
    const cutoff = Date.parse(clock()) - CREATED_RESEND_AFTER_MS;
    // Filter first: held or too-recent invoices must not use up the slots.
    const resendable = created.filter((invoice) => (
      Date.parse(invoice.updatedAt) <= cutoff && !invoice.amountMismatch && !invoice.feeWaived
    ));
    for (const invoice of resendable.slice(0, QUEUE_SYNC_LIMIT)) {
      if (outOfTime()) break;
      const outcome = await attempt('resend', invoice.id, () => sendStep(invoice, { actor }));
      if (outcome && !outcome.held && outcome.invoice && outcome.invoice.status === 'sent') summary.resent += 1;
    }

    summary.payments = await attempt('payments', 'all', () => syncPayments({ actor, deadlineMs }));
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

module.exports = { createBillingEngine };
