'use strict';

// Security / abuse tests for every owner-gated class callable.
//   (1a) credentials: unauthenticated, wrong PIN, non-owner employee (PIN and
//        session), deactivated owner/employee, wrong device, hostile credential
//        values -> a clean HttpsError, no write, no outbound call.
//   (1b) hostile payloads from a REAL owner: every string/number field of each
//        callable is replaced one at a time with ids containing "/", "..",
//        500+ char strings, arrays, objects, prototype-pollution objects,
//        NaN/Infinity/negative/huge numbers, HTML ... -> never a non-HttpsError
//        (a "500"), never a write when rejected, Object.prototype never polluted.
//
// Findings are encoded as `todo` tests (they run and report but do not fail
// the suite) so the file documents current behaviour without hiding anything.

const test = require('node:test');
const assert = require('node:assert/strict');
const S = require('./support');

if (!S.EMULATOR) {
  test('owner callable security tests (skipped: Firestore emulator not running)', { skip: 'run via the security emulator config' }, () => {});
} else {
  const fns = S.loadFunctions();
  const { HttpsError } = require('firebase-functions/v2/https');
  const { createClassStore } = require('../../classStore');
  const { makeClassValue } = require('../integration/helpers');
  const { db } = S;
  const call = S.makeCaller(fns);
  const store = createClassStore({ db });

  const CLIENT_CODES = new Set([
    'invalid-argument', 'permission-denied', 'not-found', 'failed-precondition', 'resource-exhausted',
    'unauthenticated', 'already-exists', 'out-of-range', 'aborted'
  ]);

  // ------------------------------------------------------------ fixtures ---
  const ids = {};
  const seedWorld = async () => {
    await S.seedBase({ classBillingEnabled: false, quickbooksConnected: false });
    const cls = await store.createClass({ value: makeClassValue({ startDate: '2099-10-13', endDate: '2099-11-12', capacity: 5 }), actor: 'seed' });
    const full = await store.createClass({ value: makeClassValue({ name: 'Tiny', startDate: '2099-10-13', endDate: '2099-11-12', capacity: 1 }), actor: 'seed' });
    ids.classId = cls.id;
    ids.fullClassId = full.id;
    const enroll = (classId, studentId, studentName, email, billingEnabled = true) => store.enrollStudent({
      classId, studentId, studentName, familyEmail: email, source: 'admin', actor: 'seed',
      startDate: '2099-10-13', billingEnabled, schoolYear: '2099-100'
    });
    ids.enrollmentId = (await enroll(cls.id, 'ava-lee', 'Ava Lee', 'fam@example.com')).enrollment.id;
    await db.collection('students').doc('ben-ng').set({ name: 'Ben Ng', isActive: true });
    await enroll(full.id, 'ava-lee', 'Ava Lee', 'fam@example.com');
    ids.waitlistedId = (await enroll(full.id, 'ben-ng', 'Ben Ng', 'fam2@example.com')).enrollment.id;
    ids.invoiceId = 'inv-seed';
    await db.collection('invoices').doc(ids.invoiceId).set({
      kind: 'tuition', familyEmail: 'fam@example.com', status: 'void', lines: [], createdAt: '2099-01-01T00:00:00.000Z'
    });
    ids.requestId = 'req-seed';
    await db.collection('registrationRequests').doc(ids.requestId).set({
      email: 'new@example.com', normalizedEmail: 'new@example.com', contactName: 'New Parent',
      contactPhone: '', studentName: 'Cy Doe', normalizedStudentName: 'cy doe', classIds: [cls.id],
      reason: 'unknown_email', status: 'new', createdAt: '2099-01-01T00:00:00.000Z', staffNotifiedAt: null
    });
    await db.collection('families').doc('fam@example.com').set({ contactName: 'Fam Parent', quickbooksCustomerId: 'QB-77' });
    await S.seedEmployeeSession('emp1', 'dev-emp');
    await S.seedEmployeeSession('deadOwner', 'dev-dead');
    await S.seedEmployeeSession('owner1', 'dev-owner');
  };

  const classInput = (overrides = {}) => ({
    name: 'Writing Lab', description: 'Essays', subject: '', gradeMin: '', gradeMax: '',
    instructorId: 'tutor1', roomId: '', schedule: { weekdays: [2, 4], startTime: '15:30', endTime: '16:30' },
    startDate: '2099-10-13', endDate: '2099-11-12', capacity: 3, status: 'open',
    pricing: { model: 'per_session', amount: '40' }, billing: { frequency: 'weekly', timing: 'advance' },
    ...overrides
  });

  // Valid-shaped payload for each owner callable (credentials added by caller).
  const PAYLOADS = () => ({
    getClassBillingConfig: {},
    listClasses: {},
    createClass: { class: classInput() },
    updateClass: { classId: ids.classId, class: classInput() },
    setClassStatus: { classId: ids.classId, status: 'archived' },
    cancelClassSession: { classId: ids.classId, date: '2099-10-15', cancelled: true },
    previewClassBilling: { class: classInput() },
    getClassesAttentionCounts: {},
    getEnrollmentFamilySuggestions: { studentId: 'ava-lee' },
    listEnrollments: { classId: ids.classId },
    enrollStudent: { classId: ids.classId, studentId: 'ben-ng', familyEmail: 'x@example.com', contactName: 'X Parent', contactPhone: '555', startDate: '2099-10-14', dryRun: false },
    dropEnrollment: { enrollmentId: ids.enrollmentId },
    promoteWaitlistedEnrollment: { enrollmentId: ids.waitlistedId, dryRun: false },
    activateEnrollmentOverride: { enrollmentId: ids.enrollmentId, reason: 'goodwill' },
    setEnrollmentBilling: { enrollmentId: ids.enrollmentId, enabled: false },
    reissueRegistrationFee: { enrollmentId: ids.enrollmentId },
    reinstateEnrollment: { enrollmentId: ids.enrollmentId, startDate: '2099-10-20' },
    recountClassSeats: { classId: ids.classId },
    waiveRegistrationFee: { enrollmentId: ids.enrollmentId, reason: 'sibling discount' },
    runClassBillingNow: { dryRun: false },
    listClassInvoices: {},
    acknowledgeVoidedInvoice: { invoiceId: ids.invoiceId },
    rebillClassInvoice: { invoiceId: ids.invoiceId },
    retryClassInvoice: { invoiceId: ids.invoiceId },
    resendClassInvoice: { invoiceId: ids.invoiceId },
    refreshClassInvoiceStatuses: {},
    listClassAuditEvents: { classId: ids.classId },
    listRegistrationRequests: {},
    resolveRegistrationRequest: { requestId: ids.requestId, action: 'dismiss' }
  });
  const OWNER_CALLABLES = Object.keys(PAYLOADS());

  // ---------------------------------------------------------- 1a: auth ---
  const BAD_ACTORS = {
    'unauthenticated (no credentials)': () => ({}),
    'wrong PIN': () => ({ adminPin: '0000' }),
    'non-owner employee PIN': () => ({ adminPin: S.EMPLOYEE_PIN }),
    'deactivated owner PIN': () => ({ adminPin: S.DEACTIVATED_OWNER_PIN }),
    'deactivated employee PIN': () => ({ adminPin: S.DEACTIVATED_EMPLOYEE_PIN }),
    'employee live session (ownerUserId+deviceId)': () => ({ ownerUserId: 'emp1', deviceId: 'dev-emp' }),
    'deactivated owner live session': () => ({ ownerUserId: 'deadOwner', deviceId: 'dev-dead' }),
    'owner userId with a wrong deviceId': () => ({ ownerUserId: 'owner1', deviceId: 'not-my-device' }),
    'owner userId with no deviceId': () => ({ ownerUserId: 'owner1' }),
    'empty-string PIN and session': () => ({ adminPin: '', ownerUserId: '', deviceId: '' }),
    'PIN as boolean true': () => ({ adminPin: true }),
    'PIN as object {$ne:null}': () => ({ adminPin: { $ne: null } }),
    'PIN as 4321-lookalike number 1111': () => ({ adminPin: 1111 })
  };

  let authCases = 0;
  test('1a: every owner callable refuses every non-owner credential with a clean HttpsError and changes nothing', async () => {
    await seedWorld();
    const before = await S.snapshotDb();
    const outboundBefore = S.outbound.length;
    const failures = [];
    for (const name of OWNER_CALLABLES) {
      for (const [label, makeCreds] of Object.entries(BAD_ACTORS)) {
        authCases += 1;
        const payload = { ...PAYLOADS()[name], ...makeCreds() };
        const r = await S.attempt(() => call(name, payload));
        if (r.ok) failures.push(`${name} / ${label}: SUCCEEDED`);
        else if (!(r.error instanceof HttpsError)) failures.push(`${name} / ${label}: non-HttpsError ${r.error && r.error.constructor.name}: ${r.error && r.error.message}`);
        else if (!['permission-denied', 'invalid-argument', 'resource-exhausted', 'unauthenticated'].includes(r.error.code)) {
          failures.push(`${name} / ${label}: unexpected code ${r.error.code}`);
        }
      }
    }
    assert.deepEqual(failures, []);
    assert.equal(await S.snapshotDb(), before, 'a refused call must not write anything');
    assert.equal(S.outbound.length, outboundBefore, 'no outbound network call for a refused call');
    console.log(`# 1a auth matrix: ${authCases} cases`);
  });

  test('1a: calls with data = null / array / string / number are refused cleanly', async () => {
    await seedWorld();
    const before = await S.snapshotDb();
    const weird = [undefined, null, [], 'x', 5, true, [{ adminPin: S.OWNER_PIN }]];
    const failures = [];
    let n = 0;
    for (const name of OWNER_CALLABLES) {
      for (const data of weird) {
        n += 1;
        const r = await S.attempt(() => call(name, data));
        if (r.ok) failures.push(`${name}(${JSON.stringify(data)}) succeeded`);
        else if (!(r.error instanceof HttpsError)) failures.push(`${name}(${JSON.stringify(data)}): ${r.error.constructor.name} ${r.error.message}`);
      }
    }
    assert.deepEqual(failures, []);
    assert.equal(await S.snapshotDb(), before);
    console.log(`# 1a non-object data: ${n} cases`);
  });

  // The PIN field is an array holding the real PIN: String(['4321']) === '4321'.
  // Not an escalation (the PIN is still required) but a type-confusion note.
  test('1a: credential type confusion — array PIN is not accepted as a different identity', async () => {
    await seedWorld();
    const r = await S.attempt(() => call('listClasses', { adminPin: [S.EMPLOYEE_PIN] }));
    assert.equal(r.ok, false);
    assert.ok(r.error instanceof HttpsError);
  });

  // Hostile credential strings used as Firestore document ids by the auth
  // helpers (pins/{pin}, users/{ownerUserId}) must not surface as a 500.
  const HOSTILE_CRED_STRINGS = ['12/34', '..', '.', '__x__', 'a'.repeat(2000), 'a\u0000b', '../users/owner1'];
  test('1a: hostile adminPin / ownerUserId strings give HttpsError, never an unhandled Firestore error', { todo: 'MINOR: ids with "/", "..", "__x__" reach doc() in getUserByPin / getActiveOwnerSessionUser -> 500' }, async (t) => {
    await seedWorld();
    const failures = [];
    for (const value of HOSTILE_CRED_STRINGS) {
      for (const field of ['adminPin', 'ownerUserId']) {
        const data = field === 'adminPin' ? { adminPin: value } : { ownerUserId: value, deviceId: 'd', adminPin: '' };
        const r = await S.attempt(() => call('listClasses', data));
        if (r.ok) failures.push(`${field}=${JSON.stringify(value).slice(0, 40)} succeeded`);
        else if (!(r.error instanceof HttpsError)) failures.push(`${field}=${JSON.stringify(value).slice(0, 40)} -> NON-HttpsError (${r.error.message.slice(0, 90)})`);
      }
    }
    if (failures.length) {
      t.diagnostic(`FINDING MINOR: ${failures.length} credential values escape as non-HttpsError (500 internal):\n  ${failures.join('\n  ')}`);
    }
    assert.deepEqual(failures, []);
  });

  // --------------------------------------------------- 1b: hostile input ---
  const hugeString = 'x'.repeat(5000);
  const HOSTILE = [
    'a/b', '..', '.', '__proto__', '__x__', 'constructor', hugeString, '\u0000', 'a\nb', '%2F', '../../users/owner1',
    '<script>alert(1)</script>', '"><img src=x onerror=alert(1)>', "' OR '1'='1", '😀'.repeat(300),
    'İ@x.com', 'a@b.c/../x', ['a', 'b'], [], [['nested']], {}, { $ne: null }, { $gt: '' },
    JSON.parse('{"__proto__":{"polluted":"yes"}}'), JSON.parse('{"constructor":{"prototype":{"polluted":"yes"}}}'),
    // eslint-disable-next-line no-loss-of-precision
    -1, 0, 0.5, 1e309, Number.NaN, 9007199254740993, Number.MAX_VALUE, true, false, null, '', '   '
  ];

  // Walks a payload and yields [path, mutatedCopy] for each leaf/object field.
  const mutations = function* mutations(payload) {
    const paths = [];
    const collect = (obj, prefix) => {
      for (const [key, value] of Object.entries(obj)) {
        paths.push([...prefix, key]);
        if (value && typeof value === 'object' && !Array.isArray(value)) collect(value, [...prefix, key]);
      }
    };
    collect(payload, []);
    for (const path of paths) {
      for (const hostile of HOSTILE) {
        const copy = JSON.parse(JSON.stringify(payload));
        let cursor = copy;
        for (const key of path.slice(0, -1)) cursor = cursor[key];
        cursor[path[path.length - 1]] = hostile;
        yield [`${path.join('.')} = ${JSON.stringify(hostile) === undefined ? String(hostile) : JSON.stringify(hostile).slice(0, 40)}`, copy];
      }
      // field removed entirely
      const removed = JSON.parse(JSON.stringify(payload));
      let cursor = removed;
      for (const key of path.slice(0, -1)) cursor = cursor[key];
      delete cursor[path[path.length - 1]];
      yield [`${path.join('.')} removed`, removed];
    }
  };

  const READ_ONLY = new Set([
    'getClassBillingConfig', 'listClasses', 'previewClassBilling', 'getClassesAttentionCounts',
    'getEnrollmentFamilySuggestions', 'listEnrollments', 'listClassInvoices', 'listClassAuditEvents',
    'listRegistrationRequests'
  ]);

  let fuzzCases = 0;
  for (const name of OWNER_CALLABLES) {
    test(`1b: ${name} survives hostile field values from a real owner`, async (t) => {
      await seedWorld();
      const base = { adminPin: S.OWNER_PIN, ...PAYLOADS()[name] };
      const failures = [];
      for (const [label, payload] of mutations(base)) {
        // Credentials are exercised in 1a; keep the real PIN valid here.
        if (label.startsWith('adminPin')) continue;
        fuzzCases += 1;
        const before = READ_ONLY.has(name) ? null : await S.snapshotDb();
        const r = await S.attempt(() => call(name, payload));
        if (r.ok) {
          // A success is fine for a harmless value; re-seed destructive ones so state stays sane.
          if (!READ_ONLY.has(name) && !['createClass', 'enrollStudent'].includes(name)) await seedWorld();
        } else if (!(r.error instanceof HttpsError)) {
          failures.push(`${label} -> ${r.error && r.error.constructor.name}: ${String(r.error && r.error.message).slice(0, 110)}`);
        } else if (!CLIENT_CODES.has(r.error.code)) {
          failures.push(`${label} -> HttpsError ${r.error.code} (${r.error.message.slice(0, 80)})`);
        } else if (before !== null && (await S.snapshotDb()) !== before) {
          failures.push(`${label} -> REJECTED (${r.error.code}) BUT WROTE DATA`);
          await seedWorld();
        }
        assert.equal(({}).polluted, undefined, 'Object.prototype was polluted');
      }
      t.diagnostic(`${name}: ${failures.length} unexpected result(s)`);
      assert.deepEqual(failures, []);
    });
  }

  // ---- oversized free text that is stored (reason fields) ---------------
  test('1b: reason fields are truncated before storage (activate override / waive fee)', async () => {
    const longest = (value) => {
      if (typeof value === 'string') return value.length;
      if (Array.isArray(value)) return Math.max(0, ...value.map(longest));
      if (value && typeof value === 'object') return Math.max(0, ...Object.values(value).map(longest));
      return 0;
    };
    const problems = [];
    for (const size of [1_500_000, 50_000]) {
      for (const name of ['activateEnrollmentOverride', 'waiveRegistrationFee']) {
        await seedWorld();
        const reason = 'r'.repeat(size);
        const r = await S.attempt(() => call(name, { adminPin: S.OWNER_PIN, enrollmentId: ids.enrollmentId, reason }));
        if (!r.ok && !(r.error instanceof HttpsError)) problems.push(`${name} (${size}): non-HttpsError ${String(r.error.message).slice(0, 80)}`);
        for (const col of ['enrollments', 'registrationFees', 'classAuditEvents', 'invoices']) {
          for (const doc of (await db.collection(col).get()).docs) {
            const n = longest(doc.data());
            if (n > 1000) problems.push(`${name} (${size}): ${col}/${doc.id} holds a ${n}-char string`);
          }
        }
      }
    }
    assert.deepEqual(problems, []);
  });

  test('1b: class text fields are bounded and money/seat numbers are sane integers when stored', async () => {
    await seedWorld();
    const cases = [
      { name: 'n'.repeat(101) }, { description: 'd'.repeat(2001) }, { term: 't'.repeat(61) },
      // eslint-disable-next-line no-loss-of-precision
      { capacity: 501 }, { capacity: -1 }, { capacity: 1.5 }, { capacity: 'NaN' }, { capacity: 1e309 },
      { pricing: { model: 'flat', amount: '1e9' } }, { pricing: { model: 'flat', amount: '99999999999999999999' } },
      { pricing: { model: 'flat', amount: '-0.01' } }, { pricing: { model: 'flat', amount: '0.001' } },
      { pricing: { model: 'flat', amount: 0.1 + 0.2 } }, { pricing: { model: 'flat', amount: Number.NaN } },
      { pricing: { model: '__proto__', amount: '5' } }, { schedule: { weekdays: Array.from({ length: 200000 }, (_, i) => i % 7 + 1), startTime: '15:30', endTime: '16:30' } },
      { schedule: { weekdays: [0, 8, -1, 1.5, 'x'], startTime: '15:30', endTime: '16:30' } },
      { startDate: '2099-02-30' }, { startDate: '0000-00-00' }, { endDate: '9999-12-31' },
      { instructorId: 'i'.repeat(129) },
      { name: 'Valid <b>bold</b> & "quotes"' }
    ];
    const problems = [];
    for (const overrides of cases) {
      const r = await S.attempt(() => call('createClass', { adminPin: S.OWNER_PIN, class: classInput(overrides) }));
      if (!r.ok) {
        if (!(r.error instanceof HttpsError)) problems.push(`createClass ${JSON.stringify(overrides).slice(0, 60)} -> NON-HttpsError ${String(r.error.message).slice(0, 90)}`);
        continue;
      }
      const stored = (await db.collection('classes').doc(r.result.class.id).get()).data();
      const amt = stored.pricing.amountCents;
      if (!Number.isSafeInteger(amt) || amt < 0 || amt > 1_000_000) problems.push(`stored amountCents ${amt}`);
      if (stored.capacity !== null && !(Number.isInteger(stored.capacity) && stored.capacity >= 1 && stored.capacity <= 500)) problems.push(`stored capacity ${stored.capacity}`);
      if (stored.name.length > 100) problems.push('stored name > 100');
    }
    assert.deepEqual(problems, []);
  });

  test('1b: HTML in class/student/family names is stored inert and only ever returned as data (no server-side HTML build for owners)', async () => {
    await seedWorld();
    const r = await call('createClass', { adminPin: S.OWNER_PIN, class: classInput({ name: '<img src=x onerror=alert(1)>', description: '<script>1</script>' }) });
    assert.equal(r.class.name, '<img src=x onerror=alert(1)>');
    const list = await call('listClasses', { adminPin: S.OWNER_PIN });
    assert.ok(list.classes.some((c) => c.name.includes('<img')));
  });

  test('1b: the whole fuzz run never wrote outside the emulator network boundary', () => {
    assert.deepEqual(S.outbound, [], `outbound calls: ${JSON.stringify(S.outbound.map((o) => o.url))}`);
    console.log(`# 1b fuzz mutations executed: ${fuzzCases}; auth cases: ${authCases}`);
  });

  test('1b: class.instructorId containing "/", ".." or "__x__" must be a validation error, not an unhandled Firestore error', async () => {
    await seedWorld();
    const bad = [];
    for (const instructorId of ['a/b', '..', '.', '__x__', '../../users/owner1']) {
      for (const name of ['createClass', 'previewClassBilling']) {
        const r = await S.attempt(() => call(name, { adminPin: S.OWNER_PIN, class: classInput({ instructorId }) }));
        if (!r.ok && !(r.error instanceof HttpsError)) bad.push(`${name} instructorId=${instructorId}: ${r.error.message.slice(0, 70)}`);
      }
      const r = await S.attempt(() => call('updateClass', { adminPin: S.OWNER_PIN, classId: ids.classId, class: classInput({ instructorId }) }));
      if (!r.ok && !(r.error instanceof HttpsError)) bad.push(`updateClass instructorId=${instructorId}`);
    }
    assert.deepEqual(bad, []);
  });

  test('1b: listClassAuditEvents with a very long id must be a validation error', async () => {
    await seedWorld();
    for (const field of ['classId', 'enrollmentId', 'invoiceId']) {
      const r = await S.attempt(() => call('listClassAuditEvents', { adminPin: S.OWNER_PIN, [field]: 'x'.repeat(5000) }));
      assert.ok(r.ok || r.error instanceof HttpsError, `${field}: ${r.error && r.error.message.slice(0, 80)}`);
    }
  });
}
