'use strict';

// The first parent portal page's data. The main guarantee: a signed-in
// parent sees their own family and nothing else, and no internal field
// (QuickBooks ids, audit data, rates, dob, notes) is ever returned.

const test = require('node:test');
const assert = require('node:assert/strict');
const { EMULATOR, db, clearDatabase } = require('./helpers');

if (!EMULATOR) {
  test('parent overview tests (skipped: Firestore emulator not running)', { skip: 'run via npm run test:integration' }, () => {});
} else {
  process.env.GCLOUD_PROJECT = 'demo-kairos';
  process.env.QUICKBOOKS_TOKEN_ENCRYPTION_KEY = 'test-secret-key';
  const fns = require('../../index.js');

  const { getAuth } = require('firebase-admin/auth');
  let n = 0;
  const overview = async (email, data = {}) => {
    n += 1;
    const uid = `uid-${email}`;
    try { await getAuth().deleteUser(uid); } catch { /* not there yet */ }
    await getAuth().createUser({ uid, email, emailVerified: true });
    return fns.getParentOverview.run({
      data, rawRequest: { ip: `10.99.0.${n % 250}`, headers: {} },
      auth: { uid: `uid-${email}`, token: { email, email_verified: true } }
    });
  };

  const PAY = 'https://connect.intuit.com/portal/app/CommerceNetwork/view/scs-v1-abc';

  const seed = async () => {
    await clearDatabase();
    await db.doc('settings/appSettings').set({ timezone: 'America/New_York' });
    // Family A: two kids, one class, card on file, one unpaid + one paid invoice.
    await db.doc('families/mom@example.com').set({
      contactName: 'Mom Lee', quickbooksCustomerId: 'QB-SECRET', paymentMethodStatus: 'completed',
      knownStudentIds: ['ava-lee'], extraParentEmails: ['dad@example.com'], paymentLinkToken: 'tok-secret'
    });
    await db.doc('parentLogins/dad@example.com').set({ familyEmail: 'mom@example.com' });
    await db.doc('students/ava-lee').set({ name: 'Ava Lee', isActive: true, hasSignedWaiver: true, dob: '2016-04-01' });
    await db.doc('students/max-lee').set({ name: 'Max Lee', isActive: true, hasSignedWaiver: false });
    await db.doc('classes/c1').set({
      name: 'Writing Lab', status: 'open', schedule: { weekdays: [2, 4], startTime: '15:30', endTime: '16:30' },
      startDate: '2026-09-01', endDate: '2026-12-18', instructorId: 'tutor1', capacity: 10, pricing: { model: 'per_session', amountCents: 4000 }
    });
    await db.doc('enrollments/c1__max-lee').set({ classId: 'c1', studentId: 'max-lee', studentName: 'Max Lee', familyEmail: 'mom@example.com', status: 'active', startDate: '2026-09-08' });
    await db.doc('enrollments/c1__ava-lee').set({ classId: 'c1', studentId: 'ava-lee', studentName: 'Ava Lee', familyEmail: 'mom@example.com', status: 'dropped' });
    await db.doc('invoices/i1').set({
      kind: 'tuition', familyEmail: 'mom@example.com', status: 'sent', payUrl: PAY, quickbooksInvoiceId: 'QB-INV-1',
      quickbooksDocNumber: '1001', sentAt: '2026-12-01T00:00:00.000Z', createdAt: '2026-12-01T00:00:00.000Z',
      lines: [{ description: 'Writing Lab, Dec', amountCents: 16000, unitCents: 4000, qty: 4, enrollmentId: 'c1__max-lee' }],
      lastError: 'internal note'
    });
    await db.doc('invoices/i0').set({
      kind: 'registration', familyEmail: 'mom@example.com', status: 'paid', payUrl: PAY, quickbooksDocNumber: '1000',
      sentAt: '2026-09-01T00:00:00.000Z', paidAt: '2026-09-03T00:00:00.000Z', lines: [{ description: 'Registration fee 2026-27', amountCents: 7500 }]
    });
    // Not shown: not yet emailed, and void.
    await db.doc('invoices/i2').set({ kind: 'tuition', familyEmail: 'mom@example.com', status: 'pending', lines: [{ description: 'Jan', amountCents: 100 }] });
    await db.doc('invoices/i3').set({ kind: 'tuition', familyEmail: 'mom@example.com', status: 'void', lines: [{ description: 'Old', amountCents: 100 }] });
    // Family B, which family A must never see.
    await db.doc('families/other@example.com').set({ contactName: 'Other Family' });
    await db.doc('students/zoe-ng').set({ name: 'Zoe Ng', isActive: true });
    await db.doc('enrollments/c1__zoe-ng').set({ classId: 'c1', studentId: 'zoe-ng', familyEmail: 'other@example.com', status: 'active' });
    await db.doc('invoices/o1').set({ kind: 'tuition', familyEmail: 'other@example.com', status: 'sent', payUrl: `${PAY}-other`, lines: [{ description: 'Zoe', amountCents: 999 }] });
  };

  test('a parent sees their kids, classes, invoices and card status', async () => {
    await seed();
    const result = await overview('mom@example.com');
    assert.deepEqual(result.family, { contactName: 'Mom Lee', signedInAs: 'mom@example.com' });
    assert.deepEqual(result.children.map((c) => [c.name, c.waiverSigned]), [['Ava Lee', true], ['Max Lee', false]]);
    assert.deepEqual(result.children[0].classes, []); // dropped enrollment hidden
    assert.deepEqual(result.children[1].classes, [{
      name: 'Writing Lab', schedule: { weekdays: [2, 4], startTime: '15:30', endTime: '16:30' },
      startDate: '2026-09-08', endDate: '2026-12-18', status: 'active'
    }]);
    assert.deepEqual(result.invoices.map((i) => [i.id, i.status, i.totalCents, i.payUrl]), [['i1', 'unpaid', 16000, PAY], ['i0', 'paid', 7500, null]]);
    assert.deepEqual(result.card, { status: 'on_file' });
    assert.equal(result.office.phone, '(831) 500-2520');
  });

  test('a second parent login sees the same family', async () => {
    await seed();
    const result = await overview('dad@example.com');
    assert.equal(result.family.signedInAs, 'dad@example.com');
    assert.deepEqual(result.children.map((c) => c.name), ['Ava Lee', 'Max Lee']);
  });

  test('nothing from another family, and no internal field, is ever returned', async () => {
    await seed();
    const text = JSON.stringify(await overview('mom@example.com', { familyEmail: 'other@example.com' }));
    for (const leak of ['Zoe', 'other@example.com', '-other', 'QB-SECRET', 'QB-INV-1', 'tok-secret', '2016-04-01', 'internal note', 'unitCents', 'enrollmentId', 'instructorId', 'tutor1', 'pricing', 'Jan', 'Old', 'dad@example.com']) {
      assert.ok(!text.includes(leak), `overview leaked ${leak}`);
    }
  });

  test('a pay link is only returned for an unpaid invoice and only if it is https', async () => {
    await seed();
    await db.doc('invoices/i1').update({ payUrl: 'javascript:alert(1)' });
    const result = await overview('mom@example.com');
    assert.equal(result.invoices.find((i) => i.id === 'i1').payUrl, null);
  });

  // --- What the family owes ---------------------------------------------------
  // The seeded invoice i1 is $160.00. Every expected amount below is worked
  // out by hand from that figure, never from the code under test.
  const invoiceById = (result, id) => result.invoices.find((invoice) => invoice.id === id);

  test('a partly paid invoice shows what is still owed, not the full total', async () => {
    await seed();
    // $160.00 invoice, $100.00 paid in QuickBooks: $60.00 left.
    await db.doc('invoices/i1').update({ quickbooksTotalCents: 16000, quickbooksBalanceCents: 6000 });
    const invoice = invoiceById(await overview('mom@example.com'), 'i1');
    assert.equal(invoice.totalCents, 16000);
    assert.equal(invoice.balanceCents, 6000);
  });

  test('a partly paid invoice imported before the balance was tracked still shows what is owed', async () => {
    await seed();
    await db.doc('invoices/i1').update({ kind: 'imported', importedBalanceCents: 2550 });
    assert.equal(invoiceById(await overview('mom@example.com'), 'i1').balanceCents, 2550);
  });

  test('an invoice never checked in QuickBooks owes its full total, and a paid one owes nothing', async () => {
    await seed();
    const result = await overview('mom@example.com');
    assert.equal(invoiceById(result, 'i1').balanceCents, 16000);
    assert.equal(invoiceById(result, 'i0').balanceCents, 0);
    assert.equal(invoiceById(result, 'i0').totalCents, 7500);
  });

  test('when QuickBooks has a different total, the parent sees the amount QuickBooks will charge', async () => {
    await seed();
    // Staff took $20.00 off the $160.00 invoice in QuickBooks.
    await db.doc('invoices/i1').update({ quickbooksTotalCents: 14000, quickbooksBalanceCents: 14000 });
    const invoice = invoiceById(await overview('mom@example.com'), 'i1');
    assert.equal(invoice.totalCents, 14000);
    assert.equal(invoice.balanceCents, 14000);
    assert.deepEqual(invoice.lines, [
      { description: 'Writing Lab, Dec', amountCents: 16000 },
      { description: 'Adjustment', amountCents: -2000 }
    ]);
  });

  test('a waived registration fee is never shown as money owed', async () => {
    await seed();
    await db.doc('invoices/fee').set({
      kind: 'registration', familyEmail: 'mom@example.com', status: 'sent', feeWaived: true, payUrl: PAY,
      sentAt: '2026-12-02T00:00:00.000Z', lines: [{ description: 'Registration fee 2026-27', amountCents: 7500 }]
    });
    assert.equal(invoiceById(await overview('mom@example.com'), 'fee'), undefined);
    // If they paid it anyway, it stays in their history.
    await db.doc('invoices/fee').update({ status: 'paid', paidAt: '2026-12-03T00:00:00.000Z' });
    assert.equal(invoiceById(await overview('mom@example.com'), 'fee').status, 'paid');
  });

  test('an old unpaid invoice is never pushed off the list by newer paid ones', async () => {
    await seed();
    const batch = db.batch();
    for (let i = 0; i < 30; i += 1) {
      batch.set(db.doc(`invoices/newer-${i}`), {
        kind: 'tuition', familyEmail: 'mom@example.com', status: 'paid',
        sentAt: `2026-12-${String((i % 20) + 5).padStart(2, '0')}T00:00:00.000Z`,
        paidAt: '2026-12-28T00:00:00.000Z', lines: [{ description: 'Week', amountCents: 4000 }]
      });
    }
    await batch.commit();
    const result = await overview('mom@example.com');
    assert.equal(result.invoices.length, 24);
    assert.equal(invoiceById(result, 'i1').status, 'unpaid');
  });

  test('card status maps to on_file / requested / none', async () => {
    await seed();
    await db.doc('families/mom@example.com').update({ paymentMethodStatus: 'sent' });
    assert.equal((await overview('mom@example.com')).card.status, 'requested');
    await db.doc('families/mom@example.com').update({ paymentMethodStatus: 'declined_note' });
    assert.equal((await overview('mom@example.com')).card.status, 'none');
  });

  test('unknown or unverified parents get nothing', async () => {
    await seed();
    await assert.rejects(overview('stranger@example.com'), (e) => e.code === 'permission-denied');
    await assert.rejects(fns.getParentOverview.run({ data: {}, rawRequest: { ip: '10.99.1.1', headers: {} } }), (e) => e.code === 'unauthenticated');
    await assert.rejects(fns.getParentOverview.run({
      data: {}, rawRequest: { ip: '10.99.1.2', headers: {} }, auth: { uid: 'uid-mom@example.com', token: { email: 'mom@example.com', email_verified: false } }
    }), (e) => e.code === 'permission-denied');
  });
}
