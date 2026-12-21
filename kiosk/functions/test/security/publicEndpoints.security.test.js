'use strict';

// (3) Public, tokenless endpoints: listOpenClasses and submitRegistration.
// Rate limiting (per IP, per email), honeypot, uniform responses, PII in
// responses, injection into staged data and the staff notification email,
// inbox flooding and crafted class id lists. Public submissions never enrol,
// invoice or email anyone: every one is staged for an owner to approve.

const test = require('node:test');
const assert = require('node:assert/strict');
const S = require('./support');

if (!S.EMULATOR) {
  test('public endpoint security tests (skipped: Firestore emulator not running)', { skip: 'run via the security emulator config' }, () => {});
} else {
  const fns = S.loadFunctions();
  const { HttpsError } = require('firebase-functions/v2/https');
  const { createClassStore } = require('../../classStore');
  const { makeClassValue } = require('../integration/helpers');
  const { db } = S;
  const call = S.makeCaller(fns);
  const store = createClassStore({ db });
  const ids = {};

  const seed = async (opts = {}) => {
    await S.seedBase({ classBillingEnabled: false, quickbooksConnected: false, ...opts });
    const mk = (overrides) => store.createClass({
      value: makeClassValue({ startDate: '2099-10-13', endDate: '2099-11-12', instructorId: 'tutor1', instructorName: 'Ms. Rivera', roomId: 'room1', ...overrides }),
      actor: 'owner:secret-owner-id'
    });
    ids.open = (await mk({ name: 'Open Class', status: 'open', capacity: 20 })).id;
    ids.draft = (await mk({ name: 'Draft Class', status: 'draft' })).id;
    ids.closed = (await mk({ name: 'Closed Class', status: 'closed' })).id;
    ids.archived = (await mk({ name: 'Archived Class', status: 'archived' })).id;
    ids.ended = (await mk({ name: 'Ended Class', status: 'open', startDate: '2020-01-06', endDate: '2020-01-31' })).id;
    ids.lastSeat = (await mk({ name: 'One Seat', status: 'open', capacity: 1 })).id;
    ids.open2 = (await mk({ name: 'Open Two', status: 'open', capacity: 20 })).id;
    // A known family: knows Ava Lee (staff-enrolled earlier).
    await db.collection('families').doc('fam@example.com').set({
      contactName: 'Fam Parent', contactPhone: '555-0100', quickbooksCustomerId: 'QB-CUST-77', knownStudentIds: ['ava-lee']
    });
  };

  const submit = (data, opts) => call('submitRegistration', data, opts);
  // Clears only the rate-limiter rows so one test can submit many times for the same known family.
  const resetLimits = async () => {
    const snap = await db.collection('pinAttempts').get();
    await Promise.all(snap.docs.map((d) => d.ref.delete()));
  };
  const good = (overrides = {}) => ({
    email: 'new-person@example.com', contactName: 'New Person', contactPhone: '555-1234',
    studentName: 'Cy Doe', classIds: [ids.open], ...overrides
  });
  const enrollmentCount = async () => S.count('enrollments');
  const requestDocs = async () => (await db.collection('registrationRequests').get()).docs.map((d) => ({ id: d.id, ...d.data() }));

  // ------------------------------------------------------ listOpenClasses ---
  test('3: listOpenClasses shows only open, not-ended classes and no staff/internal data', async () => {
    await seed();
    const result = await call('listOpenClasses', {});
    const names = result.classes.map((c) => c.name).sort();
    assert.deepEqual(names, ['One Seat', 'Open Class', 'Open Two']);
    const allowed = new Set(['id', 'name', 'description', 'subject', 'grades', 'schedule', 'dates', 'price', 'billing', 'registrationFee', 'isFull']);
    for (const cls of result.classes) {
      for (const key of Object.keys(cls)) assert.ok(allowed.has(key), `unexpected public field ${key}`);
    }
    const text = JSON.stringify(result);
    for (const secret of ['Ms. Rivera', 'tutor1', 'room1', 'owner@example.com', 'secret-owner-id', 'seatsTaken', 'waitlistCount',
      'createdBy', 'QB-', 'quickbooks', 'fam@example.com', 'Ava', 'enrollment']) {
      assert.ok(!text.includes(secret), `public class list leaks "${secret}"`);
    }
    assert.equal(typeof result.invoicing, 'boolean');
    assert.deepEqual(Object.keys(result).sort(), ['classes', 'invoicing']);
  });

  test('3: listOpenClasses is rate limited per IP (60 / 10 min) and other IPs are unaffected', async () => {
    await seed();
    const ip = '203.0.113.9';
    let ok = 0;
    for (let i = 0; i < 60; i += 1) { await call('listOpenClasses', {}, { ip }); ok += 1; }
    const blocked = await S.attempt(() => call('listOpenClasses', {}, { ip }));
    assert.equal(ok, 60);
    assert.ok(blocked.error instanceof HttpsError);
    assert.equal(blocked.error.code, 'resource-exhausted');
    await call('listOpenClasses', {}, { ip: '203.0.113.10' });
  });

  test('3: listOpenClasses writes nothing but its limiter row, whatever the payload', async () => {
    await seed();
    const before = await S.snapshotDb();
    for (const data of [undefined, null, 'x', { classes: '../x' }, { __proto__: { a: 1 } }]) await call('listOpenClasses', data);
    assert.equal(await S.snapshotDb(), before);
  });

  // ----------------------------------------------------- uniform response ---
  test('3: submitRegistration answers every well-formed submission identically (no customer enumeration by body/shape/code)', async () => {
    await seed();
    const variants = {
      'unknown email': good(),
      'known email, unknown student': good({ email: 'fam@example.com', studentName: 'Nobody Here' }),
      'known email, known student, open class': good({ email: 'fam@example.com', studentName: 'Ava Lee' }),
      'known email (case/space variant), known student': good({ email: '  FAM@Example.COM ', studentName: 'ava  lee' }),
      'known email, known student, closed class': good({ email: 'fam@example.com', studentName: 'Ava Lee', classIds: [ids.closed] }),
      'known email, known student, unknown class id': good({ email: 'fam@example.com', studentName: 'Ava Lee', classIds: ['zzzzzzzzzzzzzzzzzzzz'] }),
      'known email, known student, full class (waitlist)': good({ email: 'fam@example.com', studentName: 'Ava Lee', classIds: [ids.open2, ids.open] }),
      'honeypot filled': good({ website: 'http://spam.example' })
    };
    const bodies = {};
    for (const [label, data] of Object.entries(variants)) {
      const r = await S.attempt(() => submit(data));
      assert.equal(r.ok, true, `${label} should succeed, got ${r.error && r.error.message}`);
      bodies[label] = JSON.stringify(r.result);
    }
    const distinct = new Set(Object.values(bodies));
    assert.equal(distinct.size, 1, `responses differ: ${JSON.stringify(bodies)}`);
    assert.equal([...distinct][0], '{"ok":true}');
  });

  test('3: a public submission cannot be observed through the public isFull flag (submitting takes no seat)', async () => {
    await seed();
    const before = await call('listOpenClasses', {});
    assert.equal(before.classes.find((c) => c.id === ids.lastSeat).isFull, false);
    // Probe with a real family + child: it is staged only, so the seat stays free.
    await submit(good({ email: 'fam@example.com', studentName: 'Ava Lee', classIds: [ids.lastSeat] }));
    const after = await call('listOpenClasses', {});
    assert.equal(after.classes.find((c) => c.id === ids.lastSeat).isFull, false, 'isFull flipped: customer enumeration oracle');
    assert.equal((await db.collection('classes').doc(ids.lastSeat).get()).data().seatsTaken, 0);
  });

  // ------------------------------------------------------- rate limiting ---
  test('3: per-IP limit — 5 submissions per 10 minutes, invalid and honeypot calls count, 6th is refused', async () => {
    await seed();
    const ip = '198.51.100.7';
    const results = [];
    const inputs = [good(), good({ email: 'bad' }), good({ website: 'x' }), good({ email: 'b@example.com' }), good({ email: 'c@example.com' })];
    for (const data of inputs) results.push((await S.attempt(() => submit(data, { ip }))).ok);
    assert.deepEqual(results, [true, false, true, true, true]); // 'bad' email -> invalid-argument, still counted
    const sixth = await S.attempt(() => submit(good({ email: 'd@example.com' }), { ip }));
    assert.equal(sixth.ok, false);
    assert.equal(sixth.error.code, 'resource-exhausted');
    // A different IP is unaffected.
    assert.equal((await S.attempt(() => submit(good({ email: 'd@example.com' }), { ip: '198.51.100.8' }))).ok, true);
  });

  test('3: per-email limit — 6 per hour across any number of IPs; case/space variants share the bucket', async () => {
    await seed();
    const variants = ['t@example.com', 'T@EXAMPLE.COM', ' t@example.com', 't@Example.com', 'T@example.com ', 't@example.COM'];
    for (const email of variants) {
      const r = await S.attempt(() => submit(good({ email }))); // fresh IP each time
      assert.equal(r.ok, true, `${email}: ${r.error && r.error.message}`);
    }
    const seventh = await S.attempt(() => submit(good({ email: 't@example.com' })));
    assert.equal(seventh.ok, false);
    assert.equal(seventh.error.code, 'resource-exhausted');
    // The limiter did not reveal anything about the email being a customer: same message either way.
    const knownLocked = [];
    for (let i = 0; i < 7; i += 1) knownLocked.push(await S.attempt(() => submit(good({ email: 'fam@example.com', studentName: 'Ava Lee' }))));
    const unknownMessage = seventh.error.message.replace(/\d+\s*(minutes?|hours?|seconds?)/g, 'N');
    assert.equal(knownLocked[6].error.message.replace(/\d+\s*(minutes?|hours?|seconds?)/g, 'N'), unknownMessage);
  });

  test('3: FINDING (minor) — a third party can lock a family out of registering for an hour with 6 requests', { todo: 'MINOR: targeted lockout of a victim email' }, async () => {
    await seed();
    for (let i = 0; i < 6; i += 1) await submit(good({ email: 'victim@example.com' }));
    const legit = await S.attempt(() => submit(good({ email: 'victim@example.com', contactName: 'Real Victim' })));
    assert.equal(legit.ok, true, 'real parent is locked out by someone else’s submissions');
  });

  test('3: per-email limit can be sidestepped with plus-addressing, bounded only by the per-IP limit (informational)', async (t) => {
    await seed();
    const ip = '198.51.100.20';
    let accepted = 0;
    for (let i = 0; i < 8; i += 1) {
      const r = await S.attempt(() => submit(good({ email: `v+${i}@example.com` }), { ip }));
      if (r.ok) accepted += 1;
    }
    t.diagnostic(`plus-address variants accepted from one IP: ${accepted} (IP cap applies)`);
    assert.equal(accepted, 5);
  });

  test('3: the IP bucket cannot be changed by a client header when the platform supplies the IP', async () => {
    await seed();
    const ip = '198.51.100.30';
    let ok = 0;
    for (let i = 0; i < 7; i += 1) {
      const r = await S.attempt(() => submit(good({ email: `h${i}@example.com` }), { ip, headers: { 'x-forwarded-for': `1.2.3.${i}` } }));
      if (r.ok) ok += 1;
    }
    assert.equal(ok, 5);
  });

  test('3: FINDING (info) — if the platform ever omits request.ip, the raw x-forwarded-for header becomes the (spoofable) limiter key', { todo: 'MINOR/INFO: depends on Cloud Run setting rawRequest.ip' }, async () => {
    await seed();
    let ok = 0;
    for (let i = 0; i < 8; i += 1) {
      const r = await S.attempt(() => submit(good({ email: `x${i}@example.com` }), { noIp: true, headers: { 'x-forwarded-for': `9.9.9.${i}` } }));
      if (r.ok) ok += 1;
    }
    assert.ok(ok <= 5, `${ok} of 8 accepted: header spoof defeats the per-IP limit`);
  });

  // ------------------------------------------------------------ honeypot ---
  test('3: honeypot — success-shaped response, no registration staged, only a hashed abuse row, still IP-limited', async () => {
    await seed();
    const ip = '198.51.100.40';
    const before = await requestDocs();
    const r = await submit(good({ email: 'fam@example.com', studentName: 'Ava Lee', website: 'http://x' }), { ip });
    assert.deepEqual(r, { ok: true });
    assert.equal((await requestDocs()).length, before.length);
    assert.equal(await enrollmentCount(), 0);
    const audit = (await db.collection('classAuditEvents').where('type', '==', 'registration_honeypot').get()).docs.map((d) => d.data());
    assert.equal(audit.length, 1);
    assert.ok(!JSON.stringify(audit[0]).includes(ip), 'raw IP stored in abuse log');
    assert.match(audit[0].detail.ipHash, /^[0-9a-f]{24}$/);
    for (let i = 0; i < 4; i += 1) await submit(good({ website: 'y' }), { ip });
    const sixth = await S.attempt(() => submit(good({ website: 'y' }), { ip }));
    assert.equal(sixth.error.code, 'resource-exhausted');
    // Whitespace-only honeypot value is not treated as a bot.
    const r2 = await submit(good({ email: 'ws@example.com', website: '   ' }));
    assert.deepEqual(r2, { ok: true });
    assert.equal((await requestDocs()).length, 1);
  });

  // ---------------------------------------------------- crafted class ids ---
  test('3: crafted classIds — unknown/draft/closed/archived/ended ids are staged as class_unavailable; nothing is ever enrolled', async () => {
    await seed();
    const known = { email: 'fam@example.com', studentName: 'Ava Lee' };
    const cases = {
      unknown: [ids.open, 'zzzzzzzzzzzzzzzzzzzz'],
      draft: [ids.open, ids.draft],
      closed: [ids.closed],
      archived: [ids.archived],
      ended: [ids.ended],
      'several bad': [ids.draft, ids.closed, ids.archived]
    };
    for (const [label, classIds] of Object.entries(cases)) {
      await resetLimits();
      const r = await submit(good({ ...known, classIds }));
      assert.deepEqual(r, { ok: true }, label);
      assert.equal(await enrollmentCount(), 0, `${label}: an enrollment was created`);
    }
    const reqs = await requestDocs();
    assert.equal(reqs.length, 1, 'same family + child merges into one request');
    assert.equal(reqs[0].reason, 'class_unavailable');
    // Even an ordinary open class is only staged, awaiting approval.
    await db.collection('registrationRequests').doc(reqs[0].id).delete();
    await resetLimits();
    await submit(good({ ...known, classIds: [ids.open] }));
    assert.equal(await enrollmentCount(), 0);
    const [staged] = await requestDocs();
    assert.equal(staged.reason, 'awaiting_approval');
    assert.deepEqual(staged.classIds, [ids.open]);
    assert.equal((await db.collection('classes').doc(ids.open).get()).data().seatsTaken, 0);
  });

  test('3: crafted classIds — shape is enforced before any lookup', async () => {
    await seed();
    const bad = [
      [], ['a/b'], ['..'], ['__proto__'], ['a'.repeat(41)], [ids.open, ids.open2, ids.draft, ids.closed, ids.archived, ids.ended],
      ['<script>'], [{ $ne: null }], [''], 'not-an-array', null, { 0: 'a' }, [ids.open, 'x y'], ['a\u0000b']
    ];
    const before = await S.snapshotDb();
    for (const classIds of bad) {
      const r = await S.attempt(() => submit(good({ classIds })));
      assert.equal(r.ok, false, JSON.stringify(classIds));
      assert.ok(r.error instanceof HttpsError, `${JSON.stringify(classIds)} -> ${r.error && r.error.message}`);
      assert.equal(r.error.code, 'invalid-argument');
    }
    assert.equal(await S.snapshotDb(), before);
  });

  test('3: duplicate and repeated submissions dedupe into one staged request and never enroll or take a seat', async () => {
    await seed();
    const data = good({ email: 'fam@example.com', studentName: 'Ava Lee', classIds: [ids.open, ids.open, ids.open2] });
    await submit(data);
    await submit(data);
    assert.equal(await enrollmentCount(), 0);
    const famReqs = (await requestDocs()).filter((r) => r.normalizedEmail === 'fam@example.com');
    assert.equal(famReqs.length, 1);
    assert.equal(famReqs[0].reason, 'awaiting_approval');
    assert.deepEqual([...famReqs[0].classIds].sort(), [ids.open, ids.open2].sort());
    for (const id of [ids.open, ids.open2]) {
      assert.equal((await db.collection('classes').doc(id).get()).data().seatsTaken, 0);
    }
    // Same unknown person many times -> one merged request, class list capped at 5.
    for (let i = 0; i < 4; i += 1) await submit(good({ email: 'u@example.com', classIds: [i % 2 ? ids.open : ids.open2, ids.lastSeat] }));
    const reqs = (await requestDocs()).filter((r) => r.normalizedEmail === 'u@example.com');
    assert.equal(reqs.length, 1);
    assert.ok(reqs[0].classIds.length <= 5);
    assert.equal(await enrollmentCount(), 0);
  });

  // ----------------------------------------------- malformed field values ---
  test('3: malformed public fields give invalid-argument (never a 500, never a write) except the finding below', async () => {
    await seed();
    const before = await S.snapshotDb();
    const long = 'x'.repeat(5000);
    const cases = [
      { email: 'a/b@c.co' }, { email: 'a@b' }, { email: 'a b@c.co' }, { email: long + '@x.co' }, { email: 'x'.repeat(201) },
      { email: '' }, { email: null }, { email: {} }, { email: 5 }, { email: ['a@b.co', 'c@d.co'] },
      { contactName: '' }, { contactName: 'n'.repeat(101) }, { contactName: null },
      { contactPhone: 'p'.repeat(41) },
      { studentName: '' }, { studentName: 'a/b' }, { studentName: '....' }, { studentName: '😀😀' }, { studentName: 's'.repeat(101) },
      { studentName: null }
    ];
    for (const overrides of cases) {
      const r = await S.attempt(() => submit(good(overrides)));
      // Arrays/objects stringify; those must still fail validation (not crash).
      assert.equal(r.ok, false, JSON.stringify(overrides).slice(0, 80));
      assert.ok(r.error instanceof HttpsError, `${JSON.stringify(overrides).slice(0, 60)} -> ${r.error.message}`);
      assert.equal(r.error.code, 'invalid-argument');
    }
    assert.equal(await S.snapshotDb(), before);
    for (const data of [undefined, null, 'x', 5, [], true, { __proto__: null }]) {
      const r = await S.attempt(() => submit(data));
      assert.ok(r.error instanceof HttpsError);
    }
    assert.equal(({}).polluted, undefined);
  });

  test('3: FINDING (info) — non-string JSON values are String()-coerced, so objects/arrays become staged junk like "[object Object]"', { todo: 'MINOR: type confusion on contactName/studentName stages junk requests' }, async () => {
    await seed();
    for (const overrides of [{ studentName: {} }, { contactName: {} }, { studentName: ['a', 'b'] }]) {
      await resetLimits();
      const r = await S.attempt(() => submit(good({ email: `t${Math.random()}@example.com`.replace('0.', ''), ...overrides })));
      assert.equal(r.ok, false, `accepted ${JSON.stringify(overrides)}`);
    }
  });

  test('3: an email whose local part is shaped like a reserved id (__a__@b.co) is refused with invalid-argument', async () => {
    await seed();
    for (const email of ['__a__@b.co', '__ab__@b.co']) {
      const r = await S.attempt(() => submit(good({ email })));
      assert.equal(r.ok, false, email);
      assert.ok(r.error instanceof HttpsError, `${email} -> ${r.error.constructor.name}: ${r.error.message}`);
      assert.equal(r.error.code, 'invalid-argument');
    }
    assert.equal(await enrollmentCount(), 0);
  });

  test('3: FINDING — an email that as a whole starts and ends with "__" (e.g. __a@b.co__) passes the validator and crashes submitRegistration with a non-HttpsError', { todo: 'MINOR: isValidEmailFormat only rejects /^__.*__@/; the whole address is the families doc id, so "__a@b.co__" is a reserved id -> Firestore INVALID_ARGUMENT (HTTP 500)' }, async () => {
    await seed();
    for (const email of ['__a@b.co__', '__@b.co__']) {
      const r = await S.attempt(() => submit(good({ email })));
      if (!r.ok) assert.ok(r.error instanceof HttpsError, `email ${email} -> ${r.error.constructor.name}: ${r.error.message}`);
    }
    assert.equal(await enrollmentCount(), 0);
  });

  // --------------------------------------- injection + notification email ---
  test('3: HTML/script/format injection is stored inertly and escaped in the staff notification email; no PII beyond need, no header injection', async () => {
    await seed({ extraSettings: { leadNotifyEmail: 'staff@example.com' } });
    await db.collection('secureSettings').doc('appSettings').set({ resendApiKey: 're_test_key' });
    S.stubResend(true);
    try {
      const evil = '<img src=x onerror=PWN1>';
      const payloads = [
        good({ email: 'x"onmouseover="PWN2"<b>@evil.co', contactName: evil, studentName: '"><svg onload=PWN3>', contactPhone: '<b>PWN4</b>' }),
        good({ email: 'second@example.com', contactName: "Robert'); DROP TABLE students;--", studentName: 'Zoe\r\nBcc: attacker@evil.co', contactPhone: '{{7*7}}' }),
        // Known family, known student (via a student doc whose name an attacker renamed — see rules test).
        good({ email: 'fam@example.com', studentName: 'Ava Lee', classIds: [ids.open] })
      ];
      for (const p of payloads) await submit(p);
      // A staff-enrolled-by-public enrollment with an HTML class name is owner-authored; exercise class name too.
      await db.collection('classes').doc(ids.open).update({ name: '<u>PWN5</u> Class' });
      const before = S.outbound.length;
      await fns.processClassBillingQueue.run();
      const sent = S.outbound.slice(before).filter((o) => o.url.startsWith('https://api.resend.com/emails'));
      if (sent.length === 0) {
        // Resend key location unknown to the fixture: report rather than silently pass.
        assert.fail('no email was attempted');
      }
      const mail = JSON.parse(sent[0].body);
      assert.deepEqual(mail.to, ['staff@example.com'], 'notification must go only to the configured staff address');
      assert.match(mail.subject, /^New class registrations \(\d+\)$/);
      for (const raw of ['<img src=x onerror=PWN1', 'onmouseover="PWN2"', '<svg onload=PWN3', '<b>PWN4', '<u>PWN5']) {
        assert.ok(!mail.html.includes(raw), `unescaped ${raw} in notification HTML`);
      }
      for (const escaped of ['&lt;img src=x onerror=PWN1', '&lt;svg onload=PWN3']) {
        assert.ok(mail.html.includes(escaped), `expected escaped ${escaped}`);
      }
      assert.ok(!mail.html.includes('555-1234'), 'phone numbers are not needed in the notification');
      assert.ok(!/^bcc:/im.test(mail.subject));
    } finally {
      S.stubResend(false);
    }
  });

  // ---------------------------------------------------- inbox flooding ---
  test('3: flooding — staged requests are bounded per IP/email; email digest and inbox views are capped (no global ceiling: informational)', async (t) => {
    await seed({ extraSettings: { leadNotifyEmail: 'staff@example.com' } });
    const N = 130;
    for (let i = 0; i < N; i += 1) await submit(good({ email: `flood${i}@example.com`, studentName: `Kid ${i}` }));
    const staged = await requestDocs();
    assert.equal(staged.length, N);
    // The owner inbox query is capped and the notification job takes at most 100 per pass.
    const owner = await call('listRegistrationRequests', { adminPin: S.OWNER_PIN });
    assert.ok(owner.requests.length <= 500);
    const unnotified = await db.collection('registrationRequests').where('staffNotifiedAt', '==', null).get();
    assert.equal(unnotified.size, N);
    t.diagnostic(`${N} staged from ${N} distinct IPs/emails with no global ceiling; one IP alone is capped at 5 per 10 min`);
  });

  // ---------------------------------------------------- what is staged ---
  test('3: staged request holds the family-typed values, a hashed IP and nothing identifying the studio side', async () => {
    await seed();
    const ip = '192.0.2.55';
    await submit(good({ email: 'Stage@Example.com', contactName: 'Stage Parent', contactPhone: '555', studentName: 'Stage Kid' }), { ip });
    const [req] = await requestDocs();
    assert.equal(req.reason, 'unknown_email');
    assert.equal(req.status, 'new');
    assert.equal(req.normalizedEmail, 'stage@example.com');
    assert.ok(!JSON.stringify(req).includes(ip), 'raw IP persisted');
    assert.match(req.ipHash, /^[0-9a-f]{24}$/);
    // Nothing public wrote a student, lead, family, QuickBooks or fee record.
    for (const name of ['leads', 'invoices', 'registrationFees']) assert.equal(await S.count(name), 0, name);
    assert.equal((await db.collection('families').get()).size, 1, 'a public submission created a family doc');
    assert.equal((await db.collection('students').get()).size, 1, 'a public submission created a student doc');
    assert.deepEqual(S.outbound.filter((o) => /quickbooks|intuit|mailchimp/i.test(o.url)), []);
  });

  // ---------------------------------------- owner-side handling of staged data ---
  test('3: FINDING — a staged student name shaped like a reserved id (__a__) must not make the owner convert/approve crash with a non-HttpsError', { todo: 'MINOR: slug of the staged name reaches students.doc() unguarded (convert -> createLeadRecord -> findOrCreateStudentForLead)' }, async () => {
    await seed();
    await submit(good({ email: 'slug@example.com', studentName: '__a__' }));
    const requestId = (await requestDocs())[0].id;
    for (const action of ['convert', 'approve']) {
      const r = await S.attempt(() => call('resolveRegistrationRequest', { adminPin: S.OWNER_PIN, requestId, action, createNew: true }));
      if (!r.ok) assert.ok(r.error instanceof HttpsError, `${action}: ${r.error.constructor.name} ${r.error.message}`);
    }
  });

  test('3: converting an unverified request to a lead cannot by itself make the attacker’s email a recognised family', async () => {
    await seed();
    const attacker = 'attacker@evil.example';
    await submit(good({ email: attacker, studentName: 'Ava Lee', contactName: 'Mallory' }));
    const requestId = (await requestDocs())[0].id;
    const converted = await call('resolveRegistrationRequest', { adminPin: S.OWNER_PIN, requestId, action: 'convert' });
    assert.equal(converted.status, 'converted');
    // The lead merged into the existing student record by name (accepted limitation); the email is now linked to that child.
    const lead = (await db.collection('leads').doc(converted.leadId).get()).data();
    assert.equal(lead.contactEmail, attacker);
    assert.equal(lead.mailingListStatus, 'not_synced');
    // A second public submission must still go to staff, not enroll the real child under the attacker's address.
    await submit(good({ email: attacker, studentName: 'Ava Lee', contactName: 'Mallory' }));
    assert.equal(await enrollmentCount(), 0);
    const second = (await requestDocs()).find((r) => r.status === 'new');
    assert.ok(second, 'the second submission is staged for staff');
    assert.equal(second.reason, 'unknown_email');
    assert.deepEqual(S.outbound.filter((o) => /mailchimp/i.test(o.url)), []);
  });
}
