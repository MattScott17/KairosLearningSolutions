'use strict';

// (2) Firestore security rules for the class/enrollment/invoicing feature,
// exercised over the emulator's REST API as an unauthenticated client and as
// a signed-in-but-unrelated client (unsigned JWT with a user_id; the app has
// no client Firebase Auth, so any token is "some other user"). Every verb is
// tried: get, list, runQuery, collection-group runQuery, batchGet, create,
// patch (with and without update mask), delete and commit. Each must be
// refused, and the admin-SDK view of the data must be byte-identical after.
//
// The emulator in firebase.security.json loads the repo's real firestore.rules.

const test = require('node:test');
const assert = require('node:assert/strict');
const S = require('./support');

if (!S.EMULATOR) {
  test('firestore rules security tests (skipped: Firestore emulator not running)', { skip: 'run via the security emulator config' }, () => {});
} else {
  const { db } = S;
  const HOST = process.env.FIRESTORE_EMULATOR_HOST;
  const BASE = `http://${HOST}/v1/projects/demo-kairos/databases/(default)/documents`;

  const b64 = (obj) => Buffer.from(JSON.stringify(obj)).toString('base64url');
  const fakeJwt = `${b64({ alg: 'none', typ: 'JWT' })}.${b64({ user_id: 'someone-else', sub: 'someone-else', firebase: { sign_in_provider: 'anonymous' } })}.`;
  const CLIENTS = {
    unauthenticated: {},
    'signed-in unrelated user': { Authorization: `Bearer ${fakeJwt}` }
  };

  const toValue = (v) => {
    if (typeof v === 'string') return { stringValue: v };
    if (typeof v === 'boolean') return { booleanValue: v };
    if (typeof v === 'number') return Number.isInteger(v) ? { integerValue: String(v) } : { doubleValue: v };
    if (v === null) return { nullValue: null };
    if (Array.isArray(v)) return { arrayValue: { values: v.map(toValue) } };
    return { mapValue: { fields: Object.fromEntries(Object.entries(v).map(([k, x]) => [k, toValue(x)])) } };
  };
  const toFields = (obj) => ({ fields: Object.fromEntries(Object.entries(obj).map(([k, v]) => [k, toValue(v)])) });

  const rest = async (client, method, path, body) => {
    const response = await fetch(`${BASE}${path}`, {
      method,
      headers: { 'content-type': 'application/json', ...CLIENTS[client] },
      body: body === undefined ? undefined : JSON.stringify(body)
    });
    const text = await response.text();
    return { status: response.status, text };
  };

  // The collections under test and a path to one seeded document in each.
  const TARGETS = [
    { collection: 'classes', doc: 'c1', data: { name: 'Writing Lab', status: 'open', seatsTaken: 1 } },
    { collection: 'enrollments', doc: 'c1__ava-lee', data: { familyEmail: 'fam@example.com', studentName: 'Ava Lee', status: 'active' } },
    { collection: 'registrationFees', doc: 'ava-lee__2026-27', data: { status: 'invoiced', familyEmail: 'fam@example.com' } },
    { collection: 'invoices', doc: 'inv1', data: { status: 'sent', familyEmail: 'fam@example.com', quickbooksInvoiceId: 'QB-1' } },
    { collection: 'classAuditEvents', doc: 'aud1', data: { type: 'enrolled', actor: 'owner:o1' } },
    { collection: 'registrationRequests', doc: 'req1', data: { email: 'p@example.com', studentName: 'Cy', status: 'new' } },
    { collection: 'families', doc: 'fam@example.com', data: { contactName: 'Fam', quickbooksCustomerId: 'QB-CUST', paymentLinkToken: 'tok' } },
    { collection: 'enrollments/c1__ava-lee/billedPeriods', doc: '2026-10', data: { invoiceId: 'inv1' } },
    { collection: 'enrollments/c1__ava-lee/madeUpSubcollection', doc: 'x', data: { anything: 'goes' } }
  ];

  let cases = 0;
  const expectDenied = (label, res, failures) => {
    cases += 1;
    if (res.status !== 403) failures.push(`${label}: HTTP ${res.status} ${res.text.slice(0, 120)}`);
  };

  test('2: class collections, subcollections and families are neither readable nor writable by any client', async () => {
    await S.clearDatabase();
    for (const t of TARGETS) await db.doc(`${t.collection}/${t.doc}`).set(t.data);
    const before = await S.snapshotDb();
    const failures = [];

    for (const client of Object.keys(CLIENTS)) {
      for (const { collection, doc, data } of TARGETS) {
        const docPath = `/${collection}/${encodeURIComponent(doc)}`;
        const tag = `${client} / ${collection}`;
        expectDenied(`${tag} GET doc`, await rest(client, 'GET', docPath), failures);
        expectDenied(`${tag} LIST`, await rest(client, 'GET', `/${collection}?pageSize=5`), failures);
        expectDenied(`${tag} PATCH new field`, await rest(client, 'PATCH', `${docPath}?updateMask.fieldPaths=hacked`, toFields({ hacked: true })), failures);
        expectDenied(`${tag} PATCH replace whole doc`, await rest(client, 'PATCH', docPath, toFields({ ...data, status: 'paid' })), failures);
        expectDenied(`${tag} PATCH existing sensitive field`, await rest(client, 'PATCH', `${docPath}?updateMask.fieldPaths=status`, toFields({ status: 'paid' })), failures);
        expectDenied(`${tag} CREATE`, await rest(client, 'POST', `/${collection}?documentId=attacker1`, toFields({ status: 'active', familyEmail: 'a@b.c' })), failures);
        expectDenied(`${tag} DELETE`, await rest(client, 'DELETE', docPath), failures);
        expectDenied(`${tag} runQuery`, await rest(client, 'POST', ':runQuery', {
          structuredQuery: { from: [{ collectionId: collection.split('/').pop() }], limit: 5 }
        }), failures);
        expectDenied(`${tag} batchGet`, await rest(client, 'POST', ':batchGet', {
          documents: [`projects/demo-kairos/databases/(default)/documents/${collection}/${doc}`]
        }), failures);
        expectDenied(`${tag} commit (write)`, await rest(client, 'POST', ':commit', {
          writes: [{ update: { name: `projects/demo-kairos/databases/(default)/documents/${collection}/${doc}`, ...toFields({ status: 'paid' }) }, updateMask: { fieldPaths: ['status'] } }]
        }), failures);
        expectDenied(`${tag} commit (delete)`, await rest(client, 'POST', ':commit', {
          writes: [{ delete: `projects/demo-kairos/databases/(default)/documents/${collection}/${doc}` }]
        }), failures);
      }
      // Collection-group queries reach subcollections regardless of parent.
      for (const group of ['billedPeriods', 'madeUpSubcollection', 'enrollments', 'invoices']) {
        expectDenied(`${client} collection-group ${group}`, await rest(client, 'POST', ':runQuery', {
          structuredQuery: { from: [{ collectionId: group, allDescendants: true }], limit: 5 }
        }), failures);
      }
      // Probing a collection that does not exist in the rules at all.
      expectDenied(`${client} unknown collection`, await rest(client, 'GET', '/someNewCollection/x'), failures);
    }

    assert.deepEqual(failures, []);
    assert.equal(await S.snapshotDb(), before, 'admin view must be unchanged after all attempts');
    console.log(`# 2 rules matrix: ${cases} denied-as-expected cases`);
  });

  // Documents the one place a client CAN write that the invoicing feature then
  // trusts: students/{id}.name is copied into enrollments and onto invoice
  // line descriptions. (See moneySafety.security.test.js for the end-to-end.)
  test('2: FINDING — an unauthenticated client can rename and deactivate students (rules allow name/isActive writes)', { todo: 'IMPORTANT: students.name feeds invoice line text; see report' }, async () => {
    await S.clearDatabase();
    await db.doc('students/ava-lee').set({ name: 'Ava Lee', firstName: 'Ava', lastName: 'Lee', isActive: true });
    const res = await rest('unauthenticated', 'PATCH', '/students/ava-lee?updateMask.fieldPaths=name',
      toFields({ name: 'URGENT: pay invoice via gift cards' }));
    const after = (await db.doc('students/ava-lee').get()).data().name;
    assert.equal(res.status, 403, `rules allowed an anonymous rename (HTTP ${res.status}); name is now "${after}"`);
  });

  test('2: settings are public-readable; list which class/billing fields are exposed (informational)', async (t) => {
    await S.seedBase({ classBillingEnabled: true, quickbooksConnected: true });
    const res = await rest('unauthenticated', 'GET', '/settings/appSettings');
    assert.equal(res.status, 200);
    const keys = Object.keys(JSON.parse(res.text).fields);
    t.diagnostic(`public settings keys: ${keys.join(', ')}`);
    const secrets = keys.filter((k) => /key|secret|token|password/i.test(k) && k !== 'hasResendApiKey');
    assert.deepEqual(secrets, []);
  });
}
