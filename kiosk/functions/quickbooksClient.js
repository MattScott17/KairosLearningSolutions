'use strict';

// The only code that talks to QuickBooks Online about invoices and items.
//
//   - Access tokens come from an injected getAccessToken() (index.js passes
//     getValidQuickbooksAccessToken, unchanged), so token refresh/rotation
//     stays in one place.
//   - It receives an already-built request body (classBilling
//     .buildQuickbooksInvoicePayload) — no money conversion of its own except
//     reading QuickBooks' returned amounts back into integer cents via money.
//   - Every request has a timeout, every create carries a `requestid`, and
//     every failure is normalized to a QuickbooksError with a `kind`.
//   - It never retries. Retry policy belongs to the scheduled queue job.

const money = require('./money');

const DEFAULT_TIMEOUT_MS = 20000;
const MINOR_VERSION = 75;
const STATUS_QUERY_CHUNK = 30;
const DUPLICATE_NAME_CODE = '6240';
const OBJECT_NOT_FOUND_CODE = '610';

class QuickbooksError extends Error {
  // kind: 'transient' (retry later) | 'validation' (will not succeed as-is)
  //       | 'auth' (connection problem) | 'not_found'
  constructor(kind, message, { status = null, code = null, element = null } = {}) {
    super(message);
    this.name = 'QuickbooksError';
    this.kind = kind;
    this.status = status;
    this.code = code;
    // Which part of the request QuickBooks objected to ("CustomerRef", ...).
    this.element = element;
  }
}

const classifyStatus = (status) => {
  if (status === 401 || status === 403) return 'auth';
  if (status === 404) return 'not_found';
  if (status === 408 || status === 429 || status >= 500) return 'transient';
  return 'validation';
};

// Gateway-level failures (401, 429) can use lower-case keys.
const readFault = (data) => {
  const fault = data && (data.Fault || data.fault);
  const list = fault && (fault.Error || fault.error);
  const error = Array.isArray(list) ? list[0] : null;
  if (!error) return { message: null, code: null, element: null };
  const message = error.Message || error.message;
  const detail = error.Detail || error.detail;
  return {
    message: [message, detail].filter(Boolean).join(' — ') || null,
    code: error.code ? String(error.code) : null,
    element: error.element ? String(error.element) : null
  };
};

