'use strict';

// The QuickBooks import end to end against the Firestore emulator, with an
// in-memory QuickBooks: families, parent logins and open invoices land as
// planned, a second run adds nothing, the portal shows the imported
// invoice with its pay link, the existing payment sync marks it paid, and
// only an owner can run it.

const test = require('node:test');
const assert = require('node:assert/strict');
const { EMULATOR, db, clearDatabase, makeFakeQuickbooks } = require('./helpers');

if (!EMULATOR) {
  test('quickbooks import tests (skipped: Firestore emulator not running)', { skip: 'run via npm run test:integration' }, () => {});
} else {
  process.env.GCLOUD_PROJECT = 'demo-kairos';
  process.env.QUICKBOOKS_TOKEN_ENCRYPTION_KEY = 'test-secret-key';
  const fns = require('../../index.js');
  const { createQuickbooksImporter } = require('../../quickbooksImport');
  const { createClassStore } = require('../../classStore');
  const { createBillingEngine } = require('../../classBillingEngine');
  const { getAuth } = require('firebase-admin/auth');

  const REALM = '9130';
  const OWNER_PIN = '4321';
  const EMPLOYEE_PIN = '1234';

  const makeQuickbooks = () => {
    const qb = {
      customers: [
        { Id: '1', GivenName: 'Ana', FamilyName: 'Lee', PrimaryEmailAddr: { Address: 'Mom@Example.com, dad@example.com' } },
        { Id: '2', DisplayName: 'Ng Family', PrimaryEmailAddr: { Address: 'ng@example.com' } },
        { Id: '3', DisplayName: 'No Email Family' }
      ],
      invoices: [
        { Id: '501', DocNumber: '1501', TxnDate: '2026-12-01', CustomerRef: { value: '1' }, TotalAmt: 160, Balance: 160,
          Line: [{ DetailType: 'SalesItemLineDetail', Description: 'Tutoring, December', Amount: 160 }] },
        { Id: '502', DocNumber: '1502', TxnDate: '2026-12-02', CustomerRef: { value: '2' }, TotalAmt: 75, Balance: 75,
          Line: [{ DetailType: 'SalesItemLineDetail', Description: 'Homeschool support', Amount: 75 }] },
        { Id: '503', DocNumber: '1503', TxnDate: '2026-12-03', CustomerRef: { value: '3' }, TotalAmt: 20, Balance: 20, Line: [] }
      ],
      linkReads: 0,
      writes: 0,
      async listActiveCustomers() { return qb.customers; },
      async listOpenInvoices() { return qb.invoices; },
      async getInvoiceLink(id) {
        qb.linkReads += 1;
        return id === '502' ? null : `https://connect.intuit.com/pay/${id}`;
      }
    };
    return qb;
  };

  const makeImporter = (qb) => createQuickbooksImporter({
    db, quickbooks: qb, getRealmId: async () => REALM, clock: () => '2026-12-21T05:00:00.000Z'
  });

  const seed = async () => {
    await clearDatabase();
    await db.collection('pins').doc(OWNER_PIN).set({ userId: 'owner1' });
    await db.collection('users').doc('owner1').set({ role: 'owner', isActive: true, name: 'Jackie Owner' });
    await db.collection('pins').doc(EMPLOYEE_PIN).set({ userId: 'sam_tutor' });
    await db.collection('users').doc('sam_tutor').set({ role: 'employee', isActive: true, name: 'Sam Tutor' });
    await db.doc('settings/appSettings').set({ timezone: 'America/Los_Angeles' });
    // Already in the kiosk: keeps its name and QuickBooks link.
    await db.doc('families/ng@example.com').set({ contactName: 'Kim Ng', quickbooksCustomerId: '2' });
  };

  test('preview writes nothing and shows exactly what an import would do', async () => {
    await seed();
    const plan = await makeImporter(makeQuickbooks()).preview();
    assert.deepEqual(plan.summary, {
      customersRead: 3, familiesToCreate: 1, familiesToUpdate: 0, extraParentEmails: 1,
      invoicesToImport: 2, openBalanceCents: 23500, invoicesAlreadyInKiosk: 0, customersSkipped: 1, invoicesSkipped: 1
    });
    assert.equal((await db.collection('invoices').get()).size, 0);
    assert.equal((await db.doc('families/mom@example.com').get()).exists, false);
  });

  test('import creates families, parent logins and sent invoices; a second run adds nothing', async () => {
    await seed();
    const qb = makeQuickbooks();
    const result = await makeImporter(qb).run({ actorId: 'owner1' });
    assert.equal(result.familiesCreated, 1);
    assert.equal(result.familiesUpdated, 0);
    assert.equal(result.extraParentEmailsAdded, 1);
    assert.equal(result.invoicesImported, 2);
    assert.equal(result.invoicesWithoutPayLink, 1);
    assert.equal(result.failed, 0);

    const mom = (await db.doc('families/mom@example.com').get()).data();
    assert.equal(mom.contactName, 'Ana Lee');
    assert.equal(mom.quickbooksCustomerId, '1');
    assert.deepEqual(mom.extraParentEmails, ['dad@example.com']);
    assert.equal((await db.doc('parentLogins/dad@example.com').get()).data().familyEmail, 'mom@example.com');
    const ng = (await db.doc('families/ng@example.com').get()).data();
    assert.equal(ng.contactName, 'Kim Ng');

    const invoice = (await db.doc(`invoices/qbo-${REALM}-501`).get()).data();
    assert.equal(invoice.status, 'sent');
    assert.equal(invoice.kind, 'imported');
    assert.equal(invoice.familyEmail, 'mom@example.com');
    assert.equal(invoice.quickbooksInvoiceId, '501');
    assert.equal(invoice.quickbooksRealmId, REALM);
    assert.equal(invoice.payUrl, 'https://connect.intuit.com/pay/501');
    assert.deepEqual(invoice.lines.map((line) => [line.description, line.amountCents]), [['Tutoring, December', 16000]]);

    const again = await makeImporter(qb).run({ actorId: 'owner1' });
    assert.equal(again.familiesCreated, 0);
    assert.equal(again.familiesUpdated, 0);
    assert.equal(again.invoicesImported, 0);
    assert.equal(again.invoicesAlreadyInKiosk, 2);
    assert.equal((await db.collection('invoices').get()).size, 2);
  });

  test('an invoice the kiosk itself created in QuickBooks is never imported again', async () => {
    await seed();
    await db.doc('invoices/kiosk-made').set({ kind: 'tuition', familyEmail: 'ng@example.com', status: 'sent', quickbooksInvoiceId: '502', lines: [] });
    const result = await makeImporter(makeQuickbooks()).run({ actorId: 'owner1' });
    assert.equal(result.invoicesImported, 1);
    assert.equal((await db.doc(`invoices/qbo-${REALM}-502`).get()).exists, false);
  });

  test('the parent portal shows the imported invoice with its pay link', async () => {
    await seed();
    await makeImporter(makeQuickbooks()).run({ actorId: 'owner1' });
    for (const email of ['mom@example.com', 'dad@example.com']) {
      const uid = `uid-${email}`;
      try { await getAuth().deleteUser(uid); } catch { /* not there yet */ }
      await getAuth().createUser({ uid, email, emailVerified: true });
      const overview = await fns.getParentOverview.run({
        data: {}, rawRequest: { ip: '10.77.0.1', headers: {} }, auth: { uid, token: { email, email_verified: true } }
      });
      assert.equal(overview.family.contactName, 'Ana Lee');
      assert.deepEqual(overview.invoices.map((i) => [i.number, i.status, i.totalCents, i.payUrl]), [
        ['1501', 'unpaid', 16000, 'https://connect.intuit.com/pay/501']
      ]);
    }
  });

  test('the existing payment sync marks an imported invoice paid once QuickBooks shows it paid', async () => {
    await seed();
    await makeImporter(makeQuickbooks()).run({ actorId: 'owner1' });
    const fake = makeFakeQuickbooks();
    fake.invoices.set('501', { id: '501', totalCents: 16000, balanceCents: 16000, emailStatus: 'EmailSent' });
    fake.invoices.set('502', { id: '502', totalCents: 7500, balanceCents: 7500, emailStatus: 'EmailSent' });
    const store = createClassStore({ db });
    const engine = createBillingEngine({
      store, quickbooks: fake,
      getSettings: async () => ({ classBillingEnabled: true, timezone: 'America/Los_Angeles' }),
      isQuickbooksConnected: async () => true,
      ensureCustomer: async () => '1', getItemIds: async () => ({ tuition: '11', registration: '12' }),
      invalidateItemIds: async () => {}, invalidateCustomer: async () => {},
      getRealmId: async () => REALM,
      getToday: () => '2026-12-21', log: () => {}
    });
    let summary = await engine.syncPayments({ actor: 'test' });
    assert.equal(summary.paid, 0);
    assert.equal(summary.mismatched, 0);
    fake.pay('501');
    summary = await engine.syncPayments({ actor: 'test' });
    assert.equal(summary.paid, 1);
    assert.equal((await db.doc(`invoices/qbo-${REALM}-501`).get()).data().status, 'paid');
    assert.equal((await db.doc(`invoices/qbo-${REALM}-502`).get()).data().status, 'sent');
  });

  test('only an owner can preview or run the import, and a refused call reads nothing', async () => {
    await seed();
    const call = (name, pin) => fns[name].run({ data: { adminPin: pin }, rawRequest: { ip: '10.77.1.1', headers: {} } });
    for (const name of ['previewQuickbooksImport', 'runQuickbooksImport']) {
      await assert.rejects(call(name, EMPLOYEE_PIN), (error) => error.code === 'permission-denied');
      await assert.rejects(call(name, '0000'), (error) => ['permission-denied', 'unauthenticated', 'invalid-argument'].includes(error.code));
    }
    assert.equal((await db.collection('invoices').get()).size, 0);
  });
}
