'use strict';

// Firestore rules regression tests for the lock-downs made before the classes
// feature (PINs, sessions, payroll, rates, leads, waivers, settings, rooms).
// firestoreRules.security.test.js covers the class/billing collections; this
// file covers everything older, so loosening any of those rules by mistake
// fails here. See docs/regression-catalog.md.
//
// Only writes (and reads of collections that are already private) are
// asserted. Collections that are publicly readable today are not asserted as
// readable, so locking them down later doesn't break this file.
//
// EMULATOR ONLY, with the repo's real firestore.rules (see support.js for the
// run command).

const test = require('node:test');
const assert = require('node:assert/strict');
const S = require('./support');

if (!S.EMULATOR) {
  test('core rules security tests (skipped: Firestore emulator not running)', { skip: 'run via the security emulator config' }, () => {});
} else {
  const { db } = S;
  const HOST = process.env.FIRESTORE_EMULATOR_HOST;
  const ROOT = 'projects/demo-kairos/databases/(default)/documents';
  const BASE = `http://${HOST}/v1/${ROOT}`;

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
    return { mapValue: { fields: Object.fromEntries(Object.entries(v).map(([k, x]) => [k, toValue(x)])) } };
  };
  const toFields = (obj) => ({ fields: Object.fromEntries(Object.entries(obj).map(([k, v]) => [k, toValue(v)])) });

  const rest = async (client, method, path, body) => {
    const response = await fetch(`${BASE}${path}`, {
      method,
      headers: { 'content-type': 'application/json', ...CLIENTS[client] },
      body: body === undefined ? undefined : JSON.stringify(body)
    });
    return { status: response.status, text: await response.text() };
  };

  // Fully private: no client may read or write.
  const PRIVATE = [
    { collection: 'pins', doc: '1234', data: { userId: 'sam_tutor' }, why: 'b23b59c: a client read would list every valid PIN' },
    { collection: 'userPrivate', doc: 'sam_tutor', data: { email: 'sam@example.com' }, why: 'staff emails stay off the public users doc' },
    { collection: 'secureSettings', doc: 'appSettings', data: { resendApiKey: 're_secret' }, why: 'the Resend key once leaked from public settings' },
    { collection: 'leads', doc: 'lead1', data: { contactName: 'Pat Parent', phone: '555-0100', studentAge: 9 }, why: '3eb2d5f: family contact info' },
    { collection: 'studentWaivers', doc: 'ava-lee', data: { insurance: 'ACME 123', photoConsent: false }, why: '2aa3890: minor health info' },
    { collection: 'calendarEvents', doc: 'ev1', data: { title: 'Tour: Pat Parent', assignedUserId: 'sam_tutor' }, why: 'mirrors lead data' },
    { collection: 'calendarEventSeries', doc: 'se1', data: { title: 'Weekly', assignedUserId: 'sam_tutor' }, why: 'mirrors lead data' },
    { collection: 'parentLogins', doc: 'dad@example.com', data: { familyEmail: 'mom@example.com' }, why: 'which emails can sign in as a family' },
    { collection: 'students', doc: 'ava-lee', data: { name: 'Ava Lee', isActive: true, dob: '2016-04-01' }, why: 'children\'s names; name feeds invoices' }
  ];

  // Readable today, but never client-writable.
  const SERVER_WRITE_ONLY = [
    { collection: 'users', doc: 'sam_tutor', data: { name: 'Sam Tutor', role: 'employee', isActive: true }, attack: { role: 'owner' }, why: 'self-promotion to owner' },
    { collection: 'timeEntries', doc: 'te1', data: { employeeId: 'sam_tutor', totalHours: 2, clockOut: '2026-03-02T16:00:00.000Z' }, attack: { totalHours: 40 }, why: 'fabricated paid hours' },
    { collection: 'deletedTimeEntries', doc: 'te0', data: { reason: 'Duplicate' }, attack: { reason: 'nothing to see' }, why: 'audit trail' },
    { collection: 'tutorAvailability', doc: 'sam_tutor', data: { subjects: ['Math'] }, attack: { subjects: ['Spoofed'] }, why: 'spoofed schedules' },
    { collection: 'settings', doc: 'appSettings', data: { timezone: 'America/New_York', ownerEmail: 'owner@example.com' }, attack: { ownerEmail: 'attacker@example.com' }, why: 'redirect of waiver/lead emails' },
    { collection: 'settings', doc: 'website', data: { hours: 'Mon to Thu 9 to 6' }, attack: { hours: 'Closed forever' }, why: 'what the public website shows; owner-only updateWebsiteContent' },
    { collection: 'rates', doc: 'sam_tutor', data: { tutoringRate: 25 }, attack: { tutoringRate: 1999 }, why: 'bdd039d: pay rates' },
    { collection: 'customerRates', doc: 'ava-lee', data: { rate: 50 }, attack: { rate: 0 }, why: 'bdd039d: customer billing' },
    { collection: 'roomReservations', doc: 'room1_2026-03-02_9', data: { roomId: 'room1', userId: 'sam_tutor' }, attack: { userId: 'someone' }, why: 'bookings go through PIN-checked functions' },
    { collection: 'roomBlockRules', doc: 'r1', data: { roomId: 'room1' }, attack: { roomId: 'room2' }, why: 'owner-only' },
    { collection: 'roomBlockInstances', doc: 'room1_2026-03-02_9', data: { roomId: 'room1' }, attack: { roomId: 'room2' }, why: 'owner-only' }
  ];

  const seedAll = async () => {
    await S.clearDatabase();
    for (const t of [...PRIVATE, ...SERVER_WRITE_ONLY]) await db.doc(`${t.collection}/${t.doc}`).set(t.data);
    await db.doc('sessions/sam_tutor').set({ status: 'signed_out', activeDeviceIdHash: 'abc', sessionVersion: 3, lastSeenAt: '2026-03-02T00:00:00.000Z' });
  };

  const writeAttempts = async (client, { collection, doc, data, attack }) => {
    const docPath = `/${collection}/${encodeURIComponent(doc)}`;
    const field = Object.keys(attack)[0];
    return [
      ['PATCH field', await rest(client, 'PATCH', `${docPath}?updateMask.fieldPaths=${field}`, toFields(attack))],
      ['PATCH whole doc', await rest(client, 'PATCH', docPath, toFields({ ...data, ...attack }))],
      ['CREATE', await rest(client, 'POST', `/${collection}?documentId=attacker1`, toFields({ ...data, ...attack }))],
      ['DELETE', await rest(client, 'DELETE', docPath)],
      ['commit', await rest(client, 'POST', ':commit', {
        writes: [{ update: { name: `${ROOT}/${collection}/${doc}`, ...toFields(attack) }, updateMask: { fieldPaths: [field] } }]
      })]
    ];
  };

  test('private collections (PINs, secrets, leads, waivers, calendar) can be neither read nor written by any client', async () => {
    await seedAll();
    const before = await S.snapshotDb();
    const failures = [];
    for (const client of Object.keys(CLIENTS)) {
      for (const t of PRIVATE) {
        const tag = `${client} / ${t.collection} (${t.why})`;
        const reads = [
          ['GET', await rest(client, 'GET', `/${t.collection}/${encodeURIComponent(t.doc)}`)],
          ['LIST', await rest(client, 'GET', `/${t.collection}?pageSize=5`)],
          ['runQuery', await rest(client, 'POST', ':runQuery', { structuredQuery: { from: [{ collectionId: t.collection }], limit: 5 } })]
        ];
        const attack = { [Object.keys(t.data)[0]]: 'tampered' };
        for (const [verb, res] of [...reads, ...(await writeAttempts(client, { ...t, attack }))]) {
          if (res.status !== 403) failures.push(`${tag} ${verb}: HTTP ${res.status}`);
        }
      }
    }
    assert.deepEqual(failures, []);
    assert.equal(await S.snapshotDb(), before, 'nothing may change');
  });

  test('payroll, accounts, rates, settings and rooms can never be written by a client', async () => {
    await seedAll();
    const before = await S.snapshotDb();
    const failures = [];
    for (const client of Object.keys(CLIENTS)) {
      for (const t of SERVER_WRITE_ONLY) {
        for (const [verb, res] of await writeAttempts(client, t)) {
          if (res.status !== 403) failures.push(`${client} / ${t.collection} (${t.why}) ${verb}: HTTP ${res.status}`);
        }
      }
    }
    assert.deepEqual(failures, []);
    assert.equal(await S.snapshotDb(), before, 'nothing may change');
  });

  test('the website content doc stays readable without signing in (the marketing site reads it)', async () => {
    await seedAll();
    for (const client of Object.keys(CLIENTS)) {
      const res = await rest(client, 'GET', '/settings/website');
      assert.equal(res.status, 200, `${client}: ${res.text}`);
      assert.match(res.text, /Mon to Thu 9 to 6/);
    }
  });

  test('b23b59c: a client cannot activate or hijack a session; only the lastSeenAt heartbeat may change', async () => {
    await seedAll();
    const path = '/sessions/sam_tutor';
    for (const client of Object.keys(CLIENTS)) {
      const attempts = [
        ['activate', await rest(client, 'PATCH', `${path}?updateMask.fieldPaths=status&updateMask.fieldPaths=activeDeviceIdHash`, toFields({ status: 'active', activeDeviceIdHash: 'mine' }))],
        ['status only', await rest(client, 'PATCH', `${path}?updateMask.fieldPaths=status`, toFields({ status: 'active' }))],
        ['plaintext device id', await rest(client, 'PATCH', `${path}?updateMask.fieldPaths=activeDeviceId`, toFields({ activeDeviceId: 'mine' }))],
        ['active entry', await rest(client, 'PATCH', `${path}?updateMask.fieldPaths=activeEntryId`, toFields({ activeEntryId: 'te1' }))],
        ['heartbeat plus status', await rest(client, 'PATCH', `${path}?updateMask.fieldPaths=lastSeenAt&updateMask.fieldPaths=status`, toFields({ lastSeenAt: 'x', status: 'active' }))],
        ['create another', await rest(client, 'POST', '/sessions?documentId=owner1', toFields({ status: 'active', activeDeviceIdHash: 'mine' }))],
        ['delete', await rest(client, 'DELETE', path)]
      ];
      for (const [verb, res] of attempts) assert.equal(res.status, 403, `${client} ${verb}: HTTP ${res.status}`);
    }
    const session = (await db.doc('sessions/sam_tutor').get()).data();
    assert.equal(session.status, 'signed_out');
    assert.equal(session.activeDeviceIdHash, 'abc');

    // The one allowed client write still works, so the kiosk heartbeat keeps running.
    const ok = await rest('unauthenticated', 'PATCH', `${path}?updateMask.fieldPaths=lastSeenAt`, toFields({ lastSeenAt: '2026-03-03T00:00:00.000Z' }));
    assert.equal(ok.status, 200, ok.text.slice(0, 200));
  });

  test('no client can write the waiver badge or the lead-only fields on a student', async () => {
    await seedAll();
    await db.doc('students/ava-lee').set({ name: 'Ava Lee', firstName: 'Ava', lastName: 'Lee', isActive: true, hasSignedWaiver: false });
    for (const client of Object.keys(CLIENTS)) {
      const attempts = [
        ['waiver badge', await rest(client, 'PATCH', '/students/ava-lee?updateMask.fieldPaths=hasSignedWaiver', toFields({ hasSignedWaiver: true }))],
        ['dob', await rest(client, 'PATCH', '/students/ava-lee?updateMask.fieldPaths=dob', toFields({ dob: '2015-01-01' }))],
        ['delete', await rest(client, 'DELETE', '/students/ava-lee')],
        ['create with extra fields', await rest(client, 'POST', '/students?documentId=x', toFields({ name: 'X', isActive: true, hasSignedWaiver: true }))]
      ];
      for (const [verb, res] of attempts) assert.equal(res.status, 403, `${client} ${verb}: HTTP ${res.status}`);
    }
    assert.equal((await db.doc('students/ava-lee').get()).data().hasSignedWaiver, false);
  });
}
