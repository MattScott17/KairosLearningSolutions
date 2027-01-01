'use strict';

// Families sign up, staff approve, enroll, drop, waive and bill, several at
// once, while QuickBooks is slow, fails, or saves something and never answers.
// Everything goes through the same functions the screens call. Afterwards the
// seats, fees and invoices must add up, no family may be billed twice, and
// what a family sees must be what QuickBooks asks them to pay.
//
// A failure prints its seed. Run one again with SIM_SEED=<seed>.

const test = require('node:test');
const assert = require('node:assert/strict');
const { DateTime } = require('luxon');
const { EMULATOR, db, clearDatabase } = require('../integration/helpers');
const { makeRng } = require('./prng');

if (!EMULATOR) {
  test('class simulation (skipped: Firestore emulator not running)', { skip: 'run via npm run test:property' }, () => {});
} else {
  process.env.GCLOUD_PROJECT = 'demo-kairos';
  process.env.QUICKBOOKS_TOKEN_ENCRYPTION_KEY = 'test-secret-key';
  const fns = require('../../index.js');
  const { loadWorld, checkSeats, checkBilling, checkConverged } = require('../stress/invariants');

  const ZONE = 'America/Los_Angeles';
  const ROUNDS = Number(process.env.SIM_ROUNDS || 8);
  const STEPS = 25;
  const FIRST_SEED = Number(process.env.SIM_SEED || 20270201);
  const OWNERS = ['4321', '8765'];

  let ipCounter = 0;
  const call = (name, data) => {
    ipCounter += 1;
    if (data === null) return fns[name].run({});
    return fns[name].run({ data, rawRequest: { ip: `10.91.${Math.floor(ipCounter / 250) % 250}.${ipCounter % 250}`, headers: {} } });
  };
  const all = async (name) => (await db.collection(name).get()).docs.map((doc) => ({ id: doc.id, ...doc.data() }));
  const day = (n) => DateTime.now().setZone(ZONE).plus({ days: n }).toISODate();

  // --- a stand-in QuickBooks, at the web address the app really calls --------
  let qb;
  const freshQuickbooks = (rng) => ({ rng, trouble: 0, next: 1, customers: [], invoices: new Map(), items: [], replies: new Map(), resends: [], refuses: false });
  const quickbooks = async (href, options) => {
    const url = new URL(href);
    const path = url.pathname.split('/').slice(4);
    const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
    const fault = (code, Message, status = 400) => json({ Fault: { Error: [{ code, Message }] } }, status);
    await new Promise((resolve) => setTimeout(resolve, qb.rng.int(0, 15)));
    const roll = qb.rng.next();
    if (roll < qb.trouble / 2) return json({}, 503);
    // Saved, but the answer never arrives.
    const answer = (reply) => { if (roll < qb.trouble) throw new Error('connection lost'); return reply; };
    const body = typeof options.body === 'string' ? JSON.parse(options.body) : null;

    if (path[0] === 'query') {
      const q = url.searchParams.get('query');
      const named = q.match(/Name = '((?:[^'\\]|\\.)*)'/)?.[1].replace(/\\(.)/g, '$1');
      if (/from Account/.test(q)) return json({ QueryResponse: { Account: [{ Id: '1', Name: 'Services' }] } });
      if (/from Item/.test(q)) return json({ QueryResponse: { Item: qb.items.filter((item) => item.Name === named) } });
      if (/from Customer/.test(q)) return json({ QueryResponse: { Customer: qb.customers.filter((c) => c.DisplayName === named) } });
      const ids = q.match(/Id in \(([^)]*)\)/)?.[1].match(/\d+/g);
      const list = [...qb.invoices.values()].filter((invoice) => !ids || ids.includes(invoice.Id));
      return json({ QueryResponse: { Invoice: list } });
    }
    if (path[0] === 'customer') {
      if (qb.customers.some((c) => c.DisplayName === body.DisplayName)) return fault('6240', 'Duplicate Name Exists Error');
      const customer = { Id: String(qb.next++), ...body };
      qb.customers.push(customer);
      return answer(json({ Customer: customer }));
    }
    if (path[0] === 'item') {
      if (qb.items.some((item) => item.Name === body.Name)) return fault('6240', 'Duplicate Name Exists Error');
      const item = { Id: String(qb.next++), Active: true, ...body };
      qb.items.push(item);
      return answer(json({ Item: item }));
    }
    if (path[0] === 'invoice' && options.method === 'POST' && !path[1]) {
      if (qb.refuses) return fault('2010', 'Request has invalid or unsupported property');
      const requestId = url.searchParams.get('requestid');
      if (!qb.replies.has(requestId)) {
        const total = body.Line.reduce((sum, line) => sum + Math.round(line.Amount * 100), 0) / 100;
        const Id = String(qb.next++);
        qb.invoices.set(Id, { Id, DocNumber: Id, TotalAmt: total, Balance: total, sends: [], ...body });
        qb.replies.set(requestId, Id);
      }
      return answer(json({ Invoice: qb.invoices.get(qb.replies.get(requestId)) }));
    }
    const invoice = qb.invoices.get(path[1]);
    if (!invoice) return fault('610', 'Object Not Found');
    if (path[2] === 'send') {
      invoice.sends.push(url.searchParams.get('sendTo'));
      invoice.EmailStatus = 'EmailSent';
    }
    return answer(json({ Invoice: { ...invoice, InvoiceLink: `https://pay.example/${invoice.Id}` } }));
  };

  const realFetch = globalThis.fetch;
  test.before(() => {
    globalThis.fetch = async (url, options = {}) => {
      const href = String(url?.url || url);
      if (href.includes(process.env.FIRESTORE_EMULATOR_HOST)) return realFetch(url, options);
      if (href.includes('oauth2/v1/tokens')) {
        return new Response(JSON.stringify({ access_token: 'a', refresh_token: 'r', expires_in: 3600 }), { status: 200, headers: { 'content-type': 'application/json' } });
      }
      if (href.includes('/v3/company/')) return quickbooks(href, options);
      return new Response(JSON.stringify({ id: 'e1', last_event: 'delivered' }), { status: 200, headers: { 'content-type': 'application/json' } });
    };
  });
  test.after(() => { globalThis.fetch = realFetch; });

  // Mom and Dad share one family. The Roe family is new to Kairos.
  const EMAILS = ['mom@example.com', 'dad@example.com', 'kim@example.com', 'roe@example.com'];

  const seed = async () => {
    await clearDatabase();
    for (const [index, pin] of OWNERS.entries()) {
      await db.doc(`pins/${pin}`).set({ userId: `owner${index}` });
      await db.doc(`users/owner${index}`).set({ isActive: true, role: 'owner', name: `Owner ${index}` });
    }
    await db.doc('settings/appSettings').set({ timezone: ZONE });
    await db.doc('secureSettings/appSettings').set({ resendApiKey: 're_test' });
    const owner = { adminPin: OWNERS[0] };
    await call('updateQuickbooksCredentials', { ...owner, clientId: 'id', clientSecret: 'secret' });
    const { url } = await call('getQuickbooksAuthUrl', owner);
    await new Promise((resolve, reject) => {
      const res = { redirect: resolve, on: () => res, setHeader: () => res, getHeader: () => undefined };
      Promise.resolve(fns.quickbooksOAuthCallback({ query: { code: 'c', realmId: '99', state: new URL(url).searchParams.get('state') }, method: 'GET', headers: {} }, res)).catch(reject);
    });
    await call('updateSettings', { ...owner, settings: { registrationFeeTiers: [{ id: 'std', label: 'Standard', amount: '75' }], defaultRegistrationFeeTier: 'std' } });
    await call('updateSettings', { ...owner, settings: { classBillingEnabled: true } });
    await db.doc('students/ava').set({ name: 'Ava Lee', isActive: true });
    await db.doc('students/kai').set({ name: 'Kai Kim', isActive: true });
    await db.doc('families/mom@example.com').set({ contactName: 'Lee', knownStudentIds: ['ava'], extraParentEmails: ['dad@example.com'] });
    await db.doc('parentLogins/dad@example.com').set({ familyEmail: 'mom@example.com' });
    await db.doc('families/kim@example.com').set({ contactName: 'Kim', knownStudentIds: ['kai'] });
    const cls = (extra) => call('createClass', { ...owner, class: {
      name: 'Art', subject: 'Math', status: 'open', gradeMin: 'K', gradeMax: '12th', startDate: day(-20), endDate: day(50), capacity: 1,
      schedule: { weekdays: [1, 3, 5], startTime: '15:00', endTime: '16:00' }, ...extra
    } });
    await cls({ name: 'Art', pricing: { model: 'per_session', amount: '25' }, billing: { timing: 'advance', frequency: 'weekly' } });
    await cls({ name: 'Chess', pricing: { model: 'flat', amount: '120' }, billing: { timing: 'advance' }, capacity: null });
  };

  const look = async () => {
    const [classes, enrollments, requests, invoices, students] = await Promise.all(
      ['classes', 'enrollments', 'registrationRequests', 'invoices', 'students'].map(all)
    );
    return { classes, enrollments, requests: requests.filter((r) => r.status === 'new'), invoices, students };
  };

  const step = (rng, now) => {
    const adminPin = rng.pick(OWNERS);
    const cls = rng.pick(now.classes);
    const email = rng.pick(EMAILS);
    const student = rng.pick(now.students);
    const families = { ava: ['mom@example.com', 'dad@example.com'], kai: ['kim@example.com'] };
    const options = [
      ['submitRegistration', { email, contactName: 'Pat', studentName: rng.pick(['Ava Lee', 'Kai Kim', 'Zoe Roe']), classIds: rng.sample(now.classes.map((c) => c.id), rng.int(1, 2)) }],
      ['enrollStudent', { adminPin, classId: cls.id, studentId: student.id, familyEmail: rng.pick(families[student.id] || ['roe@example.com']), contactName: 'Pat', startDate: day(-rng.int(0, 15)) }],
      ['runClassBillingNow', { adminPin }], ['processClassBillingQueue', null], ['refreshClassInvoiceStatuses', { adminPin }],
      ['setClassStatus', { adminPin, classId: cls.id, status: rng.pick(['open', 'open', 'closed']) }]
    ];
    if (now.requests.length) {
      const requestId = rng.pick(now.requests).id;
      for (const action of ['approve', 'approve', 'convert', 'dismiss']) {
        options.push(['resolveRegistrationRequest', { adminPin, requestId, action, ...(rng.chance(0.5) ? { studentId: student.id } : { createNew: rng.chance(0.3) }) }]);
      }
    }
    if (now.enrollments.length) {
      const enrollmentId = rng.pick(now.enrollments).id;
      options.push(
        ['dropEnrollment', { adminPin, enrollmentId }], ['reinstateEnrollment', { adminPin, enrollmentId }], ['promoteWaitlistedEnrollment', { adminPin, enrollmentId }],
        ['waiveRegistrationFee', { adminPin, enrollmentId, reason: 'scholarship' }], ['activateEnrollmentOverride', { adminPin, enrollmentId, reason: 'paid cash' }],
        ['setEnrollmentBilling', { adminPin, enrollmentId, enabled: rng.chance(0.5) }], ['reissueRegistrationFee', { adminPin, enrollmentId }]
      );
    }
    const waiting = now.enrollments.filter((e) => e.status === 'waitlisted');
    if (waiting.length) options.push(...Array(3).fill(['promoteWaitlistedEnrollment', { adminPin, enrollmentId: rng.pick(waiting).id }]));
    if (now.invoices.length) {
      const failed = now.invoices.filter((invoice) => invoice.status === 'failed');
      if (failed.length) options.push(...Array(3).fill(['retryClassInvoice', { adminPin, invoiceId: rng.pick(failed).id }]));
      const voided = now.invoices.filter((invoice) => invoice.status === 'void' && invoice.quickbooksInvoiceId);
      for (const invoice of voided) {
        const owed = now.enrollments.find((e) => invoice.feeKey && e.registrationFeeKey === invoice.feeKey);
        if (owed) options.push(['reissueRegistrationFee', { adminPin, enrollmentId: owed.id }], ['reissueRegistrationFee', { adminPin, enrollmentId: owed.id }]);
        else options.push(['rebillClassInvoice', { adminPin, invoiceId: invoice.id }]);
      }
      const invoiceId = rng.pick(now.invoices).id;
      options.push(['retryClassInvoice', { adminPin, invoiceId }], ['resendClassInvoice', { adminPin, invoiceId }], ['rebillClassInvoice', { adminPin, invoiceId }], ['acknowledgeVoidedInvoice', { adminPin, invoiceId }]);
    }
    options.push(['quickbooksRefuses', !qb.refuses && rng.chance(0.6)]);
    // The family pays, or Jackie voids it in QuickBooks.
    const open = [...qb.invoices.values()].filter((invoice) => invoice.Balance > 0);
    if (open.length) options.push(['pay', rng.pick(open)], ['pay', rng.pick(open)], ['void', rng.pick(open)], ['void', rng.pick(open)]);
    return rng.pick(options);
  };
  const act = ([name, data]) => {
    if (name === 'resendClassInvoice') qb.resends.push(data.invoiceId);
    if (name === 'quickbooksRefuses') { qb.refuses = data; return null; }
    if (name === 'pay') { data.Balance = 0; return null; }
    if (name === 'void') { data.Balance = 0; data.TotalAmt = 0; data.Line = data.Line.map((line) => ({ ...line, Amount: 0 })); return null; }
    return call(name, data);
  };

  const problems = async ({ settled = false } = {}) => {
    const world = await loadWorld();
    const found = [...checkSeats(world), ...checkBilling(world, null), ...(settled ? checkConverged(world, null) : [])].map((item) => JSON.stringify(item));
    const check = (ok, text) => { if (!ok) found.push(text); };
    const [families, requests, leads] = await Promise.all(['families', 'registrationRequests', 'leads'].map(all));
    check(!families.some((family) => family.id === 'dad@example.com'), 'Dad became a second family');
    check(world.enrollments.every((e) => e.familyEmail !== 'dad@example.com'), 'a class is billed to Dad on his own');
    const places = world.enrollments.map((e) => `${e.classId}/${e.studentId}`);
    check(new Set(places).size === places.length, 'a student is in one class twice');
    check(requests.every((r) => r.status !== 'processing'), 'a sign-up is stuck half handled');
    const converted = requests.filter((r) => r.status === 'converted');
    check(leads.length === converted.length, `${converted.length} sign-ups became ${leads.length} leads`);

    const notes = [...qb.invoices.values()].map((invoice) => invoice.PrivateNote);
    check(new Set(notes).size === notes.length, `QuickBooks has the same invoice twice: ${notes.filter((note, i) => notes.indexOf(note) !== i)}`);
    for (const invoice of qb.invoices.values()) {
      check(!invoice.sends.includes('dad@example.com'), 'an invoice went to Dad alone');
      const asked = qb.resends.filter((id) => invoice.PrivateNote.endsWith(id)).length;
      check(invoice.sends.length <= 1 + asked, `invoice ${invoice.Id} was emailed ${invoice.sends.length} times`);
    }
    if (settled) {
      for (const invoice of world.invoices.filter((i) => i.status === 'sent')) {
        const theirs = qb.invoices.get(String(invoice.quickbooksInvoiceId));
        const ours = invoice.lines.reduce((sum, line) => sum + line.amountCents, 0);
        check(theirs && Math.round(theirs.TotalAmt * 100) === ours, `family sees ${ours}, QuickBooks asks ${theirs?.TotalAmt}`);
        check(theirs?.sends.length > 0, `invoice ${invoice.id} says sent but was never emailed`);
        check(theirs?.CustomerRef.value === families.find((f) => f.id === invoice.familyEmail)?.quickbooksCustomerId, `invoice ${invoice.id} is on another customer`);
      }
      const emails = qb.customers.map((c) => c.PrimaryEmailAddr?.Address);
      check(new Set(emails).size === emails.length, `a family has two QuickBooks customers: ${emails}`);
    }
    return found;
  };

  test(`${ROUNDS} random school terms with a shaky QuickBooks add up`, async () => {
    const counts = {};
    const sizes = [];
    for (let round = 0; round < ROUNDS; round += 1) {
      const seedNumber = FIRST_SEED + round;
      const rng = makeRng(seedNumber);
      qb = freshQuickbooks(makeRng(seedNumber + 1e6));
      await seed();
      qb.trouble = rng.pick([0, 0.1, 0.3]);
      const log = [];
      const why = (i) => `seed ${seedNumber}, step ${i}:\n${log.slice(-16).join('\n')}`;
      for (let i = 0; i < STEPS; i += 1) {
        const now = await look();
        const steps = Array.from({ length: rng.int(1, 4) }, () => step(rng, now));
        if (rng.chance(0.3)) steps.push(steps[0]);
        // The sign-up form's own limit would stop the run, so start it over.
        await Promise.all((await db.collection('pinAttempts').get()).docs.map((doc) => doc.ref.delete()));
        const results = await Promise.allSettled(steps.map(act));
        results.forEach((result, n) => {
          const [name] = steps[n];
          const key = result.status === 'fulfilled' ? 'ok' : 'refused';
          counts[name] = counts[name] || { ok: 0, refused: 0 };
          counts[name][key] += 1;
          log.push(`${i}: ${name} ${steps[n][1]?.action || ''} ${key}${result.reason ? ` (${result.reason.message})` : ''}`);
          const busy = result.reason?.code === 10 || /Transaction is invalid or closed/.test(result.reason?.message);
          assert.ok(!result.reason || typeof result.reason.code === 'string' || busy, `${why(i)}\n${name} crashed: ${result.reason?.stack}`);
        });
        assert.deepEqual(await problems(), [], why(i));
      }
      // QuickBooks is well again, and time passes.
      qb.trouble = 0;
      qb.refuses = false;
      for (let i = 0; i < 4; i += 1) {
        for (const invoice of await all('invoices')) {
          await db.doc(`invoices/${invoice.id}`).update({ claimedAt: null, sendClaimedAt: null, updatedAt: DateTime.utc().minus({ hours: 1 }).toISO() });
        }
        await call('runClassBillingDaily', null);
        await call('processClassBillingQueue', null);
        await call('refreshClassInvoiceStatuses', { adminPin: OWNERS[0] });
      }
      assert.deepEqual(await problems({ settled: true }), [], `after everything settled, ${why(STEPS)}`);
      sizes.push(`${qb.invoices.size}/${[...qb.invoices.values()].filter((i) => i.sends.length).length}`);
    }
    console.log('SIM', JSON.stringify(counts));
    console.log('QuickBooks invoices made/emailed per term', sizes.join(' '));
    for (const [name, { ok }] of Object.entries(counts)) assert.ok(ok > 0 || ROUNDS < 20, `${name} never worked, so it wasn't tested`);
  });
}
