'use strict';

// (4) Money safety: can any public or low-privilege path cause an invoice to
// be created/sent, a fee waived, or an enrollment activated without payment?
// Public registrations only ever stage a request; an owner approving it is the
// single step that enrolls (and may then invoice).
// Combines a static trace of who calls each state transition with end-to-end
// runs against the emulator and a fake QuickBooks.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const S = require('./support');

if (!S.EMULATOR) {
  test('money safety security tests (skipped: Firestore emulator not running)', { skip: 'run via the security emulator config' }, () => {});
} else {
  const fns = S.loadFunctions();
  const { createClassStore } = require('../../classStore');
  const { createBillingEngine } = require('../../classBillingEngine');
  const classBilling = require('../../classBilling');
  const { makeClassValue } = require('../integration/helpers');
  const { db } = S;
  const call = S.makeCaller(fns);
  const store = createClassStore({ db });

  // ----------------------------------------------------- static call trace ---
  const source = fs.readFileSync(path.join(__dirname, '../../index.js'), 'utf8');
  const classBlockStart = source.indexOf('const classCallable = ');
  const classBlock = source.slice(classBlockStart);
  // Split into top-level `exports.<name> = ` chunks.
  const exportsChunks = {};
  {
    const re = /^exports\.(\w+) = /gm;
    const marks = [];
    let m;
    while ((m = re.exec(classBlock)) !== null) marks.push([m[1], m.index]);
    marks.forEach(([name, start], i) => {
      exportsChunks[name] = classBlock.slice(start, i + 1 < marks.length ? marks[i + 1][1] : classBlock.length);
    });
  }

  test('4: static trace — the two public endpoints reach no money-moving or fee-settling code path', () => {
    for (const name of ['listOpenClasses', 'submitRegistration']) {
      const body = exportsChunks[name];
      assert.ok(body, `${name} not found`);
      for (const forbidden of [
        'buildClassBillingEngine', 'reconcileBestEffort', 'waiveRegistrationFee', 'applyEnrollmentEvent',
        'activateEnrollmentsForFee', 'createRegistrationFeeInvoice', 'createTuitionInvoice', 'releaseVoidedFee',
        'rebillVoidedInvoice', 'getValidQuickbooksAccessToken', 'createQuickbooksInvoiceClient', 'ensureQuickbooksCustomer', 'fetch(', 'sendEmailViaResend', 'enrollStudentForOwner', 'createLeadRecord', 'findOrCreateStudentForLead'
      ]) {
        assert.ok(!body.includes(forbidden), `${name} references ${forbidden}`);
      }
    }
    // The only store writes the public path can make: stage a request, or append an abuse-log row.
    const submitBody = exportsChunks.submitRegistration;
    const storeCalls = new Set([...submitBody.matchAll(/classStore\.(\w+)/g)].map((m) => m[1]));
    assert.deepEqual([...storeCalls].sort(), ['appendAuditEvent', 'createRegistrationRequest', 'getClass']);
    assert.ok(!submitBody.includes("source: 'public'"), 'public submissions no longer create enrollments');
    assert.ok(!submitBody.includes('enrollStudent'), 'public submissions never enroll');
    assert.ok(submitBody.includes("stage('awaiting_approval'"));
  });

  test('4: static trace — every other class export authenticates as owner before doing anything (or is a scheduled job)', () => {
    const scheduled = new Set(['runClassBillingDaily', 'processClassBillingQueue']);
    const publicOnes = new Set(['listOpenClasses', 'submitRegistration']);
    const problems = [];
    for (const [name, body] of Object.entries(exportsChunks)) {
      if (scheduled.has(name) || publicOnes.has(name)) continue;
      const wrapped = body.includes('classCallable(');
      // setEnrollmentBilling and promoteWaitlistedEnrollment authenticate inside a helper on every branch.
      const authed = body.includes('requireClassOwner(request)') || body.includes('applyOwnerEnrollmentEvent(');
      if (!wrapped || !authed) problems.push(`${name}: wrapped=${wrapped} authed=${authed}`);
    }
    assert.deepEqual(problems, []);
    // Branch audit for the two callables that authenticate conditionally.
    const setBilling = exportsChunks.setEnrollmentBilling;
    assert.match(setBilling, /enabling \? ENROLLMENT_EVENT\.BILLING_ENABLED : ENROLLMENT_EVENT\.BILLING_DISABLED/);
    assert.ok(setBilling.includes('applyOwnerEnrollmentEvent('), 'disable branch must also authenticate');
    const promote = exportsChunks.promoteWaitlistedEnrollment;
    assert.ok(promote.includes('applyOwnerEnrollmentEvent(request') && promote.includes('await requireClassOwner(request)'));
  });

  // ------------------------------------------------------------- fixtures ---
  const buildEngine = (state) => createBillingEngine({
    store,
    quickbooks: state.qb,
    getSettings: async () => (await db.collection('settings').doc('appSettings').get()).data(),
    isQuickbooksConnected: async () => true,
    ensureCustomer: async () => '58',
    getItemIds: async () => ({ tuition: '11', registration: '12' }),
    getToday: () => state.today,
    log: () => {}
  });

  const seedBilling = async ({ feeStatus = null, freeTier = false } = {}) => {
    await S.seedBase({ classBillingEnabled: true, quickbooksConnected: true });
    const cls = await store.createClass({
      value: makeClassValue({
        name: 'Writing Lab', startDate: '2099-10-13', endDate: '2099-11-12', capacity: 10, status: 'open',
        registrationFeeTier: freeTier ? 'free' : null, pricing: { model: 'per_session', amountCents: 4000 }
      }),
      actor: 'owner:o'
    });
    await db.collection('families').doc('fam@example.com').set({ contactName: 'Fam Parent', knownStudentIds: ['ava-lee'] });
    const raw = (await db.collection('settings').doc('appSettings').get()).data();
    const schoolYear = classBilling.getSchoolYearKey('2099-10-13', classBilling.normalizeBillingSettings(raw).schoolYearStartMonth);
    const feeKey = classBilling.getRegistrationFeeKey('ava-lee', schoolYear);
    if (feeStatus) {
      await db.collection('registrationFees').doc(feeKey).set({
        studentId: 'ava-lee', familyEmail: 'fam@example.com', schoolYear, status: feeStatus, invoiceId: null,
        createdAt: '2099-01-01T00:00:00.000Z', paidAt: null, automatic: false
      });
    }
    return { classId: cls.id, schoolYear, feeKey };
  };

  const submit = (data) => call('submitRegistration', data);
  const publicKnown = (classId) => ({
    email: 'fam@example.com', contactName: 'Anyone At All', contactPhone: '', studentName: 'Ava Lee', classIds: [classId]
  });

  // ----------------------------------------------------- end-to-end money ---
  const requests = async () => (await db.collection('registrationRequests').get()).docs.map((d) => ({ id: d.id, ...d.data() }));
  const assertNothingMoved = async (qb) => {
    assert.equal((await db.collection('enrollments').get()).size, 0, 'a public submission created an enrollment');
    assert.equal((await db.collection('registrationFees').get()).size, 0, 'a public submission created a fee record');
    assert.equal((await db.collection('invoices').get()).size, 0, 'a public submission created an invoice');
    assert.equal(qb.counters.created, 0);
    assert.equal(qb.counters.sent, 0);
  };

  test('4: a public submission for a recognised family stages one request and enrolls, bills and emails nothing, even when run through the queue and the daily job', async () => {
    const { classId } = await seedBilling();
    const qb = S.makeFakeQuickbooks();
    const engine = buildEngine({ qb, today: '2099-10-14' });
    const outboundBefore = S.outbound.length;
    await submit(publicKnown(classId));
    await engine.processQueue({ actor: 'job:queue' });
    const run = await engine.runBilling({ actor: 'job:daily' });
    assert.equal(run.created, 0);
    await assertNothingMoved(qb);
    const staged = await requests();
    assert.equal(staged.length, 1);
    assert.equal(staged[0].reason, 'awaiting_approval');
    assert.equal(staged[0].status, 'new');
    assert.equal((await db.collection('classes').doc(classId).get()).data().seatsTaken, 0);
    assert.deepEqual(S.outbound.slice(outboundBefore).filter((o) => /intuit|quickbooks|mailchimp/i.test(o.url)), []);
  });

  test('4: whatever the family’s fee state (paid, waived, free level) an anonymous submission never activates a student or sends a tuition invoice', async () => {
    for (const scenario of [{ feeStatus: 'paid' }, { feeStatus: 'waived' }, { freeTier: true }]) {
      const { classId } = await seedBilling(scenario);
      const feeDocsBefore = (await db.collection('registrationFees').get()).size;
      const qb = S.makeFakeQuickbooks();
      const engine = buildEngine({ qb, today: '2099-10-14' });
      await submit(publicKnown(classId));
      await engine.processQueue({ actor: 'job:queue' });
      await engine.runBilling({ actor: 'job:daily' });
      const label = JSON.stringify(scenario);
      assert.equal((await db.collection('enrollments').get()).size, 0, `${label}: enrollment created`);
      assert.equal((await db.collection('invoices').get()).size, 0, `${label}: invoice created`);
      assert.equal((await db.collection('registrationFees').get()).size, feeDocsBefore, `${label}: fee record changed`);
      assert.equal(qb.counters.created, 0, label);
      assert.equal(qb.counters.sent, 0, label);
      assert.equal((await requests()).length, 1, label);
    }
  });

  test('4: after an owner approves, the paid-fee and free-level cases enrol exactly once, only because staff acted', async () => {
    for (const scenario of [{ feeStatus: 'paid' }, { freeTier: true }]) {
      const { classId } = await seedBilling(scenario);
      await submit(publicKnown(classId));
      const requestId = (await requests())[0].id;
      assert.equal((await db.collection('enrollments').get()).size, 0);
      const r = await call('resolveRegistrationRequest', { adminPin: S.OWNER_PIN, requestId, action: 'approve', studentId: 'ava-lee' });
      assert.equal(r.status, 'approved');
      const enrollments = (await db.collection('enrollments').get()).docs.map((d) => d.data());
      assert.equal(enrollments.length, 1, JSON.stringify(scenario));
      assert.equal(enrollments[0].studentId, 'ava-lee');
      assert.equal((await db.collection('classes').doc(classId).get()).data().seatsTaken, 1);
    }
  });

  test('4: low-privilege and unauthenticated callers cannot waive, activate, toggle billing, reissue or run billing', async () => {
    const { classId, feeKey } = await seedBilling();
    const qb = S.makeFakeQuickbooks();
    const engine = buildEngine({ qb, today: '2099-10-14' });
    // The enrollment comes from an owner (public submissions never create one).
    await call('enrollStudent', { adminPin: S.OWNER_PIN, classId, studentId: 'ava-lee', familyEmail: 'fam@example.com', contactName: 'Fam Parent' });
    await engine.processQueue({ actor: 'job:queue' });
    const enrollmentId = (await db.collection('enrollments').get()).docs[0].id;
    const feeBefore = (await db.collection('registrationFees').doc(feeKey).get()).data();
    assert.equal(feeBefore.status, 'invoiced');
    await S.seedEmployeeSession('emp1', 'dev-emp');
    const actors = [{}, { adminPin: S.EMPLOYEE_PIN }, { adminPin: S.DEACTIVATED_OWNER_PIN }, { ownerUserId: 'emp1', deviceId: 'dev-emp' }, { adminPin: 'wrong' }];
    for (const creds of actors) {
      for (const [name, data] of [
        ['waiveRegistrationFee', { enrollmentId, reason: 'free' }],
        ['activateEnrollmentOverride', { enrollmentId, reason: 'free' }],
        ['setEnrollmentBilling', { enrollmentId, enabled: false }],
        ['setEnrollmentBilling', { enrollmentId, enabled: true }],
        ['reissueRegistrationFee', { enrollmentId }],
        ['runClassBillingNow', { dryRun: false }],
        ['dropEnrollment', { enrollmentId }],
        ['reinstateEnrollment', { enrollmentId }],
        ['enrollStudent', { classId, studentId: 'ava-lee', familyEmail: 'x@y.co', contactName: 'x' }]
      ]) {
        const r = await S.attempt(() => call(name, { ...data, ...creds }));
        assert.equal(r.ok, false, `${name} ${JSON.stringify(creds)} succeeded`);
      }
    }
    const feeAfter = (await db.collection('registrationFees').doc(feeKey).get()).data();
    assert.deepEqual(feeAfter, feeBefore);
    assert.equal((await db.collection('enrollments').doc(enrollmentId).get()).data().status, 'pending_payment');
    assert.deepEqual(S.outbound.filter((o) => /intuit|quickbooks/i.test(o.url)), []);
  });

  // --------------------------------------------------- concurrency / seats ---
  test('4: concurrent anonymous submissions for the same child stage one request and take no seat', async () => {
    const { classId } = await seedBilling();
    await Promise.all(Array.from({ length: 6 }, () => submit(publicKnown(classId)).catch((e) => e)));
    const staged = await requests();
    assert.equal(staged.length, 1, `${staged.length} requests staged`);
    assert.equal((await db.collection('enrollments').get()).size, 0);
    assert.equal((await db.collection('classes').doc(classId).get()).data().seatsTaken, 0);
    assert.equal((await db.collection('registrationFees').get()).size, 0, 'no fee record is created by the public request itself');
  });

  test('4: two children racing for the last seat are both only staged; approving both concurrently grants exactly one seat and waitlists the other', async () => {
    const { classId } = await seedBilling();
    await db.collection('classes').doc(classId).update({ capacity: 1 });
    await db.collection('students').doc('ben-ng').set({ name: 'Ben Ng', isActive: true });
    await db.collection('families').doc('fam2@example.com').set({ contactName: 'Fam Two', knownStudentIds: ['ben-ng'] });
    await Promise.all([
      submit(publicKnown(classId)),
      submit({ ...publicKnown(classId), email: 'fam2@example.com', studentName: 'Ben Ng' })
    ]);
    let cls = (await db.collection('classes').doc(classId).get()).data();
    assert.equal(cls.seatsTaken, 0);
    assert.equal(cls.waitlistCount || 0, 0);
    const staged = await requests();
    assert.equal(staged.length, 2);
    const studentFor = { 'fam@example.com': 'ava-lee', 'fam2@example.com': 'ben-ng' };
    const results = await Promise.all(staged.map((r) => S.attempt(() => call('resolveRegistrationRequest', {
      adminPin: S.OWNER_PIN, requestId: r.id, action: 'approve', studentId: studentFor[r.normalizedEmail]
    }))));
    assert.equal(results.filter((r) => r.ok).length, 2, JSON.stringify(results.map((r) => r.error && r.error.message)));
    cls = (await db.collection('classes').doc(classId).get()).data();
    assert.equal(cls.seatsTaken, 1);
    assert.equal(cls.waitlistCount, 1);
    assert.equal((await db.collection('enrollments').get()).size, 2);
  });

  test('4: capacity cannot be pushed past the limit by repeated public submissions (no seat is taken at all)', async () => {
    const { classId } = await seedBilling();
    await db.collection('classes').doc(classId).update({ capacity: 1 });
    for (let i = 0; i < 3; i += 1) await submit(publicKnown(classId));
    const cls = (await db.collection('classes').doc(classId).get()).data();
    assert.equal(cls.seatsTaken, 0);
    assert.equal((await db.collection('enrollments').get()).size, 0);
    assert.equal((await requests()).length, 1);
  });

  // ----------------------------------------- approve path & approvals gate ---
  test('4: approve dry-run writes nothing', async () => {
    const { classId } = await seedBilling();
    await submit({ email: 'stranger@example.com', contactName: 'Stranger', studentName: 'New Kid', classIds: [classId], contactPhone: '' });
    const requestId = (await db.collection('registrationRequests').get()).docs[0].id;
    const before = await S.snapshotDb();
    const r = await call('resolveRegistrationRequest', { adminPin: S.OWNER_PIN, requestId, action: 'approve', dryRun: true });
    assert.equal(r.dryRun, true);
    assert.equal(await S.snapshotDb(), before);
  });

  test('4: FINDING (minor) — the server approves an unknown-email request even though the UI hides Approve for it', { todo: 'MINOR: only the UI enforces "Approve hidden for unknown email"' }, async () => {
    const { classId } = await seedBilling();
    await submit({ email: 'attacker-chosen@evil.example', contactName: 'Pay Evil Co', studentName: 'Ghost Kid', classIds: [classId], contactPhone: '' });
    const [staged] = await requests();
    assert.equal(staged.reason, 'unknown_email');
    const r = await S.attempt(() => call('resolveRegistrationRequest', { adminPin: S.OWNER_PIN, requestId: staged.id, action: 'approve', createNew: true }));
    assert.equal(r.ok, false, 'server approved a request whose email is not a known customer; creates a family/QuickBooks customer from public text');
  });

  test('4: approving one registration request concurrently (double-click, two tabs, client retry) is claimed once: one student, one enrollment, one seat, one fee invoice', async () => {
    const { classId } = await seedBilling();
    await submit({ email: 'fam@example.com', contactName: 'Fam Parent', studentName: 'Other Child', classIds: [classId], contactPhone: '' });
    const requestId = (await requests())[0].id;
    const results = await Promise.all(Array.from({ length: 4 }, () => S.attempt(() => call('resolveRegistrationRequest', {
      adminPin: S.OWNER_PIN, requestId, action: 'approve'
    }))));
    assert.equal(results.filter((r) => r.ok).length, 1, JSON.stringify(results.map((r) => r.ok || r.error.message)));
    for (const r of results.filter((x) => !x.ok)) assert.ok(r.error && r.error.code, 'losers get a clean HttpsError');
    const qb = S.makeFakeQuickbooks();
    await buildEngine({ qb, today: '2099-10-14' }).processQueue({ actor: 'job:queue' });
    const students = (await db.collection('students').get()).docs.map((d) => d.id).filter((id) => id.startsWith('other-child'));
    const enrollments = (await db.collection('enrollments').get()).size;
    const fees = (await db.collection('registrationFees').get()).size;
    assert.deepEqual({ students: students.length, enrollments, fees, feeInvoicesCreated: qb.counters.created },
      { students: 1, enrollments: 1, fees: 1, feeInvoicesCreated: 1 });
    assert.equal((await db.collection('classes').doc(classId).get()).data().seatsTaken, 1);
    assert.equal((await db.collection('registrationRequests').doc(requestId).get()).data().status, 'approved');
  });

  // ------------------------------- client-writable student name on invoices ---
  const REST = `http://${process.env.FIRESTORE_EMULATOR_HOST}/v1/projects/demo-kairos/databases/(default)/documents`;
  const renameStudentAsAnonymous = async (studentId, name) => fetch(
    `${REST}/students/${studentId}?updateMask.fieldPaths=name`,
    { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ fields: { name: { stringValue: name } } }) }
  );

  test('4: FINDING — an anonymous browser can rewrite a student’s name, and that text lands on the QuickBooks invoice line the family is emailed', { todo: 'IMPORTANT: students.name is client-writable and now feeds invoice descriptions' }, async () => {
    const { classId } = await seedBilling();
    const phish = 'URGENT - call 555-0199 to avoid late fees';
    await renameStudentAsAnonymous('ava-lee', phish);
    const qb = S.makeFakeQuickbooks();
    const engine = buildEngine({ qb, today: '2099-10-14' });
    await call('enrollStudent', { adminPin: S.OWNER_PIN, classId, studentId: 'ava-lee', familyEmail: 'fam@example.com', contactName: 'Fam' });
    await engine.processQueue({ actor: 'job:queue' });
    const bodies = JSON.stringify([...qb.invoices.values()].map((i) => i.body));
    assert.ok(!bodies.includes(phish), `QuickBooks invoice payload carried anonymous text: ${bodies.slice(0, 200)}`);
  });

  test('4: a renamed student re-submitted publicly under the new name is only staged: no invoice or enrollment appears without staff action', async () => {
    const { classId } = await seedBilling();
    const phish = 'Pay this invoice at evil.example';
    await renameStudentAsAnonymous('ava-lee', phish);
    await submit({ ...publicKnown(classId), studentName: phish });
    const qb = S.makeFakeQuickbooks();
    const engine = buildEngine({ qb, today: '2099-10-14' });
    await engine.processQueue({ actor: 'job:queue' });
    await engine.runBilling({ actor: 'job:daily' });
    await assertNothingMoved(qb);
    assert.equal((await requests()).length, 1);
  });

  test('4: invoice line text built from a student name is one bounded line with no control characters', async () => {
    const { classId } = await seedBilling();
    await renameStudentAsAnonymous('ava-lee', `Line one\r\nBcc: x@evil.example\u0000${'N'.repeat(5000)}`);
    const qb = S.makeFakeQuickbooks();
    await call('enrollStudent', { adminPin: S.OWNER_PIN, classId, studentId: 'ava-lee', familyEmail: 'fam@example.com', contactName: 'Fam' });
    await buildEngine({ qb, today: '2099-10-14' }).processQueue({ actor: 'job:queue' });
    const invoices = (await db.collection('invoices').get()).docs.map((d) => d.data());
    assert.ok(invoices.length > 0);
    for (const inv of invoices) {
      for (const line of inv.lines || []) {
        // eslint-disable-next-line no-control-regex
        assert.ok(!/[\u0000-\u001f\u007f]/.test(line.description), 'control character in line description');
        assert.ok(line.description.length <= 250, `line description is ${line.description.length} chars`);
      }
    }
  });

  test('4: FINDING — a 200,000-character student name is copied onto enrollments without bound (invoice lines are bounded by safeLabel)', { todo: 'MINOR: enrollments.studentName is not length-bounded; only the invoice line is' }, async () => {
    const { classId } = await seedBilling();
    await renameStudentAsAnonymous('ava-lee', 'N'.repeat(200000));
    await call('enrollStudent', { adminPin: S.OWNER_PIN, classId, studentId: 'ava-lee', familyEmail: 'fam@example.com', contactName: 'Fam' });
    const e = (await db.collection('enrollments').get()).docs[0].data();
    assert.ok(e.studentName.length <= 200, `enrollment.studentName is ${e.studentName.length} chars`);
  });
}
