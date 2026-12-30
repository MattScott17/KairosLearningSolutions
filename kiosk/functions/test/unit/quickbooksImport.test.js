'use strict';

// The QuickBooks import plan: which customers become families, which extra
// emails become parent logins, and which open invoices come in. Pure, so
// every rule is checked here without QuickBooks or Firestore.

const test = require('node:test');
const assert = require('node:assert/strict');
const { planQuickbooksImport, ADJUSTMENT_DESCRIPTION } = require('../../quickbooksImport');
const { createQuickbooksInvoiceClient } = require('../../quickbooksClient');

const customer = (Id, email, extra = {}) => ({
  Id, DisplayName: `Customer ${Id}`, ...(email ? { PrimaryEmailAddr: { Address: email } } : {}), ...extra
});
const invoice = (Id, customerId, total, extra = {}) => ({
  Id, DocNumber: `10${Id}`, TxnDate: '2026-12-01', CustomerRef: { value: customerId },
  TotalAmt: total, Balance: total,
  Line: [{ DetailType: 'SalesItemLineDetail', Description: 'Tutoring', Amount: total }],
  ...extra
});

test('a customer becomes a family keyed by its first email, extra emails become parent logins', () => {
  const plan = planQuickbooksImport({
    customers: [customer('1', ' Mom@Example.com, dad@example.com; grandma@example.com', { GivenName: 'Ana', FamilyName: 'Lee' })]
  });
  assert.equal(plan.families.length, 1);
  assert.deepEqual(
    { ...plan.families[0] },
    {
      familyEmail: 'mom@example.com', contactName: 'Ana Lee', quickbooksCustomerId: '1', otherCustomerIds: [],
      action: 'create', linkCustomer: true, newExtraParentEmails: ['dad@example.com', 'grandma@example.com'],
      openInvoiceCount: 0, openBalanceCents: 0
    }
  );
  assert.equal(plan.summary.familiesToCreate, 1);
  assert.equal(plan.summary.extraParentEmails, 2);
});

test('customers without an email are skipped and their invoices are not imported', () => {
  const plan = planQuickbooksImport({
    customers: [customer('1', null), customer('2', 'not-an-email')],
    invoices: [invoice('5', '1', 100)]
  });
  assert.equal(plan.families.length, 0);
  assert.deepEqual(plan.skippedCustomers.map((c) => c.reason), ['No email in QuickBooks', 'No email in QuickBooks']);
  assert.equal(plan.invoices.length, 0);
  assert.equal(plan.skippedInvoices[0].reason, 'Customer has no email');
});

test('sub-customers (one per child) roll up to their parent customer, and lend it an email if it has none', () => {
  const plan = planQuickbooksImport({
    customers: [
      customer('1', null, { DisplayName: 'Lee Family' }),
      customer('2', 'mom@example.com', { ParentRef: { value: '1' }, DisplayName: 'Lee Family:Ava' }),
      customer('3', null, { ParentRef: { value: '1' }, DisplayName: 'Lee Family:Max' })
    ],
    invoices: [invoice('7', '3', 50), invoice('8', '2', 25)]
  });
  assert.deepEqual(plan.families.map((f) => [f.familyEmail, f.quickbooksCustomerId, f.openInvoiceCount]), [['mom@example.com', '1', 2]]);
  assert.deepEqual(plan.invoices.map((i) => i.familyEmail), ['mom@example.com', 'mom@example.com']);
});

test('two customers sharing an email become one family linked to the oldest customer', () => {
  const plan = planQuickbooksImport({
    customers: [customer('12', 'mom@example.com, dad@example.com'), customer('3', 'mom@example.com')],
    invoices: [invoice('1', '12', 10), invoice('2', '3', 20)]
  });
  assert.equal(plan.families.length, 1);
  assert.equal(plan.families[0].quickbooksCustomerId, '3');
  assert.deepEqual(plan.families[0].otherCustomerIds, ['12']);
  assert.deepEqual(plan.families[0].newExtraParentEmails, ['dad@example.com']);
  assert.equal(plan.families[0].openBalanceCents, 3000);
});

test('an existing family is updated, never recreated, and keeps a different QuickBooks link', () => {
  const plan = planQuickbooksImport({
    customers: [customer('1', 'mom@example.com, dad@example.com'), customer('2', 'other@example.com')],
    existing: {
      families: new Map([
        ['mom@example.com', { quickbooksCustomerId: '99', extraParentEmails: ['dad@example.com'] }],
        ['other@example.com', { contactName: 'Other' }]
      ])
    }
  });
  const mom = plan.families.find((f) => f.familyEmail === 'mom@example.com');
  assert.equal(mom.action, 'update');
  assert.equal(mom.linkCustomer, false);
  assert.deepEqual(mom.newExtraParentEmails, []); // already there
  assert.match(plan.warnings.join('\n'), /different QuickBooks customer/);
  const other = plan.families.find((f) => f.familyEmail === 'other@example.com');
  assert.equal(other.linkCustomer, true);
  assert.equal(plan.summary.familiesToUpdate, 1); // mom has nothing to change
});

