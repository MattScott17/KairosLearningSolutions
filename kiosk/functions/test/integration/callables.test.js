'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { EMULATOR, db, clearDatabase, uid } = require('./helpers');

if (!EMULATOR) {
  test('callable integration tests (skipped: Firestore emulator not running)', { skip: 'run via npm run test:integration' }, () => {});
} else {
  process.env.GCLOUD_PROJECT = 'demo-kairos';
  process.env.QUICKBOOKS_TOKEN_ENCRYPTION_KEY = 'test-secret-key';
  const fns = require('../../index.js');

  const OWNER_PIN = '4321';
  let ipCounter = 0;
  const nextIp = () => { ipCounter += 1; return `10.0.0.${ipCounter}`; };

  // Calls a v2 callable's handler directly, as Firebase would.
  const call = async (name, data, { ip = nextIp(), owner = true } = {}) => {
    const payload = owner ? { adminPin: OWNER_PIN, ...data } : data;
    return fns[name].run({ data: payload, rawRequest: { ip, headers: {} } });
  };

  const expectCode = async (promise, code) => {
    await assert.rejects(promise, (error) => {
      assert.equal(error.code, code, `expected ${code}, got ${error.code}: ${error.message}`);
      return true;
    });
  };

  const seed = async ({ quickbooksConnected = true, classBillingEnabled = false } = {}) => {
    await clearDatabase();
    await db.collection('pins').doc(OWNER_PIN).set({ userId: 'owner1' });
    await db.collection('users').doc('owner1').set({ role: 'owner', isActive: true, name: 'Owner' });
    await db.collection('users').doc('tutor1').set({ role: 'employee', isActive: true, isTutor: true, name: 'Ms. Rivera' });
    await db.collection('settings').doc('appSettings').set({
      timezone: 'America/New_York',
      hasQuickbooksConnection: quickbooksConnected,
      classBillingEnabled,
      registrationFeeTiers: [
        { id: 'standard', label: 'Standard', amountCents: 7500 },
        { id: 'extended', label: 'Extended', amountCents: 15000 }
      ],
      defaultRegistrationFeeTier: 'standard',
      ownerEmail: 'owner@example.com'
    });
    await db.collection('students').doc('ava-lee').set({ name: 'Ava Lee', firstName: 'Ava', lastName: 'Lee', isActive: true });
  };

  const classInput = (overrides = {}) => ({
    name: 'Writing Lab',
    description: 'Essays and stories',
    subject: 'Writing',
    gradeMin: '3rd',
    gradeMax: '5th',
    instructorId: 'tutor1',
    roomId: 'room1',
    schedule: { weekdays: [2, 4], startTime: '15:30', endTime: '16:30' },
    startDate: '2099-10-13',
    endDate: '2099-11-12',
    capacity: 2,
    status: 'open',
    pricing: { model: 'per_session', amount: '40' },
    billing: { frequency: 'weekly', timing: 'advance' },
    ...overrides
  });

  const createClass = async (overrides) => (await call('createClass', { class: classInput(overrides) })).class;

  test('owner callables reject a wrong PIN and unauthenticated calls', async () => {
    await seed();
    await expectCode(call('listClasses', { adminPin: '0000' }, { owner: false }), 'permission-denied');
    await expectCode(call('createClass', { class: classInput() }, { owner: false }), 'invalid-argument');
  });

  test('createClass validates field by field and returns money/summaries ready to render', async () => {
    await seed();
    await expectCode(call('createClass', { class: classInput({ name: '', pricing: { model: 'flat', amount: '-1' } }) }), 'invalid-argument');
    try {
      await call('createClass', { class: classInput({ name: '', pricing: { model: 'flat', amount: 'abc' } }) });
      assert.fail('should have thrown');
    } catch (error) {
      assert.ok(error.details.fields.name);
      assert.ok(error.details.fields['pricing.amount']);
    }

    const created = await createClass();
    assert.equal(created.pricing.amount.display, '$40.00');
    assert.equal(created.summary.pricing, '$40.00 per session');
    assert.equal(created.instructorName, 'Ms. Rivera');
    assert.equal(created.seatsTaken, 0);

    await expectCode(call('createClass', { class: classInput({ instructorId: 'owner1' }) }), 'invalid-argument');
    await expectCode(call('createClass', { class: classInput({ roomId: 'nope' }) }), 'invalid-argument');
    await expectCode(call('createClass', { class: classInput({ subject: 'Underwater Basket Weaving' }) }), 'invalid-argument');
  });

  const websiteWeek = (overrides = {}) => ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'].map((day) => ({
    day,
    status: ['mon', 'tue', 'wed', 'thu'].includes(day) ? 'open' : 'closed',
    opens: '09:00',
    closes: '18:00',
    ...(overrides[day] || {})
  }));

  test('updateWebsiteContent: only an owner saves hours, to settings/website, without touching app settings', async () => {
    await seed();
    const appBefore = (await db.collection('settings').doc('appSettings').get()).data();

    await expectCode(call('updateWebsiteContent', { content: { hours: websiteWeek() } }, { owner: false }), 'invalid-argument');
    await expectCode(call('updateWebsiteContent', { adminPin: '0000', content: { hours: websiteWeek() } }, { owner: false }), 'permission-denied');
    await db.collection('pins').doc('1111').set({ userId: 'tutor1' });
    await expectCode(call('updateWebsiteContent', { adminPin: '1111', content: { hours: websiteWeek() } }, { owner: false }), 'permission-denied');
    assert.equal((await db.collection('settings').doc('website').get()).exists, false);

    await call('updateWebsiteContent', { content: { hours: websiteWeek({ fri: { status: 'appointment' } }) } });
    const saved = (await db.collection('settings').doc('website').get()).data();
    assert.equal(saved.hours.length, 7);
    assert.deepEqual(saved.hours[0], { day: 'mon', status: 'open', opens: '09:00', closes: '18:00' });
    assert.deepEqual(saved.hours[4], { day: 'fri', status: 'appointment', opens: null, closes: null });
    assert.equal(saved.updatedBy, 'owner1');
    assert.ok(saved.updatedAt);
    assert.deepEqual((await db.collection('settings').doc('appSettings').get()).data(), appBefore);
  });

  test('updateWebsiteContent refuses bad hours with a message per day and unknown sections', async () => {
    await seed();
    try {
      await call('updateWebsiteContent', { content: { hours: websiteWeek({ tue: { opens: '18:00', closes: '09:00' } }) } });
      assert.fail('should have thrown');
    } catch (error) {
      assert.equal(error.code, 'invalid-argument');
      assert.match(error.details.fields.tue, /close after/);
    }
    await expectCode(call('updateWebsiteContent', { content: { ownerEmail: 'attacker@example.com' } }), 'invalid-argument');
    await expectCode(call('updateWebsiteContent', { content: {} }), 'invalid-argument');
    assert.equal((await db.collection('settings').doc('website').get()).exists, false);
  });

  test('updateWebsiteContent saves the school calendar without touching saved hours', async () => {
    await seed();
    await call('updateWebsiteContent', { content: { hours: websiteWeek() } });
    await call('updateWebsiteContent', {
      content: {
        calendar: {
          label: '2027 to 2028',
          firstMonth: '2027-08',
          events: [
            { start: '2027-12-20', end: '2028-01-03', label: 'Winter break', kind: 'break' },
            { start: '2027-08-04', end: null, label: 'First day', kind: 'first' }
          ]
        }
      }
    });
    const saved = (await db.collection('settings').doc('website').get()).data();
    assert.equal(saved.hours.length, 7);
    assert.equal(saved.calendar.label, '2027 to 2028');
    assert.deepEqual(saved.calendar.events.map((e) => e.label), ['First day', 'Winter break']);

    try {
      await call('updateWebsiteContent', { content: { calendar: { label: 'x', firstMonth: '2027-08', events: [{ start: '2027-02-30', label: 'Oops', kind: 'holiday' }] } } });
      assert.fail('should have thrown');
    } catch (error) {
      assert.equal(error.code, 'invalid-argument');
      assert.ok(error.details.fields['events.0']);
    }
    assert.equal((await db.collection('settings').doc('website').get()).data().calendar.label, '2027 to 2028');
  });

  test('updateWebsiteContent saves prices as cents and keeps the other sections', async () => {
    await seed();
    await call('updateWebsiteContent', { content: { hours: websiteWeek() } });
    const priceInput = {
      tutoringHourlyLow: '70', tutoringHourlyHigh: '120', tutoringWeeklyMonthly: '360',
      apexMonthly: '1,800', apexAnnual: '18000', apexAcademics: '1450', apexWorkshops: '650',
      earlyLearnersCore: '600', earlyLearnersMonday: '250',
      registrationNew: '150', registrationReturning: '75', registrationEnrichment: '75',
      homeschool: { A: [1, 2, 3, 4, 5, 6], B: [1, 2, 3, 4, 5, 6], C: [1, 2, 3, 4, 5, 6], D: [1, 2, 3, 4, 5, 6] }
    };
    await call('updateWebsiteContent', { content: { prices: priceInput } });
    const saved = (await db.collection('settings').doc('website').get()).data();
    assert.equal(saved.prices.apexMonthly, 180000);
    assert.equal(saved.prices.homeschool.C[2], 300);
    assert.equal(saved.hours.length, 7);
    await expectCode(call('updateWebsiteContent', { content: { prices: { ...priceInput, apexMonthly: '' } } }), 'invalid-argument');
    assert.equal((await db.collection('settings').doc('website').get()).data().prices.apexMonthly, 180000);
  });

  test('updateWebsiteContent saves summer programs and can clear them', async () => {
    await seed();
    const camp = {
      title: 'Back-to-School Boot Camp', dates: 'July 19 to 23', description: 'Reading and math.',
      times: [{ label: 'Morning', value: '9:30 AM to noon' }], prices: [{ label: 'One week', value: '$185' }], note: ''
    };
    await call('updateWebsiteContent', { content: { summer: { year: 2027, intro: '', programs: [camp, { ...camp, title: 'Music Camp' }] } } });
    let saved = (await db.collection('settings').doc('website').get()).data();
    assert.deepEqual(saved.summer.programs.map((p) => p.title), ['Back-to-School Boot Camp', 'Music Camp']);
    await call('updateWebsiteContent', { content: { summer: { year: 2027, intro: '', programs: [] } } });
    saved = (await db.collection('settings').doc('website').get()).data();
    assert.deepEqual(saved.summer.programs, []);
    try {
      await call('updateWebsiteContent', { content: { summer: { year: 2027, intro: '', programs: [{ ...camp, dates: '' }] } } });
      assert.fail('expected invalid-argument');
    } catch (error) {
      assert.equal(error.code, 'invalid-argument');
      assert.ok(error.details.fields['programs.0']);
    }
  });

  test('previewClassBilling is read-only and describes the first invoice', async () => {
    await seed();
    const before = (await db.collection('classes').get()).size;
    const preview = await call('previewClassBilling', { class: classInput() });
    assert.equal(preview.valid, true);
    assert.match(preview.sessions, /^10 sessions/);
    assert.match(preview.firstInvoice, /^First invoice: .* for 2 sessions — \$80\.00$/);
    assert.equal((await db.collection('classes').get()).size, before);

    const invalid = await call('previewClassBilling', { class: classInput({ name: '' }) });
    assert.equal(invalid.valid, false);
    assert.ok(invalid.errors.name);
  });

  test('settings: fee tiers are stored as cents, billing needs QuickBooks, default tier must exist', async () => {
    await seed({ quickbooksConnected: false });
    await call('updateSettings', {
      settings: {
        registrationFeeTiers: [
          { id: 'standard', label: 'Standard', amount: '75' },
          { id: 'extended', label: 'Extended', amount: '150.00' }
        ],
        defaultRegistrationFeeTier: 'standard',
        schoolYearStartMonth: 9,
        invoiceLeadDays: 2
      }
    });
    const stored = (await db.collection('settings').doc('appSettings').get()).data();
    assert.deepEqual(stored.registrationFeeTiers, [
      { id: 'standard', label: 'Standard', amountCents: 7500 },
      { id: 'extended', label: 'Extended', amountCents: 15000 }
    ]);

    await expectCode(call('updateSettings', { settings: { classBillingEnabled: true } }), 'failed-precondition');
    await expectCode(call('updateSettings', { settings: { defaultRegistrationFeeTier: 'missing' } }), 'invalid-argument');
    await expectCode(call('updateSettings', {
      settings: { registrationFeeTiers: [{ id: 'a', label: 'A', amount: '12.345' }] }
    }), 'invalid-argument');

    await db.collection('settings').doc('appSettings').set({ hasQuickbooksConnection: true }, { merge: true });
    await call('updateSettings', { settings: { classBillingEnabled: true } });
    const events = await db.collection('classAuditEvents').where('type', '==', 'billing_enabled').get();
    assert.equal(events.size, 1);
    assert.equal(events.docs[0].data().actor, 'owner:owner1');

    const config = await call('getClassBillingConfig', {});
    assert.equal(config.classBillingEnabled, true);
    assert.equal(config.tiers[1].amount.display, '$150.00');
  });

  test('enrollStudent: the dry run explains the consequences and writes nothing; billing off enrolls active', async () => {
    await seed();
    const cls = await createClass();
    const dry = await call('enrollStudent', {
      classId: cls.id, studentId: 'ava-lee', familyEmail: 'Parent@Example.com', dryRun: true
    });
    assert.equal(dry.dryRun, true);
    assert.equal(dry.outcome, 'enrolled');
    assert.match(dry.consequence.lines[1], /Invoicing is turned off/);
    assert.equal((await db.collection('enrollments').get()).size, 0);

    const real = await call('enrollStudent', { classId: cls.id, studentId: 'ava-lee', familyEmail: 'Parent@Example.com' });
    assert.equal(real.enrollment.status, 'active');
    assert.equal(real.enrollment.familyEmail, 'parent@example.com');

    const roster = await call('listEnrollments', { classId: cls.id });
    assert.equal(roster.class.seatsTaken, 1);
    assert.equal(roster.enrollments[0].explanation.code, 'billing_off_studio');

    await expectCode(call('enrollStudent', { classId: cls.id, studentId: 'nobody', familyEmail: 'p@example.com' }), 'not-found');
    await expectCode(call('enrollStudent', { classId: cls.id, studentId: 'ava-lee', familyEmail: 'not-an-email' }), 'invalid-argument');
  });

  test('with invoicing on, enrolling needs a contact name and leaves the fee for the queue when QuickBooks is idle', async () => {
    await seed({ classBillingEnabled: true });
    const cls = await createClass();
    await expectCode(call('enrollStudent', { classId: cls.id, studentId: 'ava-lee', familyEmail: 'p@example.com' }), 'invalid-argument');

    const dry = await call('enrollStudent', {
      classId: cls.id, studentId: 'ava-lee', familyEmail: 'p@example.com', dryRun: true
    });
    assert.equal(dry.familyNeedsContactName, true);
    assert.match(dry.consequence.lines[1], /\$75\.00 registration fee for 2099-00|\$75\.00 registration fee for \d{4}-\d{2}/);
    assert.equal(dry.consequence.primaryLabel, 'Enroll & invoice');

    const real = await call('enrollStudent', {
      classId: cls.id, studentId: 'ava-lee', familyEmail: 'p@example.com', contactName: 'Pat Lee'
    });
    assert.equal(real.enrollment.status, 'pending_payment');
    const family = (await db.collection('families').doc('p@example.com').get()).data();
    assert.equal(family.contactName, 'Pat Lee');
  });

  test('public registration: nothing is ever enrolled without staff approval, and the response never differs', async () => {
    await seed();
    const cls = await createClass({ capacity: 5 });

    // A known family: families doc + an intake lead linking the student.
    await db.collection('families').doc('known@example.com').set({ contactName: 'Pat Lee' });
    await db.collection('leads').add({
      contactEmail: 'known@example.com', studentName: 'Ava Lee', linkedStudentId: 'ava-lee', contactName: 'Pat Lee'
    });

    const base = { contactName: 'Pat Lee', contactPhone: '555-0100', classIds: [cls.id] };
    const recognised = await call('submitRegistration', {
      ...base, email: 'Known@Example.com', studentName: ' ava  LEE '
    }, { owner: false });
    const unknownEmail = await call('submitRegistration', {
      ...base, email: 'stranger@example.com', studentName: 'Ava Lee'
    }, { owner: false });
    const typo = await call('submitRegistration', {
      ...base, email: 'known@example.com', studentName: 'Avva Lee'
    }, { owner: false });

    // Same response whatever happened behind it.
    assert.deepEqual(recognised, { ok: true });
    assert.deepEqual(unknownEmail, recognised);
    assert.deepEqual(typo, recognised);

    // Every submission waits for an admin; nothing is enrolled or invoiced.
    assert.equal((await db.collection('enrollments').get()).size, 0);
    assert.equal((await db.collection('invoices').get()).size, 0);

    const requests = await db.collection('registrationRequests').get();
    assert.deepEqual(
      requests.docs.map((d) => d.data().reason).sort(),
      ['awaiting_approval', 'unknown_email', 'unknown_student']
    );

    // Nothing was created from the unrecognised input.
    assert.equal((await db.collection('students').get()).size, 1);
    assert.equal((await db.collection('leads').get()).size, 1);
    assert.equal((await db.collection('families').get()).size, 1);
  });

  test('public registration: honeypot, validation and the rate limiter', async () => {
    await seed();
    const cls = await createClass();
    const ip = '203.0.113.9';
    const form = { contactName: 'Pat', email: 'pat@example.com', studentName: 'Sam', classIds: [cls.id] };

    const bot = await call('submitRegistration', { ...form, website: 'http://spam' }, { owner: false, ip: '203.0.113.50' });
    assert.deepEqual(bot, { ok: true });
    assert.equal((await db.collection('registrationRequests').get()).size, 0);
    assert.equal((await db.collection('classAuditEvents').where('type', '==', 'registration_honeypot').get()).size, 1);

    await expectCode(call('submitRegistration', { ...form, email: 'nope' }, { owner: false, ip }), 'invalid-argument');
    await expectCode(call('submitRegistration', { ...form, classIds: [] }, { owner: false, ip }), 'invalid-argument');

    // 5 calls per window per IP (the two invalid ones above count too), then blocked.
    for (let i = 0; i < 3; i += 1) {
      await call('submitRegistration', { ...form, email: `p${i}@example.com`, studentName: `S${i}` }, { owner: false, ip });
    }
    await expectCode(call('submitRegistration', { ...form, email: 'p9@example.com' }, { owner: false, ip }), 'resource-exhausted');
  });

  test('public registration: the same email is limited even across IPs', async () => {
    await seed();
    const cls = await createClass();
    const form = { contactName: 'Pat', email: 'same@example.com', studentName: 'Sam', classIds: [cls.id] };
    for (let i = 0; i < 6; i += 1) {
      await call('submitRegistration', { ...form, studentName: `Sam${i}` }, { owner: false });
    }
    await expectCode(call('submitRegistration', form, { owner: false }), 'resource-exhausted');
  });

  test('listOpenClasses shows only open, current classes and nothing private', async () => {
    await seed();
    await createClass({ name: 'Open future' });
    await createClass({ name: 'Draft', status: 'draft' });
    await createClass({ name: 'Past', startDate: '2020-01-07', endDate: '2020-02-04' });

    const { classes } = await call('listOpenClasses', {}, { owner: false });
    assert.deepEqual(classes.map((c) => c.name), ['Open future']);
    const [open] = classes;
    assert.equal(open.registrationFee, '$75.00');
    for (const hidden of ['instructorId', 'instructorName', 'capacity', 'seatsTaken', 'waitlistCount', 'pricing']) {
      assert.equal(hidden in open, false);
    }
  });

  test('registration inbox: approve enrolls and converts nothing else; convert makes a lead; dismiss closes', async () => {
    await seed();
    const cls = await createClass({ capacity: 5 });
    const submit = (overrides) => call('submitRegistration', {
      contactName: 'Pat Lee', contactPhone: '', classIds: [cls.id], ...overrides
    }, { owner: false });

    await submit({ email: 'new1@example.com', studentName: 'Max Lee' });
    await submit({ email: 'new2@example.com', studentName: 'Zoe Lee' });
    await submit({ email: 'new3@example.com', studentName: 'Kai Lee' });

    const { requests } = await call('listRegistrationRequests', {});
    assert.equal(requests.length, 3);
    assert.equal(requests[0].reasonText, 'We don’t have this email on file.');
    assert.equal(requests[0].classes[0].name, 'Writing Lab');
    const byName = Object.fromEntries(requests.map((r) => [r.studentName, r.id]));

    // Nobody can be approved on an email that isn't on file.
    await expectCode(call('resolveRegistrationRequest', { requestId: byName['Max Lee'], action: 'approve' }), 'failed-precondition');
    await db.collection('families').doc('new1@example.com').set({ email: 'new1@example.com' });
    const approved = await call('resolveRegistrationRequest', { requestId: byName['Max Lee'], action: 'approve' });
    assert.equal(approved.status, 'approved');
    assert.equal(approved.outcomes[0].outcome, 'enrolled');
    const student = await db.collection('students').doc('max-lee').get();
    assert.equal(student.exists, true);
    assert.equal((await db.collection('enrollments').get()).size, 1);

    const converted = await call('resolveRegistrationRequest', { requestId: byName['Zoe Lee'], action: 'convert' });
    assert.equal(converted.status, 'converted');
    const lead = (await db.collection('leads').doc(converted.leadId).get()).data();
    assert.equal(lead.source, 'website_registration');
    assert.equal(lead.contactEmail, 'new2@example.com');
    assert.equal(lead.linkedStudentId, 'zoe-lee');

    await call('resolveRegistrationRequest', { requestId: byName['Kai Lee'], action: 'dismiss' });
    await expectCode(
      call('resolveRegistrationRequest', { requestId: byName['Kai Lee'], action: 'approve' }),
      'failed-precondition'
    );
    const remaining = await call('listRegistrationRequests', {});
    assert.equal(remaining.requests.length, 0);
    const counts = await call('getClassesAttentionCounts', {});
    assert.deepEqual(counts, { registrations: 0, invoices: 0 });
  });

  test('roster actions: drop, reinstate, waive and audit history', async () => {
    await seed({ classBillingEnabled: true });
    const cls = await createClass();
    await db.collection('families').doc('p@example.com').set({ contactName: 'Pat Lee' });
    const enrolled = await call('enrollStudent', { classId: cls.id, studentId: 'ava-lee', familyEmail: 'p@example.com' });
    const enrollmentId = enrolled.enrollment.id;
    assert.equal(enrolled.enrollment.status, 'pending_payment');

    await expectCode(call('activateEnrollmentOverride', { enrollmentId, reason: '  ' }), 'invalid-argument');
    const waived = await call('waiveRegistrationFee', { enrollmentId, reason: 'Staff child' });
    assert.equal(waived.activated, 1);

    await call('dropEnrollment', { enrollmentId });
    await expectCode(call('dropEnrollment', { enrollmentId }), 'failed-precondition');
    const back = await call('reinstateEnrollment', { enrollmentId });
    assert.equal(back.enrollment.status, 'active');

    const history = await call('listClassAuditEvents', { enrollmentId });
    const types = history.events.map((e) => e.type);
    assert.ok(types.includes('enrolled'));
    assert.ok(types.includes('enrollment_dropped'));
    assert.ok(types.includes('enrollment_reinstated'));

    const counts = await call('recountClassSeats', { classId: cls.id });
    assert.deepEqual(counts, { seatsTaken: 1, waitlistCount: 0 });
    assert.ok(uid('x'));
  });

  test('closing a class works even when its instructor is gone, and an invalid status is refused', async () => {
    await seed();
    const cls = await createClass();
    await db.collection('users').doc('tutor1').update({ isActive: false });
    await expectCode(call('updateClass', { classId: cls.id, class: classInput({ status: 'closed' }) }), 'invalid-argument');
    const closed = await call('setClassStatus', { classId: cls.id, status: 'closed' });
    assert.equal(closed.class.status, 'closed');
    await expectCode(call('setClassStatus', { classId: cls.id, status: 'nonsense' }), 'invalid-argument');
  });

  test('settings guards: tiers must be saved before invoicing, in-use tiers stay, the school year month locks', async () => {
    await seed();
    await db.collection('settings').doc('appSettings').set({ registrationFeeTiers: null }, { merge: true });
    await db.collection('settings').doc('appSettings').update({ registrationFeeTiers: require('firebase-admin/firestore').FieldValue.delete() });

    await expectCode(call('updateSettings', { settings: { classBillingEnabled: true } }), 'failed-precondition');

    await call('updateSettings', {
      settings: {
        registrationFeeTiers: [
          { id: 'standard', label: 'Standard', amount: '75' },
          { id: 'extended', label: 'Extended', amount: '150' }
        ],
        defaultRegistrationFeeTier: 'standard'
      }
    });
    await call('updateSettings', { settings: { classBillingEnabled: true } });

    // A class points at "extended": that level cannot be removed.
    await createClass({ name: 'Uses extended', registrationFeeTier: 'extended' });
    await expectCode(call('updateSettings', {
      settings: { registrationFeeTiers: [{ id: 'standard', label: 'Standard', amount: '75' }] }
    }), 'failed-precondition');

    // Once any fee record exists the school-year month cannot change.
    await call('updateSettings', { settings: { schoolYearStartMonth: 9 } });
    await db.collection('registrationFees').doc('x__2026-27').set({ status: 'invoiced' });
    await expectCode(call('updateSettings', { settings: { schoolYearStartMonth: 8 } }), 'failed-precondition');
    await call('updateSettings', { settings: { schoolYearStartMonth: 9 } });
  });

  test('approve previews the consequences first (no writes), then enrolls on confirm', async () => {
    await seed();
    const cls = await createClass({ capacity: 5 });
    await db.collection('families').doc('fam@example.com').set({ email: 'fam@example.com' });
    await call('submitRegistration', {
      email: 'fam@example.com', contactName: 'Pat Lee', classIds: [cls.id], studentName: 'Kai Lee'
    }, { owner: false });
    const { requests } = await call('listRegistrationRequests', {});
    const requestId = requests[0].id;

    const students = (await db.collection('students').get()).size;
    const dry = await call('resolveRegistrationRequest', { requestId, action: 'approve', dryRun: true });
    assert.equal(dry.dryRun, true);
    assert.equal(dry.newStudent, true);
    assert.equal(dry.outcomes[0].className, 'Writing Lab');
    assert.ok(dry.outcomes[0].consequence.lines.length >= 1);
    assert.equal((await db.collection('students').get()).size, students, 'a preview creates no student');
    assert.equal((await db.collection('enrollments').get()).size, 0);
    assert.equal((await db.collection('registrationRequests').doc(requestId).get()).data().status, 'new');

    const real = await call('resolveRegistrationRequest', { requestId, action: 'approve' });
    assert.equal(real.status, 'approved');
    assert.equal((await db.collection('enrollments').get()).size, 1);
  });

  test('converting a public request to a lead never subscribes the unverified email', async () => {
    await seed();
    const cls = await createClass();
    await call('submitRegistration', {
      email: 'unverified@example.com', contactName: 'Pat', classIds: [cls.id], studentName: 'Zed Lee'
    }, { owner: false });
    const { requests } = await call('listRegistrationRequests', {});
    const converted = await call('resolveRegistrationRequest', { requestId: requests[0].id, action: 'convert' });
    const lead = (await db.collection('leads').doc(converted.leadId).get()).data();
    assert.equal(lead.mailingListStatus, 'not_synced');
  });

  test('malformed class ids from the public form are rejected, not crashed on', async () => {
    await seed();
    for (const bad of ['..', '__x__', 'a/b', 'x'.repeat(41)]) {
      await expectCode(call('submitRegistration', {
        email: 'p@example.com', contactName: 'Pat', classIds: [bad], studentName: 'Sam'
      }, { owner: false }), 'invalid-argument');
    }
  });

  test('a voided tuition invoice can be released for billing again, once', async () => {
    await seed({ classBillingEnabled: true });
    const cls = await createClass();
    await db.collection('families').doc('p@example.com').set({ contactName: 'Pat Lee' });
    const enrolled = await call('enrollStudent', { classId: cls.id, studentId: 'ava-lee', familyEmail: 'p@example.com' });
    await call('waiveRegistrationFee', { enrollmentId: enrolled.enrollment.id, reason: 'Staff child' });

    // Put a void tuition invoice with one billed period in place directly.
    const invoiceRef = await db.collection('invoices').add({
      kind: 'tuition', familyEmail: 'p@example.com', status: 'void', quickbooksInvoiceId: '77',
      createdAt: new Date().toISOString(),
      lines: [{
        lineId: 'l1', enrollmentId: enrolled.enrollment.id, classId: cls.id,
        periodKey: 'weekly:2099-10-12:2099-10-18', description: 'd', qty: 1, unitCents: 100, amountCents: 100
      }]
    });
    await db.collection('enrollments').doc(enrolled.enrollment.id).collection('billedPeriods')
      .doc('weekly:2099-10-12:2099-10-18').set({ invoiceId: invoiceRef.id, lineId: 'l1' });

    const listed = await call('listClassInvoices', {});
    const view = listed.invoices.find((invoice) => invoice.id === invoiceRef.id);
    assert.equal(view.rebillable, true);
    assert.equal(view.quickbooksUrl, 'https://app.qbo.intuit.com/app/invoice?txnId=77');

    const result = await call('rebillClassInvoice', { invoiceId: invoiceRef.id });
    assert.equal(result.released, 1);
    await expectCode(call('rebillClassInvoice', { invoiceId: invoiceRef.id }), 'failed-precondition');
  });

  test('promote previews the consequences without changing anything, then promotes from today', async () => {
    await seed();
    await db.collection('students').doc('ben-lee').set({ name: 'Ben Lee', isActive: true });
    const cls = await createClass({ capacity: 1 });
    await call('enrollStudent', { classId: cls.id, studentId: 'ava-lee', familyEmail: 'a@example.com' });
    const waiting = await call('enrollStudent', { classId: cls.id, studentId: 'ben-lee', familyEmail: 'b@example.com' });
    assert.equal(waiting.enrollment.status, 'waitlisted');

    const full = await call('promoteWaitlistedEnrollment', { enrollmentId: waiting.enrollment.id, dryRun: true });
    assert.equal(full.hasSeat, false);

    const avaId = `${cls.id}__ava-lee`;
    await call('dropEnrollment', { enrollmentId: avaId });
    const preview = await call('promoteWaitlistedEnrollment', { enrollmentId: waiting.enrollment.id, dryRun: true });
    assert.equal(preview.hasSeat, true);
    assert.ok(preview.consequence.lines.length >= 1);
    assert.equal((await db.collection('enrollments').doc(waiting.enrollment.id).get()).data().status, 'waitlisted');

    const done = await call('promoteWaitlistedEnrollment', { enrollmentId: waiting.enrollment.id });
    assert.equal(done.enrollment.status, 'active');
    const stored = (await db.collection('enrollments').doc(waiting.enrollment.id).get()).data();
    assert.equal(stored.waitlistedSince, null);
    assert.equal(stored.droppedOn, null);
    // Waitlisted and promoted the same day: no waiting time to exclude.
    assert.deepEqual(stored.gaps || [], []);
  });

  test('approve never silently merges into a same-named student on another family', async () => {
    await seed();
    const cls = await createClass({ capacity: 5 });
    await db.collection('families').doc('fam@example.com').set({ contactName: 'Pat Lee' });
    await call('submitRegistration', {
      email: 'fam@example.com', contactName: 'Pat Lee', classIds: [cls.id], studentName: 'Ava Lee'
    }, { owner: false });
    const { requests } = await call('listRegistrationRequests', {});
    const requestId = requests[0].id;

    // "Ava Lee" already exists (seeded for another family): staff must choose.
    const dry = await call('resolveRegistrationRequest', { requestId, action: 'approve', dryRun: true });
    assert.equal(dry.needsStudentChoice, true);
    assert.deepEqual(dry.existingStudents.map((student) => student.id), ['ava-lee']);
    await expectCode(call('resolveRegistrationRequest', { requestId, action: 'approve' }), 'failed-precondition');

    const separate = await call('resolveRegistrationRequest', { requestId, action: 'approve', createNew: true });
    assert.equal(separate.status, 'approved');
    const students = await db.collection('students').get();
    assert.equal(students.size, 2);
    assert.ok(students.docs.some((doc) => doc.id === 'ava-lee-2'), 'a separate, suffixed record was created');
  });

  test('re-issuing a voided fee and leaving a voided invoice void', async () => {
    await seed({ classBillingEnabled: true });
    const cls = await createClass();
    await db.collection('families').doc('p@example.com').set({ contactName: 'Pat Lee' });
    const enrolled = await call('enrollStudent', { classId: cls.id, studentId: 'ava-lee', familyEmail: 'p@example.com' });
    await expectCode(call('reissueRegistrationFee', { enrollmentId: enrolled.enrollment.id }), 'failed-precondition');

    await db.collection('registrationFees').doc('ava-lee__2099-00').set({ status: 'void', studentId: 'ava-lee' }).catch(() => null);
    const feeKey = (await db.collection('enrollments').doc(enrolled.enrollment.id).get()).data().registrationFeeKey;
    await db.collection('registrationFees').doc(feeKey).set({ status: 'void', studentId: 'ava-lee', invoiceId: null });
    const result = await call('reissueRegistrationFee', { enrollmentId: enrolled.enrollment.id });
    assert.equal(result.ok, true);
    // The void record was dropped and the fee invoiced afresh.
    const reissued = (await db.collection('registrationFees').doc(feeKey).get()).data();
    assert.equal(reissued.status, 'invoiced');
    assert.ok(reissued.invoiceId);

    const invoiceRef = await db.collection('invoices').add({
      kind: 'tuition', familyEmail: 'p@example.com', status: 'void', createdAt: new Date().toISOString(),
      rebilledAt: null, acknowledgedAt: null,
      lines: [{ lineId: 'l', enrollmentId: enrolled.enrollment.id, classId: cls.id, periodKey: 'p', description: 'd', qty: 1, unitCents: 100, amountCents: 100 }]
    });
    const before = await call('getClassesAttentionCounts', {});
    assert.equal(before.invoices >= 1, true);
    await call('acknowledgeVoidedInvoice', { invoiceId: invoiceRef.id });
    const after = await call('getClassesAttentionCounts', {});
    assert.equal(after.invoices, before.invoices - 1);
  });

  test('the public list says whether an invoice will really be emailed, and hides unsaved default fees', async () => {
    await seed();
    await createClass();
    const configured = await call('listOpenClasses', {}, { owner: false });
    assert.equal(configured.invoicing, false, 'invoicing is off in the seed');
    assert.equal(configured.classes[0].registrationFee, '$75.00');

    await db.collection('settings').doc('appSettings').update({
      classBillingEnabled: true,
      registrationFeeTiers: require('firebase-admin/firestore').FieldValue.delete()
    });
    const unsaved = await call('listOpenClasses', {}, { owner: false });
    assert.equal(unsaved.invoicing, false);
    assert.equal(unsaved.classes[0].registrationFee, null);
  });

  test('owner callables refuse ids that could not be a document id', async () => {
    await seed();
    for (const bad of ['..', 'a/b', '', 'x'.repeat(250)]) {
      await expectCode(call('listEnrollments', { classId: bad }), 'invalid-argument');
    }
  });

  test('the config reports when the school-year month is locked', async () => {
    await seed();
    assert.equal((await call('getClassBillingConfig', {})).schoolYearLocked, false);
    await db.collection('registrationFees').doc('x__2026-27').set({ status: 'invoiced' });
    assert.equal((await call('getClassBillingConfig', {})).schoolYearLocked, true);
  });
}
