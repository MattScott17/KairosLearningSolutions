'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createQuickbooksInvoiceClient, QuickbooksError, STATUS_QUERY_CHUNK } = require('../../quickbooksClient');

const jsonResponse = (status, data) => ({
  ok: status >= 200 && status < 300,
  status,
  json: async () => data
});

// A fake fetch that records every call and answers from a queue.
const makeFetch = (responses) => {
  const calls = [];
  const queue = [...responses];
  const fetchImpl = async (url, options) => {
    calls.push({ url: new URL(url), options });
    const next = queue.shift();
    if (typeof next === 'function') return next(url, options);
    if (next instanceof Error) throw next;
    return next;
  };
  return { fetchImpl, calls };
};

const makeClient = (responses, extra = {}) => {
  const { fetchImpl, calls } = makeFetch(responses);
  const client = createQuickbooksInvoiceClient({
    getAccessToken: async () => ({ accessToken: 'tok', realmId: '999' }),
    fetchImpl,
    baseUrl: 'https://qb.test',
    ...extra
  });
  return { client, calls };
};

test('createInvoice sends the requestid, bearer token and body, and returns cents', async () => {
  const { client, calls } = makeClient([
    jsonResponse(200, { Invoice: { Id: '77', DocNumber: '1043', TotalAmt: 155, Balance: 155 } })
  ]);
  const result = await client.createInvoice({ body: { Line: [] }, requestId: 'inv1-0' });

  assert.deepEqual(result, { id: '77', docNumber: '1043', totalCents: 15500 });
  const [call] = calls;
  assert.equal(call.url.pathname, '/v3/company/999/invoice');
  assert.equal(call.url.searchParams.get('requestid'), 'inv1-0');
  assert.equal(call.url.searchParams.get('minorversion'), '75');
  assert.equal(call.options.method, 'POST');
  assert.equal(call.options.headers.Authorization, 'Bearer tok');
  assert.equal(call.options.body, JSON.stringify({ Line: [] }));
  await assert.rejects(() => client.createInvoice({ body: {} }), /requestId is required/);
});

test('failures are normalized by kind and carry the QuickBooks message', async () => {
  const cases = [
    [400, 'validation'],
    [401, 'auth'],
    [403, 'auth'],
    [404, 'not_found'],
    [429, 'transient'],
    [500, 'transient'],
    [503, 'transient']
  ];
  for (const [status, kind] of cases) {
    const { client } = makeClient([
      jsonResponse(status, { Fault: { Error: [{ Message: 'Bad thing', Detail: 'Because', code: '2020' }] } })
    ]);
    await assert.rejects(
      () => client.createInvoice({ body: {}, requestId: 'r' }),
      (error) => error instanceof QuickbooksError && error.kind === kind
        && error.status === status && /Bad thing — Because/.test(error.message) && error.code === '2020',
      `status ${status} should be ${kind}`
    );
  }
});

test('a 200 response that carries a Fault is a validation failure', async () => {
  const { client } = makeClient([jsonResponse(200, { Fault: { Error: [{ Message: 'Nope' }] } })]);
  await assert.rejects(() => client.createInvoice({ body: {}, requestId: 'r' }), (error) => error.kind === 'validation');
});

test('network errors and timeouts are transient', async () => {
  const { client: down } = makeClient([new Error('ECONNRESET')]);
  await assert.rejects(() => down.createInvoice({ body: {}, requestId: 'r' }), (error) => error.kind === 'transient');

  const hang = (url, options) => new Promise((resolve, reject) => {
    options.signal.addEventListener('abort', () => {
      const abort = new Error('aborted');
      abort.name = 'AbortError';
      reject(abort);
    });
  });
  const { client: slow } = makeClient([hang], { timeoutMs: 20 });
  await assert.rejects(
    () => slow.createInvoice({ body: {}, requestId: 'r' }),
    (error) => error.kind === 'transient' && /in time/.test(error.message)
  );
});

