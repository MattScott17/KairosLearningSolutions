'use strict';

// One-time (and safe to repeat) import of existing QuickBooks customers and
// their open invoices, so families can use the parent portal before they
// were ever billed from the kiosk.
//
//   - Read only on the QuickBooks side: it lists customers and open invoices
//     and reads each invoice's pay link. It never creates, changes or emails
//     anything in QuickBooks.
//   - A customer becomes a family keyed by the first email on the customer.
//     Any other emails on it ("mom@x.com, dad@x.com") become extra parent
//     logins, under the same rules as setFamilyParentEmails.
//   - An existing family is never overwritten: only a missing QuickBooks id
//     and new extra parent emails are added.
//   - An open invoice becomes a `sent` kiosk invoice (kind 'imported') with
//     the QuickBooks total split into its lines, so the existing payment sync
//     marks it paid when the parent pays. Invoices the kiosk already knows
//     (by QuickBooks id) are skipped, so running it twice adds nothing.
//
// planQuickbooksImport is pure (unit tested); createQuickbooksImporter does
// the reads and writes (integration tested against the emulator).

const money = require('./money');

const MAX_EXTRA_PARENT_EMAILS = 3;
const MAX_INVOICES_PER_RUN = 500;
const PAY_LINK_CONCURRENCY = 4;
const ADJUSTMENT_DESCRIPTION = 'Tax and other adjustments';

const defaultNormalizeEmail = (email) => String(email || '').trim().toLowerCase();
const defaultIsValidEmail = (email) => /^[^\s@/]+@[^\s@/]+\.[^\s@/]+$/.test(email);

// QuickBooks keeps several addresses in one field, separated by commas.
const parseEmails = (field, normalizeEmail, isValidEmail) => {
  const raw = field && typeof field.Address === 'string' ? field.Address : '';
  const out = [];
  for (const part of raw.split(/[,;\s]+/)) {
    const email = normalizeEmail(part);
    if (email && isValidEmail(email) && !out.includes(email)) out.push(email);
  }
  return out;
};

const customerName = (customer) => {
  const person = [customer.GivenName, customer.FamilyName].filter(Boolean).join(' ').trim();
  return person || String(customer.DisplayName || customer.CompanyName || '').trim() || null;
};

// Signed dollars from QuickBooks to integer cents (money.dollarsNumberToCents
// only takes non-negative amounts).
const toCents = (value, label) => {
  const number = Number(value || 0);
  const cents = money.dollarsNumberToCents(Math.abs(number), label);
  return number < 0 ? -cents : cents;
};

const invoiceLines = (invoice) => {
  const lines = [];
  for (const line of Array.isArray(invoice.Line) ? invoice.Line : []) {
    const type = line && line.DetailType;
    if (type === 'SalesItemLineDetail' || type === 'GroupLineDetail') {
      const itemName = line.SalesItemLineDetail && line.SalesItemLineDetail.ItemRef && line.SalesItemLineDetail.ItemRef.name;
      lines.push({ description: String(line.Description || itemName || 'Item').slice(0, 300), amountCents: toCents(line.Amount, 'Line amount') });
    } else if (type === 'DiscountLineDetail') {
      lines.push({ description: String(line.Description || 'Discount').slice(0, 300), amountCents: -toCents(line.Amount, 'Discount') });
    }
  }
  const totalCents = toCents(invoice.TotalAmt, 'Invoice total');
  const diff = totalCents - lines.reduce((sum, line) => sum + line.amountCents, 0);
  // Tax, shipping or anything else QuickBooks adds: one line, so our total
  // always equals QuickBooks' and the payment sync never flags a mismatch.
  if (diff !== 0) lines.push({ description: ADJUSTMENT_DESCRIPTION, amountCents: diff });
  // Every kiosk total (payment sync, portal, staff views) is a sum of
  // non-negative line amounts. A discount or credit would be a negative line,
  // so such an invoice is stored as one line for its total instead.
  if (lines.some((line) => line.amountCents < 0)) {
    const names = lines.filter((line) => line.amountCents > 0 && line.description !== ADJUSTMENT_DESCRIPTION)
      .map((line) => line.description);
    const description = `${names.length > 0 ? names.join(', ') : 'Invoice'}, after discounts`.slice(0, 300);
    return { lines: [{ description, amountCents: totalCents }], totalCents };
  }
  return { lines, totalCents };
};