const escapeQueryLiteral = (value) => String(value).replace(/\\/g, '\\\\').replace(/'/g, "\\'");

const createQuickbooksInvoiceClient = ({
  getAccessToken,
  fetchImpl = fetch,
  baseUrl,
  timeoutMs = DEFAULT_TIMEOUT_MS
}) => {
  if (typeof getAccessToken !== 'function') throw new Error('getAccessToken is required.');
  if (!baseUrl) throw new Error('baseUrl is required.');

  const request = async (method, path, { query = {}, body, headers = {} } = {}) => {
    // A failed token read/refresh is a connection problem, not this
    // request's fault: report it as one so callers never count it against an
    // invoice.
    let credentials;
    try {
      credentials = await getAccessToken();
    } catch (error) {
      const refused = error && (error.code === 'failed-precondition' || error.code === 'unauthenticated');
      throw new QuickbooksError(
        refused ? 'auth' : 'transient',
        refused
          ? 'QuickBooks needs to be reconnected.'
          : `QuickBooks could not be reached: ${error && error.message}`
      );
    }
    const { accessToken, realmId } = credentials;
    const params = new URLSearchParams({ minorversion: String(MINOR_VERSION), ...query });
    const url = `${baseUrl}/v3/company/${realmId}/${path}?${params.toString()}`;

    // One timeout covers the whole exchange — connecting AND reading the
    // body — so a stalled response can never hang a billing run.
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    let response;
    let data = null;
    try {
      response = await fetchImpl(url, {
        method,
        headers: {
          Authorization: `Bearer ${accessToken}`,
          Accept: 'application/json',
          ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
          ...headers
        },
        body: body !== undefined ? JSON.stringify(body) : undefined,
        signal: controller.signal
      });
      try {
        data = await response.json();
      } catch (parseError) {
        if (parseError && parseError.name === 'AbortError') throw parseError;
        data = null;
      }
    } catch (error) {
      const timedOut = error && error.name === 'AbortError';
      throw new QuickbooksError('transient', timedOut ? 'QuickBooks did not respond in time.' : `QuickBooks could not be reached: ${error && error.message}`);
    } finally {
      clearTimeout(timer);
    }

    if (!response.ok) {
      const fault = readFault(data);
      // QuickBooks Online reports a missing entity as a validation fault
      // with code 610 ("Object Not Found"), not always as HTTP 404.
      const kind = fault.code === OBJECT_NOT_FOUND_CODE ? 'not_found' : classifyStatus(response.status);
      throw new QuickbooksError(
        kind,
        fault.message || `QuickBooks returned ${response.status}.`,
        { status: response.status, code: fault.code, element: fault.element }
      );
    }
    if (data && data.Fault) {
      const fault = readFault(data);
      const kind = fault.code === OBJECT_NOT_FOUND_CODE ? 'not_found' : 'validation';
      throw new QuickbooksError(kind, fault.message || 'QuickBooks rejected the request.', { code: fault.code, element: fault.element });
    }
    return data || {};
  };

  const runQuery = async (statement) => {
    const data = await request('GET', 'query', { query: { query: statement } });
    return data.QueryResponse || {};
  };

  // A plain query returns only Active records, but an inactive item still
  // owns its name (creating another fails with a duplicate-name fault), so
  // look at both and bring an inactive item back.
  const findItemIdByName = async (name) => {
    const found = await runQuery(
      `select * from Item where Name = '${escapeQueryLiteral(name)}' and Active in (true,false)`
    );
    const item = (found.Item || [])[0];
    if (!item) return null;
    if (item.Active === false) {
      await request('POST', 'item', { body: { Id: String(item.Id), SyncToken: item.SyncToken, Active: true, sparse: true } });
    }
    return String(item.Id);
  };

  // Prefer an obviously-right services/tuition account over whichever income
  // account happens to be listed first (e.g. "Uncategorized Income").
  const PREFERRED_INCOME_NAME = /^(services?|tuition|sales|class(es)? (income|revenue))$/i;
  const findIncomeAccountId = async () => {
    const found = await runQuery("select * from Account where AccountType = 'Income' maxresults 50");
    const accounts = found.Account || [];
    const preferred = accounts.find((account) => PREFERRED_INCOME_NAME.test(String(account.Name || '').trim()));
    const account = preferred || accounts[0];
    return account ? String(account.Id) : null;
  };

  // Finds the service item by name, creating it against the first income
  // account when missing. A concurrent creator that wins the race surfaces as
  // a duplicate-name fault; we then re-read instead of failing.
  const ensureItem = async (name) => {
    const existing = await findItemIdByName(name);
    if (existing) return existing;

    const incomeAccountId = await findIncomeAccountId();
    if (!incomeAccountId) {
      throw new QuickbooksError('validation', 'QuickBooks has no income account to attach the invoice items to.');
    }
    try {
      const created = await request('POST', 'item', {
        body: { Name: name, Type: 'Service', IncomeAccountRef: { value: incomeAccountId } }
      });
      return String(created.Item.Id);
    } catch (error) {
      if (error instanceof QuickbooksError && error.code === DUPLICATE_NAME_CODE) {
        const raced = await findItemIdByName(name);
        if (raced) return raced;
      }
      throw error;
    }
  };

  const createInvoice = async ({ body, requestId }) => {
    if (!requestId) throw new Error('requestId is required.');
    const data = await request('POST', 'invoice', { query: { requestid: requestId }, body });
    const invoice = data.Invoice;
    if (!invoice || !invoice.Id) {
      throw new QuickbooksError('validation', 'QuickBooks did not return the created invoice.');
    }
    return {
      id: String(invoice.Id),
      docNumber: invoice.DocNumber || null,
      totalCents: money.dollarsNumberToCents(invoice.TotalAmt, 'Invoice total')
    };
  };

  const sendInvoice = async (invoiceId, email) => {
    const data = await request('POST', `invoice/${encodeURIComponent(invoiceId)}/send`, {
      query: { sendTo: email },
      headers: { 'Content-Type': 'application/octet-stream' }
    });
    const invoice = data.Invoice || {};
    return { emailStatus: invoice.EmailStatus || null };
  };

  const getInvoiceLink = async (invoiceId) => {
    const data = await request('GET', `invoice/${encodeURIComponent(invoiceId)}`, { query: { include: 'invoiceLink' } });
    return (data.Invoice && data.Invoice.InvoiceLink) || null;
  };

  const readInvoiceStatus = (invoice) => ({
    id: String(invoice.Id),
    totalCents: money.dollarsNumberToCents(invoice.TotalAmt, 'Invoice total'),
    balanceCents: money.dollarsNumberToCents(invoice.Balance, 'Invoice balance'),
    emailStatus: invoice.EmailStatus || null
  });

  // Map of invoiceId -> { totalCents, balanceCents, emailStatus } for every
  // id QuickBooks still has. Ids it no longer returns are simply absent.
  const getInvoiceStatuses = async (invoiceIds) => {
    const statuses = new Map();
    const ids = Array.from(new Set(invoiceIds.map(String)));
    for (let index = 0; index < ids.length; index += STATUS_QUERY_CHUNK) {
      const chunk = ids.slice(index, index + STATUS_QUERY_CHUNK);
      const list = chunk.map((id) => `'${escapeQueryLiteral(id)}'`).join(',');
      const found = await runQuery(`select * from Invoice where Id in (${list})`);
      for (const invoice of found.Invoice || []) {
        // One invoice QuickBooks returns in an odd shape must not hide the
        // others: it is simply left out (the caller then reads it singly).
        try {
          statuses.set(String(invoice.Id), readInvoiceStatus(invoice));
        } catch {
          continue;
        }
      }
    }
    return statuses;
  };

  // Single read used to confirm an invoice really is gone before voiding.
  const getInvoiceStatus = async (invoiceId) => {
    try {
      const data = await request('GET', `invoice/${encodeURIComponent(invoiceId)}`);
      return data.Invoice ? readInvoiceStatus(data.Invoice) : null;
    } catch (error) {
      if (error instanceof QuickbooksError && error.kind === 'not_found') return null;
      throw error;
    }
  };

  // Every record a query matches, a page at a time (QuickBooks returns at
  // most 1000 per request). maxRecords stops a runaway read.
  const queryAll = async (entity, where, { pageSize = 1000, maxRecords = 5000 } = {}) => {
    const all = [];
    for (let start = 1; all.length < maxRecords; start += pageSize) {
      const found = await runQuery(`select * from ${entity}${where ? ` where ${where}` : ''} startposition ${start} maxresults ${pageSize}`);
      const page = found[entity] || [];
      all.push(...page);
      if (page.length < pageSize) break;
    }
    return all.slice(0, maxRecords);
  };

  // The live invoice carrying this exact private note, created since about
  // `sinceIso`, or null. QuickBooks can't search by note, so it is matched here.
  const findInvoiceByNote = async (note, sinceIso) => {
    // Ten minutes of slack for clocks that differ.
    const since = new Date(Date.parse(sinceIso) - 10 * 60 * 1000).toISOString().replace(/\.\d+Z$/, 'Z');
    const invoices = await queryAll('Invoice', `MetaData.CreateTime >= '${since}'`);
    const found = invoices.find((invoice) => invoice.PrivateNote === note && Number(invoice.TotalAmt) > 0);
    if (!found) return null;
    return {
      id: String(found.Id),
      docNumber: found.DocNumber || null,
      totalCents: money.dollarsNumberToCents(found.TotalAmt, 'Invoice total'),
      customerId: found.CustomerRef ? String(found.CustomerRef.value) : null
    };
  };

  // Used by the one-time QuickBooks import (quickbooksImport.js). Read only.
  const listActiveCustomers = () => queryAll('Customer', 'Active = true');
  const listOpenInvoices = () => queryAll('Invoice', "Balance > '0'");

  return {
    listActiveCustomers,
    listOpenInvoices,
    ensureItem,
    createInvoice,
    findInvoiceByNote,
    sendInvoice,
    getInvoiceLink,
    getInvoiceStatuses,
    getInvoiceStatus
  };
};

module.exports = {
  QuickbooksError,
  createQuickbooksInvoiceClient,
  STATUS_QUERY_CHUNK
};