test('ensureItem returns an existing item without creating one', async () => {
  const { client, calls } = makeClient([
    jsonResponse(200, { QueryResponse: { Item: [{ Id: '5' }] } })
  ]);
  assert.equal(await client.ensureItem("Class Tuition's"), '5');
  assert.equal(calls.length, 1);
  assert.equal(
    calls[0].url.searchParams.get('query'),
    "select * from Item where Name = 'Class Tuition\\'s' and Active in (true,false)"
  );
});

test('ensureItem creates the item against the first income account', async () => {
  const { client, calls } = makeClient([
    jsonResponse(200, { QueryResponse: {} }),
    jsonResponse(200, { QueryResponse: { Account: [{ Id: '81' }] } }),
    jsonResponse(200, { Item: { Id: '12' } })
  ]);
  assert.equal(await client.ensureItem('Registration Fee'), '12');
  assert.equal(calls[2].url.pathname, '/v3/company/999/item');
  assert.deepEqual(JSON.parse(calls[2].options.body), {
    Name: 'Registration Fee', Type: 'Service', IncomeAccountRef: { value: '81' }
  });
});

test('ensureItem re-reads after a duplicate-name race and fails clearly with no income account', async () => {
  const { client } = makeClient([
    jsonResponse(200, { QueryResponse: {} }),
    jsonResponse(200, { QueryResponse: { Account: [{ Id: '81' }] } }),
    jsonResponse(400, { Fault: { Error: [{ Message: 'Duplicate Name', code: '6240' }] } }),
    jsonResponse(200, { QueryResponse: { Item: [{ Id: '33' }] } })
  ]);
  assert.equal(await client.ensureItem('Registration Fee'), '33');

  const { client: noAccount } = makeClient([
    jsonResponse(200, { QueryResponse: {} }),
    jsonResponse(200, { QueryResponse: {} })
  ]);
  await assert.rejects(() => noAccount.ensureItem('X'), (error) => error.kind === 'validation' && /income account/.test(error.message));
});

test('sendInvoice uses the send endpoint with sendTo and an octet-stream body', async () => {
  const { client, calls } = makeClient([jsonResponse(200, { Invoice: { EmailStatus: 'EmailSent' } })]);
  const result = await client.sendInvoice('77', 'parent@example.com');
  assert.deepEqual(result, { emailStatus: 'EmailSent' });
  assert.equal(calls[0].url.pathname, '/v3/company/999/invoice/77/send');
  assert.equal(calls[0].url.searchParams.get('sendTo'), 'parent@example.com');
  assert.equal(calls[0].options.headers['Content-Type'], 'application/octet-stream');
  assert.equal(calls[0].options.body, undefined);
});

test('getInvoiceLink asks for the invoiceLink include', async () => {
  const { client, calls } = makeClient([jsonResponse(200, { Invoice: { InvoiceLink: 'https://pay.example/inv' } })]);
  assert.equal(await client.getInvoiceLink('77'), 'https://pay.example/inv');
  assert.equal(calls[0].url.searchParams.get('include'), 'invoiceLink');
});