// existing: { families: Map<email, data>, parentLogins: Map<email, familyEmail>,
//             knownInvoiceIds: Set<quickbooksInvoiceId> }
const planQuickbooksImport = ({
  customers = [],
  invoices = [],
  existing = {},
  normalizeEmail = defaultNormalizeEmail,
  isValidEmail = defaultIsValidEmail,
  maxExtraParentEmails = MAX_EXTRA_PARENT_EMAILS
}) => {
  const existingFamilies = existing.families || new Map();
  const existingLogins = existing.parentLogins || new Map();
  const knownInvoiceIds = existing.knownInvoiceIds || new Set();

  const byId = new Map(customers.map((customer) => [String(customer.Id), customer]));
  const topOf = (customer) => {
    let current = customer;
    for (let depth = 0; depth < 10 && current && current.ParentRef && byId.has(String(current.ParentRef.value)); depth += 1) {
      current = byId.get(String(current.ParentRef.value));
    }
    return current;
  };
  const emailsOf = (customer) => parseEmails(customer.PrimaryEmailAddr, normalizeEmail, isValidEmail);

  // Sub-customers (QuickBooks "jobs", often one per child) belong to their
  // top-level customer. A top-level customer with no email borrows the first
  // email found on one of its sub-customers.
  const subEmails = new Map();
  for (const customer of customers) {
    const top = topOf(customer);
    if (top === customer) continue;
    const key = String(top.Id);
    if (!subEmails.has(key)) subEmails.set(key, []);
    subEmails.get(key).push(...emailsOf(customer));
  }

  const warnings = [];
  const skippedCustomers = [];
  const familyOfCustomer = new Map(); // top-level customer id -> family email
  const families = new Map(); // family email -> plan entry

  const tops = customers.filter((customer) => topOf(customer) === customer)
    .sort((a, b) => Number(a.Id) - Number(b.Id) || String(a.Id).localeCompare(String(b.Id)));

  for (const customer of tops) {
    const id = String(customer.Id);
    let emails = emailsOf(customer);
    if (emails.length === 0) emails = Array.from(new Set(subEmails.get(id) || []));
    if (emails.length === 0) {
      skippedCustomers.push({ quickbooksCustomerId: id, name: customerName(customer), reason: 'No email in QuickBooks' });
      continue;
    }
    const [primary, ...others] = emails;
    if (existingLogins.has(primary) && !existingFamilies.has(primary)) {
      skippedCustomers.push({
        quickbooksCustomerId: id,
        name: customerName(customer),
        reason: `${primary} already signs in as a parent of ${existingLogins.get(primary)}`
      });
      continue;
    }
    familyOfCustomer.set(id, primary);
    let entry = families.get(primary);
    if (!entry) {
      const current = existingFamilies.get(primary) || null;
      entry = {
        familyEmail: primary,
        contactName: customerName(customer),
        quickbooksCustomerId: id,
        otherCustomerIds: [],
        exists: Boolean(current),
        currentQuickbooksCustomerId: current ? current.quickbooksCustomerId || null : null,
        currentExtraParentEmails: current ? (current.extraParentEmails || []).slice() : [],
        wantedExtraEmails: [],
        newExtraParentEmails: [],
        openInvoiceCount: 0,
        openBalanceCents: 0
      };
      if (entry.exists && entry.currentQuickbooksCustomerId && entry.currentQuickbooksCustomerId !== id) {
        warnings.push(`${primary} is already linked to a different QuickBooks customer in the kiosk. Kept that link.`);
      }
      families.set(primary, entry);
    } else {
      entry.otherCustomerIds.push(id);
    }
    for (const email of others) {
      if (email !== primary && !entry.wantedExtraEmails.includes(email)) entry.wantedExtraEmails.push(email);
    }
  }

  // Extra parent emails: never the main email of another family, never a
  // login of another family, never claimed twice, at most 3 per family.
  const claimed = new Map(); // email -> family email
  for (const [email, familyEmail] of existingLogins) claimed.set(email, familyEmail);
  for (const entry of families.values()) {
    for (const email of entry.wantedExtraEmails) {
      if (entry.currentExtraParentEmails.includes(email)) continue;
      const owner = claimed.get(email);
      if (families.has(email) || existingFamilies.has(email)) {
        warnings.push(`${email} is the main email of another family, so it was not added as a parent login for ${entry.familyEmail}.`);
        continue;
      }
      if (owner && owner !== entry.familyEmail) {
        warnings.push(`${email} already signs in to ${owner}, so it was not added to ${entry.familyEmail}.`);
        continue;
      }
      if (entry.currentExtraParentEmails.length + entry.newExtraParentEmails.length >= maxExtraParentEmails) {
        warnings.push(`${entry.familyEmail} already has ${maxExtraParentEmails} extra parent emails, so ${email} was left out.`);
        continue;
      }
      claimed.set(email, entry.familyEmail);
      entry.newExtraParentEmails.push(email);
    }
  }

  const plannedInvoices = [];
  const skippedInvoices = [];
  let alreadyImported = 0;
  const sortedInvoices = invoices.slice().sort((a, b) => String(a.TxnDate || '').localeCompare(String(b.TxnDate || '')) || Number(a.Id) - Number(b.Id));
  for (const invoice of sortedInvoices) {
    const id = String(invoice.Id);
    if (knownInvoiceIds.has(id)) { alreadyImported += 1; continue; }
    const customer = invoice.CustomerRef && byId.get(String(invoice.CustomerRef.value));
    const familyEmail = customer ? familyOfCustomer.get(String(topOf(customer).Id)) : null;
    const label = invoice.DocNumber ? `#${invoice.DocNumber}` : `id ${id}`;
    if (!familyEmail) {
      skippedInvoices.push({ quickbooksInvoiceId: id, docNumber: invoice.DocNumber || null, reason: customer ? 'Customer has no email' : 'Customer not found or inactive' });
      continue;
    }
    let built;
    let balanceCents;
    try {
      built = invoiceLines(invoice);
      balanceCents = toCents(invoice.Balance, 'Invoice balance');
    } catch (error) {
      skippedInvoices.push({ quickbooksInvoiceId: id, docNumber: invoice.DocNumber || null, reason: `Could not read amounts (${error.message})` });
      continue;
    }
    if (built.totalCents <= 0 || balanceCents <= 0) {
      skippedInvoices.push({ quickbooksInvoiceId: id, docNumber: invoice.DocNumber || null, reason: 'Nothing owed' });
      continue;
    }
    if (balanceCents < built.totalCents) {
      warnings.push(`Invoice ${label} for ${familyEmail} is partly paid. The portal shows the ${money.formatUsd(balanceCents)} still owed.`);
    }
    plannedInvoices.push({
      quickbooksInvoiceId: id,
      quickbooksCustomerId: String(invoice.CustomerRef.value),
      docNumber: invoice.DocNumber || null,
      familyEmail,
      txnDate: invoice.TxnDate || null,
      lines: built.lines,
      totalCents: built.totalCents,
      balanceCents
    });
    const entry = families.get(familyEmail);
    entry.openInvoiceCount += 1;
    entry.openBalanceCents += balanceCents;
  }

  const familyList = Array.from(families.values()).map((entry) => ({
    familyEmail: entry.familyEmail,
    contactName: entry.contactName,
    quickbooksCustomerId: entry.quickbooksCustomerId,
    otherCustomerIds: entry.otherCustomerIds,
    action: entry.exists ? 'update' : 'create',
    linkCustomer: !entry.currentQuickbooksCustomerId,
    newExtraParentEmails: entry.newExtraParentEmails,
    openInvoiceCount: entry.openInvoiceCount,
    openBalanceCents: entry.openBalanceCents
  })).sort((a, b) => String(a.contactName || a.familyEmail).localeCompare(String(b.contactName || b.familyEmail)));

  return {
    families: familyList,
    invoices: plannedInvoices,
    skippedCustomers,
    skippedInvoices,
    warnings,
    summary: {
      customersRead: customers.length,
      familiesToCreate: familyList.filter((family) => family.action === 'create').length,
      familiesToUpdate: familyList.filter((family) => family.action === 'update' && (family.linkCustomer || family.newExtraParentEmails.length > 0)).length,
      extraParentEmails: familyList.reduce((sum, family) => sum + family.newExtraParentEmails.length, 0),
      invoicesToImport: plannedInvoices.length,
      openBalanceCents: plannedInvoices.reduce((sum, invoice) => sum + invoice.balanceCents, 0),
      invoicesAlreadyInKiosk: alreadyImported,
      customersSkipped: skippedCustomers.length,
      invoicesSkipped: skippedInvoices.length
    }
  };
};