test('an extra email is never another family\'s main email or another family\'s login, and at most 3 are added', () => {
  const plan = planQuickbooksImport({
    customers: [
      customer('1', 'a@example.com, b@example.com, taken@example.com, c@example.com, d@example.com, e@example.com'),
      customer('2', 'b@example.com')
    ],
    existing: { parentLogins: new Map([['taken@example.com', 'someone@example.com']]) }
  });
  const a = plan.families.find((f) => f.familyEmail === 'a@example.com');
  assert.deepEqual(a.newExtraParentEmails, ['c@example.com', 'd@example.com', 'e@example.com']);
  const warnings = plan.warnings.join('\n');
  assert.match(warnings, /b@example.com is the main email of another family/);
  assert.match(warnings, /taken@example.com already signs in to someone@example.com/);
});

test('an email that already signs in as another family\'s extra parent does not become a new family', () => {
  const plan = planQuickbooksImport({
    customers: [customer('1', 'dad@example.com')],
    existing: { families: new Map([['mom@example.com', {}]]), parentLogins: new Map([['dad@example.com', 'mom@example.com']]) }
  });
  assert.equal(plan.families.length, 0);
  assert.match(plan.skippedCustomers[0].reason, /already signs in as a parent of mom@example.com/);
});

test('invoice lines add up to the QuickBooks total, with tax as one adjustment line', () => {
  const plan = planQuickbooksImport({
    customers: [customer('1', 'mom@example.com')],
    invoices: [invoice('9', '1', 118.25, {
      Line: [
        { DetailType: 'SalesItemLineDetail', Description: 'Writing Lab', Amount: 80 },
        { DetailType: 'SalesItemLineDetail', SalesItemLineDetail: { ItemRef: { name: 'Books' } }, Amount: 30 },
        { DetailType: 'SubTotalLineDetail', Amount: 110 }
      ]
    })]
  });
  assert.deepEqual(plan.invoices[0].lines, [
    { description: 'Writing Lab', amountCents: 8000 },
    { description: 'Books', amountCents: 3000 },
    { description: ADJUSTMENT_DESCRIPTION, amountCents: 825 }
  ]);
  assert.equal(plan.invoices[0].totalCents, 11825);
});

test('a discounted invoice is stored as one non-negative line (kiosk totals never take negative lines)', () => {
  const plan = planQuickbooksImport({
    customers: [customer('1', 'mom@example.com')],
    invoices: [invoice('9', '1', 100, {
      Line: [
        { DetailType: 'SalesItemLineDetail', Description: 'Writing Lab', Amount: 80 },
        { DetailType: 'SalesItemLineDetail', Description: 'Books', Amount: 30 },
        { DetailType: 'DiscountLineDetail', Amount: 10 }
      ]
    })]
  });
  assert.deepEqual(plan.invoices[0].lines, [{ description: 'Writing Lab, Books, after discounts', amountCents: 10000 }]);
  // The same money helper the payment sync and the portal use accepts it.
  const money = require('../../money');
  assert.equal(money.sumCents(plan.invoices[0].lines.map((line) => line.amountCents)), 10000);
});

test('invoices the kiosk already has are skipped, partly paid ones are flagged, odd amounts are skipped not guessed', () => {
  const plan = planQuickbooksImport({
    customers: [customer('1', 'mom@example.com')],
    invoices: [
      invoice('1', '1', 50),
      invoice('2', '1', 100, { Balance: 40 }),
      invoice('3', '1', 10.123),
      invoice('4', '404', 10)
    ],
    existing: { knownInvoiceIds: new Set(['1']) }
  });
  assert.deepEqual(plan.invoices.map((i) => [i.quickbooksInvoiceId, i.totalCents, i.balanceCents]), [['2', 10000, 4000]]);
  assert.equal(plan.summary.invoicesAlreadyInKiosk, 1);
  assert.match(plan.warnings.join('\n'), /#102 .* partly paid.* \$40\.00 still owed/);
  assert.deepEqual(plan.skippedInvoices.map((i) => [i.quickbooksInvoiceId, i.reason.split(' (')[0]]), [
    ['3', 'Could not read amounts'],
    ['4', 'Customer not found or inactive']
  ]);
  assert.equal(plan.summary.openBalanceCents, 4000);
});

test('the client lists every customer and open invoice a page at a time, read only', async () => {
  const calls = [];
  const pages = [
    { QueryResponse: { Customer: Array.from({ length: 1000 }, (_, i) => ({ Id: String(i) })) } },
    { QueryResponse: { Customer: [{ Id: 'last' }] } },
    { QueryResponse: { Invoice: [{ Id: 'inv' }] } }
  ];
  const client = createQuickbooksInvoiceClient({
    getAccessToken: async () => ({ accessToken: 'tok', realmId: '999' }),
    baseUrl: 'https://qb.test',
    fetchImpl: async (url, options) => {
      calls.push({ url: new URL(url), method: options.method });
      return { ok: true, status: 200, json: async () => pages.shift() };
    }
  });
  const customers = await client.listActiveCustomers();
  assert.equal(customers.length, 1001);
  assert.deepEqual((await client.listOpenInvoices()).map((i) => i.Id), ['inv']);
  assert.deepEqual(calls.map((c) => c.method), ['GET', 'GET', 'GET']);
  assert.deepEqual(calls.map((c) => c.url.searchParams.get('query')), [
    'select * from Customer where Active = true startposition 1 maxresults 1000',
    'select * from Customer where Active = true startposition 1001 maxresults 1000',
    "select * from Invoice where Balance > '0' startposition 1 maxresults 1000"
  ]);
});