test('getInvoiceStatuses chunks ids, returns cents, and omits ids QuickBooks no longer has', async () => {
  const ids = Array.from({ length: STATUS_QUERY_CHUNK + 5 }, (_, index) => String(index + 1));
  const { client, calls } = makeClient([
    jsonResponse(200, { QueryResponse: { Invoice: [
      { Id: '1', TotalAmt: 80, Balance: 0, EmailStatus: 'EmailSent' },
      { Id: '2', TotalAmt: 75.5, Balance: 75.5, EmailStatus: 'NotSet' }
    ] } }),
    jsonResponse(200, { QueryResponse: {} })
  ]);
  const statuses = await client.getInvoiceStatuses(ids);
  assert.equal(calls.length, 2);
  assert.deepEqual(statuses.get('1'), { id: '1', totalCents: 8000, balanceCents: 0, emailStatus: 'EmailSent' });
  assert.deepEqual(statuses.get('2'), { id: '2', totalCents: 7550, balanceCents: 7550, emailStatus: 'NotSet' });
  assert.equal(statuses.has('3'), false);
  assert.match(calls[0].url.searchParams.get('query'), /^select \* from Invoice where Id in \('1','2'/);
});

test('getInvoiceStatus returns null when QuickBooks says the invoice is gone', async () => {
  const { client } = makeClient([jsonResponse(404, { Fault: { Error: [{ Message: 'Not found' }] } })]);
  assert.equal(await client.getInvoiceStatus('77'), null);
  const { client: authFail } = makeClient([jsonResponse(401, {})]);
  await assert.rejects(() => authFail.getInvoiceStatus('77'), (error) => error.kind === 'auth');
});

test('a malformed amount is never rounded: the batch skips it and a single read fails loudly', async () => {
  const batch = makeClient([
    jsonResponse(200, { QueryResponse: { Invoice: [
      { Id: '1', TotalAmt: 10.005, Balance: 0 },
      { Id: '2', TotalAmt: 20, Balance: 20, EmailStatus: 'NotSet' }
    ] } })
  ]);
  const statuses = await batch.client.getInvoiceStatuses(['1', '2']);
  assert.equal(statuses.has('1'), false, 'the odd invoice is left out, not rounded');
  assert.equal(statuses.get('2').balanceCents, 2000, 'and it does not hide its neighbour');

  const single = makeClient([jsonResponse(200, { Invoice: { Id: '1', TotalAmt: 10.005, Balance: 0 } })]);
  await assert.rejects(() => single.client.getInvoiceStatus('1'), /two decimal/);
});

test('the client requires its dependencies', () => {
  assert.throws(() => createQuickbooksInvoiceClient({ baseUrl: 'x' }), /getAccessToken/);
  assert.throws(() => createQuickbooksInvoiceClient({ getAccessToken: async () => ({}) }), /baseUrl/);
});

test('QuickBooks "Object Not Found" (fault 610) is not_found even on a 400', async () => {
  const { client } = makeClient([
    jsonResponse(400, { Fault: { Error: [{ Message: 'Object Not Found', code: '610' }] } }),
    jsonResponse(400, { Fault: { Error: [{ Message: 'Object Not Found', code: '610' }] } })
  ]);
  assert.equal(await client.getInvoiceStatus('77'), null);
  await assert.rejects(
    () => client.sendInvoice('77', 'a@b.co'),
    (error) => error.kind === 'not_found' && error.code === '610'
  );
});

test('the timeout also covers a stalled response body', async () => {
  const stalled = (url, options) => Promise.resolve({
    ok: true,
    status: 200,
    json: () => new Promise((resolve, reject) => {
      options.signal.addEventListener('abort', () => {
        const abort = new Error('aborted');
        abort.name = 'AbortError';
        reject(abort);
      });
    })
  });
  const { client } = makeClient([stalled], { timeoutMs: 20 });
  await assert.rejects(
    () => client.createInvoice({ body: {}, requestId: 'r' }),
    (error) => error.kind === 'transient' && /in time/.test(error.message)
  );
});

test('a failed token read is an auth/transient connection error, never a validation failure', async () => {
  const refused = Object.assign(new Error('not connected'), { code: 'failed-precondition' });
  const client = createQuickbooksInvoiceClient({
    getAccessToken: async () => { throw refused; }, fetchImpl: async () => { throw new Error('unused'); }, baseUrl: 'https://qb.test'
  });
  await assert.rejects(() => client.createInvoice({ body: {}, requestId: 'r' }), (e) => e instanceof QuickbooksError && e.kind === 'auth');

  const down = createQuickbooksInvoiceClient({
    getAccessToken: async () => { throw new TypeError('fetch failed'); }, fetchImpl: async () => null, baseUrl: 'https://qb.test'
  });
  await assert.rejects(() => down.getInvoiceStatus('1'), (e) => e instanceof QuickbooksError && e.kind === 'transient');
});