// quickbooks: { listActiveCustomers, listOpenInvoices, getInvoiceLink }
const createQuickbooksImporter = ({
  db,
  quickbooks,
  getRealmId,
  clock = () => new Date().toISOString(),
  normalizeEmail = defaultNormalizeEmail,
  isValidEmail = defaultIsValidEmail,
  appendAudit = async () => {},
  log = () => {}
}) => {
  const familyRef = (email) => db.collection('families').doc(normalizeEmail(email));
  const loginRef = (email) => db.collection('parentLogins').doc(normalizeEmail(email));
  const invoiceDocId = (realmId, quickbooksInvoiceId) => `qbo-${String(realmId).replace(/[^A-Za-z0-9_-]/g, '')}-${String(quickbooksInvoiceId).replace(/[^A-Za-z0-9_-]/g, '')}`;

  const readExisting = async () => {
    const [familiesSnap, loginsSnap, invoicesSnap] = await Promise.all([
      db.collection('families').get(),
      db.collection('parentLogins').get(),
      db.collection('invoices').where('quickbooksInvoiceId', '!=', null).select('quickbooksInvoiceId').get()
    ]);
    return {
      families: new Map(familiesSnap.docs.map((doc) => [doc.id, doc.data()])),
      parentLogins: new Map(loginsSnap.docs.map((doc) => [doc.id, normalizeEmail(doc.data().familyEmail)])),
      knownInvoiceIds: new Set(invoicesSnap.docs.map((doc) => String(doc.data().quickbooksInvoiceId)))
    };
  };

  const buildPlan = async () => {
    const [customers, invoices, existing] = await Promise.all([
      quickbooks.listActiveCustomers(),
      quickbooks.listOpenInvoices(),
      readExisting()
    ]);
    return planQuickbooksImport({ customers, invoices, existing, normalizeEmail, isValidEmail });
  };

  const preview = async () => buildPlan();

  const writeFamily = async (family, actorId, now) => {
    const ref = familyRef(family.familyEmail);
    return db.runTransaction(async (tx) => {
      const snap = await tx.get(ref);
      const current = snap.exists ? snap.data() : null;
      const currentExtras = (current && current.extraParentEmails) || [];
      // Re-check every extra email inside the transaction: something may
      // have changed since the plan was made.
      const checks = await Promise.all(family.newExtraParentEmails.map(async (email) => {
        const [login, other] = await Promise.all([tx.get(loginRef(email)), tx.get(familyRef(email))]);
        return { email, login, other };
      }));
      const added = [];
      for (const { email, login, other } of checks) {
        if (currentExtras.includes(email) || added.includes(email)) continue;
        if (other.exists) continue;
        if (login.exists && normalizeEmail(login.data().familyEmail) !== family.familyEmail) continue;
        if (currentExtras.length + added.length >= MAX_EXTRA_PARENT_EMAILS) continue;
        added.push(email);
      }
      const patch = { importedFromQuickbooksAt: now };
      if (!current) {
        patch.contactName = family.contactName || null;
        patch.createdAt = now;
        patch.source = 'quickbooks_import';
      }
      if (!current || !current.quickbooksCustomerId) patch.quickbooksCustomerId = family.quickbooksCustomerId;
      if (added.length > 0) {
        patch.extraParentEmails = currentExtras.concat(added);
        patch.parentEmailsUpdatedAt = now;
        added.forEach((email) => tx.set(loginRef(email), { familyEmail: family.familyEmail, addedBy: actorId, updatedAt: now }));
      }
      tx.set(ref, patch, { merge: true });
      return {
        created: !current,
        changed: !current || Boolean(patch.quickbooksCustomerId) || added.length > 0,
        extraParentEmailsAdded: added.length
      };
    });
  };

  const fetchPayLinks = async (invoices) => {
    const links = new Map();
    let index = 0;
    const worker = async () => {
      while (index < invoices.length) {
        const invoice = invoices[index];
        index += 1;
        try {
          const link = await quickbooks.getInvoiceLink(invoice.quickbooksInvoiceId);
          if (typeof link === 'string' && /^https:\/\//.test(link)) links.set(invoice.quickbooksInvoiceId, link);
        } catch (error) {
          log('pay link read failed', invoice.quickbooksInvoiceId, error && error.message);
        }
      }
    };
    await Promise.all(Array.from({ length: PAY_LINK_CONCURRENCY }, worker));
    return links;
  };

  const run = async ({ actorId }) => {
    const plan = await buildPlan();
    const realmId = await getRealmId();
    if (!realmId) throw new Error('QuickBooks is not connected.');
    const now = clock();
    const result = {
      familiesCreated: 0,
      familiesUpdated: 0,
      extraParentEmailsAdded: 0,
      invoicesImported: 0,
      invoicesWithoutPayLink: 0,
      invoicesAlreadyInKiosk: plan.summary.invoicesAlreadyInKiosk,
      invoicesLeftForNextRun: Math.max(0, plan.invoices.length - MAX_INVOICES_PER_RUN),
      failed: 0,
      warnings: plan.warnings
    };

    for (const family of plan.families) {
      try {
        const written = await writeFamily(family, actorId, now);
        if (written.created) result.familiesCreated += 1;
        else if (written.changed) result.familiesUpdated += 1;
        result.extraParentEmailsAdded += written.extraParentEmailsAdded;
      } catch (error) {
        result.failed += 1;
        log('family import failed', family.familyEmail, error && error.message);
      }
    }

    const batch = plan.invoices.slice(0, MAX_INVOICES_PER_RUN);
    const links = await fetchPayLinks(batch);
    for (const invoice of batch) {
      const payUrl = links.get(invoice.quickbooksInvoiceId) || null;
      const sentAt = invoice.txnDate ? `${invoice.txnDate}T12:00:00.000Z` : now;
      try {
        await db.collection('invoices').doc(invoiceDocId(realmId, invoice.quickbooksInvoiceId)).create({
          kind: 'imported',
          source: 'quickbooks_import',
          familyEmail: invoice.familyEmail,
          feeKey: null,
          runKey: null,
          lines: invoice.lines.map((line, position) => ({
            lineId: `qbo-${position + 1}`, enrollmentId: null, classId: null, periodKey: null,
            description: line.description, qty: 1, unitCents: line.amountCents, amountCents: line.amountCents
          })),
          status: 'sent',
          quickbooksCustomerId: invoice.quickbooksCustomerId,
          quickbooksInvoiceId: invoice.quickbooksInvoiceId,
          quickbooksDocNumber: invoice.docNumber,
          quickbooksRealmId: realmId,
          payUrl,
          importedBalanceCents: invoice.balanceCents,
          quickbooksTotalCents: invoice.totalCents,
          quickbooksBalanceCents: invoice.balanceCents,
          claimedAt: null,
          attempts: 0,
          sendAttempts: 0,
          syncGeneration: 0,
          lastError: null,
          createdAt: now,
          updatedAt: now,
          sentAt,
          paidAt: null,
          lastSyncedAt: null,
          rebilledAt: null,
          acknowledgedAt: null,
          feeWaived: false
        });
        result.invoicesImported += 1;
        if (!payUrl) result.invoicesWithoutPayLink += 1;
      } catch (error) {
        // ALREADY_EXISTS (6): imported by an earlier or parallel run.
        if (error && (error.code === 6 || error.code === 'already-exists')) {
          result.invoicesAlreadyInKiosk += 1;
          continue;
        }
        result.failed += 1;
        log('invoice import failed', invoice.quickbooksInvoiceId, error && error.message);
      }
    }

    await appendAudit({
      actor: `owner:${actorId}`,
      type: 'quickbooks_import',
      detail: {
        familiesCreated: result.familiesCreated,
        familiesUpdated: result.familiesUpdated,
        extraParentEmailsAdded: result.extraParentEmailsAdded,
        invoicesImported: result.invoicesImported,
        failed: result.failed
      }
    });
    return result;
  };

  return { preview, run };
};

module.exports = {
  planQuickbooksImport,
  createQuickbooksImporter,
  parseEmails,
  MAX_INVOICES_PER_RUN,
  ADJUSTMENT_DESCRIPTION
};
