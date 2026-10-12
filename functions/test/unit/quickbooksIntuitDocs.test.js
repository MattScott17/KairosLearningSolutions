'use strict';

// Behaviours Intuit documents for the QuickBooks Online query API that the
// client must honour. Sources are cited per test.

const test = require('node:test');
const assert = require('node:assert/strict');
const { createQuickbooksInvoiceClient } = require('../../quickbooksClient');

const jsonResponse = (status, data) => ({ ok: status >= 200 && status < 300, status, json: async () => data });

const makeClient = (responses) => {
  const calls = [];
  const queue = [...responses];
  const client = createQuickbooksInvoiceClient({
    getAccessToken: async () => ({ accessToken: 'tok', realmId: '999' }),
    fetchImpl: async (url, options) => {
      calls.push({ url: new URL(url), options });
      return queue.shift();
    },
    baseUrl: 'https://qb.test'
  });
  return { client, calls };
};

// https://blogs.intuit.com/2014/03/20/advanced-sql-queries/ — a plain
// "select * from <NameListEntity>" behaves as if "Active = true" were added;
// inactive records are only returned with "Active in (true,false)". An
// inactive item still owns its Name (creating one with that name fails with
// 6240 Duplicate Name Exists), so the by-name lookup must include inactive
// items or ensureItem can never recover from a deactivated "Class Tuition".
test('item lookup by name includes inactive items (Intuit query default is Active = true)', async () => {
  const { client, calls } = makeClient([
    jsonResponse(200, { QueryResponse: { Item: [{ Id: '41', Active: false, SyncToken: '3' }] } }),
    jsonResponse(200, { Item: { Id: '41', Active: true } })
  ]);
  assert.equal(await client.ensureItem('Class Tuition'), '41');
  // The inactive item is brought back rather than re-created.
  assert.equal(calls[1].url.pathname, '/v3/company/999/item');
  assert.deepEqual(JSON.parse(calls[1].options.body), { Id: '41', SyncToken: '3', Active: true, sparse: true });
  const statement = calls[0].url.searchParams.get('query');
  assert.match(statement, /from Item where Name = 'Class Tuition'/i);
  assert.match(statement, /Active\s+in\s*\(\s*true\s*,\s*false\s*\)/i);
});
