'use strict';

// Behaviours of the QuickBooks client the mutation pass found untested:
// fault handling on a 200, id validation, query escaping/chunking/dedup,
// path encoding, token-refusal mapping, duplicate-name scope, unparseable
// bodies and content types.

const test = require('node:test');
const assert = require('node:assert/strict');
const { createQuickbooksInvoiceClient, QuickbooksError, STATUS_QUERY_CHUNK } = require('../../quickbooksClient');

const jsonResponse = (status, data) => ({
  ok: status >= 200 && status < 300,
  status,
  json: async () => data
});

const makeClient = (responses, extra = {}) => {
  const calls = [];
  const queue = [...responses];
  const fetchImpl = async (url, options) => {
    calls.push({ url: new URL(url), options });
    const next = queue.shift();
    if (next instanceof Error) throw next;
    return next;
  };
  const client = createQuickbooksInvoiceClient({
    getAccessToken: async () => ({ accessToken: 'tok', realmId: '999' }),
    fetchImpl,
    baseUrl: 'https://qb.test',
    ...extra
  });
  return { client, calls };
};

test('the status query is chunked at 30 ids', async () => {
  assert.equal(STATUS_QUERY_CHUNK, 30);
  const ids = Array.from({ length: 31 }, (_, index) => String(index + 1));
  const { client, calls } = makeClient([
    jsonResponse(200, { QueryResponse: {} }),
    jsonResponse(200, { QueryResponse: {} })
  ]);
  await client.getInvoiceStatuses(ids);
  assert.equal(calls.length, 2);
  const listed = (call) => call.url.searchParams.get('query').match(/'/g).length / 2;
  assert.equal(listed(calls[0]), 30);
  assert.equal(listed(calls[1]), 1);
});

test('a single id is queried, and repeated ids are asked for once', async () => {
  const one = makeClient([
    jsonResponse(200, { QueryResponse: { Invoice: [{ Id: '7', TotalAmt: 10, Balance: 10, EmailStatus: 'NotSet' }] } })
  ]);
  const statuses = await one.client.getInvoiceStatuses(['7']);
  assert.equal(statuses.get('7').totalCents, 1000);

  const dup = makeClient([jsonResponse(200, { QueryResponse: {} })]);
  await dup.client.getInvoiceStatuses(['1', '1', 1]);
  assert.equal(dup.calls[0].url.searchParams.get('query'), "select * from Invoice where Id in ('1')");
});

test('a 200 response carrying a Fault is a failure with the fault message, and 610 is not_found', async () => {
  const sent = makeClient([jsonResponse(200, { Fault: { Error: [{ Message: 'Email rejected', code: '2020' }] } })]);
  await assert.rejects(
    () => sent.client.sendInvoice('77', 'a@b.co'),
    (error) => error instanceof QuickbooksError && error.kind === 'validation' && /Email rejected/.test(error.message)
  );
  const created = makeClient([jsonResponse(200, { Fault: { Error: [{ Message: 'Nope' }] } })]);
  await assert.rejects(() => created.client.createInvoice({ body: {}, requestId: 'r' }), /Nope/);

  const gone = makeClient([jsonResponse(200, { Fault: { Error: [{ Message: 'Object Not Found', code: '610' }] } })]);
  await assert.rejects(
    () => gone.client.sendInvoice('77', 'a@b.co'),
    (error) => error.kind === 'not_found' && error.code === '610'
  );
});

test('createInvoice refuses a response without an invoice id', async () => {
  const { client } = makeClient([jsonResponse(200, { Invoice: { DocNumber: '1', TotalAmt: 10 } })]);
  await assert.rejects(
    () => client.createInvoice({ body: {}, requestId: 'r' }),
    (error) => error.kind === 'validation' && /did not return/.test(error.message)
  );
});

test('query literals escape backslashes as well as quotes', async () => {
  const { client, calls } = makeClient([jsonResponse(200, { QueryResponse: { Item: [{ Id: '5' }] } })]);
  await client.ensureItem("Back\\slash 'q'");
  assert.equal(
    calls[0].url.searchParams.get('query'),
    "select * from Item where Name = 'Back\\\\slash \\'q\\'' and Active in (true,false)"
  );
});

test('invoice ids are encoded into the path', async () => {
  const { client, calls } = makeClient([jsonResponse(200, { Invoice: {} })]);
  await client.sendInvoice('a/b', 'x@y.co');
  assert.equal(calls[0].url.pathname, '/v3/company/999/invoice/a%2Fb/send');
});

test('a token the user must renew is auth whether it is refused or unauthenticated', async () => {
  for (const code of ['failed-precondition', 'unauthenticated']) {
    const client = createQuickbooksInvoiceClient({
      getAccessToken: async () => { throw Object.assign(new Error('nope'), { code }); },
      fetchImpl: async () => { throw new Error('unused'); },
      baseUrl: 'https://qb.test'
    });
    await assert.rejects(
      () => client.getInvoiceStatus('1'),
      (error) => error instanceof QuickbooksError && error.kind === 'auth' && /reconnected/.test(error.message),
      code
    );
  }
});

test('only a duplicate-name fault triggers the item re-read', async () => {
  const { client, calls } = makeClient([
    jsonResponse(200, { QueryResponse: {} }),
    jsonResponse(200, { QueryResponse: { Account: [{ Id: '81' }] } }),
    jsonResponse(400, { Fault: { Error: [{ Message: 'Something else', code: '2020' }] } }),
    jsonResponse(200, { QueryResponse: { Item: [{ Id: '33' }] } })
  ]);
  await assert.rejects(
    () => client.ensureItem('Registration Fee'),
    (error) => error.kind === 'validation' && error.code === '2020'
  );
  assert.equal(calls.length, 3, 'no further read was made');
});

test('a successful response that is not JSON is not treated as a failure', async () => {
  const unparseable = {
    ok: true,
    status: 200,
    json: async () => { throw new SyntaxError('Unexpected end of JSON input'); }
  };
  const { client } = makeClient([unparseable]);
  assert.deepEqual(await client.sendInvoice('77', 'a@b.co'), { emailStatus: null });
});

test('JSON bodies are declared as JSON and reads carry no content type', async () => {
  const { client, calls } = makeClient([
    jsonResponse(200, { Invoice: { Id: '1', TotalAmt: 1 } }),
    jsonResponse(200, { Invoice: { Id: '1', TotalAmt: 1, Balance: 1 } })
  ]);
  await client.createInvoice({ body: { Line: [] }, requestId: 'r' });
  await client.getInvoiceStatus('1');
  assert.equal(calls[0].options.headers['Content-Type'], 'application/json');
  assert.equal(calls[1].options.headers['Content-Type'], undefined);
});

test('finding an invoice by its note matches the exact note, and ignores voided ones', async () => {
  const row = (Id, PrivateNote, TotalAmt) => ({ Id, PrivateNote, TotalAmt, DocNumber: `D${Id}`, CustomerRef: { value: '5' } });
  const rows = [row('1', 'kairos-invoice:abc2', 10), row('2', 'kairos-invoice:abc', 0), row('3', 'kairos-invoice:abc', 75.5)];
  const { client, calls } = makeClient([jsonResponse(200, { QueryResponse: { Invoice: rows } }), jsonResponse(200, { QueryResponse: {} })]);
  assert.deepEqual(await client.findInvoiceByNote('kairos-invoice:abc', '2027-01-01T10:00:00.000Z'), {
    id: '3', docNumber: 'D3', totalCents: 7550, customerId: '5'
  });
  assert.match(calls[0].url.searchParams.get('query'), /^select \* from Invoice where MetaData\.CreateTime >= '2027-01-01T09:50:00Z' startposition 1 /);
  assert.equal(await client.findInvoiceByNote('kairos-invoice:abc', '2027-01-01T10:00:00.000Z'), null);
});
