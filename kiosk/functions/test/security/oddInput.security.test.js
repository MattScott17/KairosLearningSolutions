'use strict';

// Every callable, as a signed-in owner, with odd values in every box: nothing,
// huge text, slashes, letters where numbers go, dates that don't exist. Each
// one must be refused with a plain message or handled, never crash. A crash
// reaches the screen as the bare word "internal".
// EMULATOR ONLY, and no outbound calls (see support.js).

const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const { EMULATOR, loadFunctions, seedBase, db } = require('./support');

const source = readFileSync(path.join(__dirname, '../../index.js'), 'utf8');
// name -> the fields it reads from the request
const CALLABLES = [...source.matchAll(/^exports\.(\w+) = (?:onCall|classCallable)\([\s\S]*?^\}?\)+;/gm)].map(([body, name]) => {
  const fields = new Set([...body.matchAll(/request\.data\??\.(\w+)/g)].map((m) => m[1]));
  for (const [, list] of body.matchAll(/const \{([^}]*)\} = request\.data/g)) {
    list.split(',').map((part) => part.split(/[:=]/)[0].trim()).filter(Boolean).forEach((field) => fields.add(field));
  }
  return { name, fields: [...fields] };
});

const LONG = 'x'.repeat(5000);
const ODD = {
  null: null, zero: 0, negative: -1, huge: 1e15, fraction: 1.5, notANumber: NaN, blank: '', spaces: '   ', slash: 'a/b',
  dots: '..', reserved: '__x__', long: LONG, object: { a: 1 }, list: [1, 'a', null], emptyList: [], yes: true,
  html: '<img src=x onerror=alert(1)>', emoji: '👩‍🎓 名前', badDate: '2026-02-30', text: 'hello', word: 'constructor'
};
// Something each field would normally hold, so one odd value at a time gets
// past the checks on the others.
const USUAL = {
  userId: 'emp1', employeeId: 'tutor1', accountId: 'emp1', leadId: 'lead1', studentId: 'student1', eventId: 'event1', roomId: 'room1',
  date: '2099-05-04', startDate: '2099-05-04', endDate: '2099-06-04', startHour: 10, endHour: 11, title: 'Title', name: 'Some Name',
  contactName: 'Pat Parent', contactEmail: 'pat@example.com', contactPhone: '8315550100', studentName: 'Kid Parent', email: 'pat@example.com',
  recurrenceType: 'weekly', recurrenceDays: [1], durationMinutes: 60, scope: 'occurrence', type: 'teaching', newPin: '7777', isTutor: true,
  clockIn: '2026-10-01T15:00:00.000Z', clockOut: '2026-10-01T16:00:00.000Z', reason: 'Because', note: 'Note', tourAt: '2099-05-04T10:00',
  scheduledAt: '2099-05-04T10:00', entryId: 'entry1', rate: 20, subjects: [], weeklyAvailability: {}, token: 'token'
};

if (!EMULATOR) {
  test('odd input (skipped: Firestore emulator not running)', { skip: true }, () => {});
} else {
  const fns = loadFunctions();

  const seed = async () => {
    await seedBase();
    await db.collection('sessions').doc('owner1').set({ status: 'active', activeDeviceIdHash: require('crypto').createHash('sha256').update('d1').digest('hex') });
    await db.collection('students').doc('student1').set({ name: 'Kid Parent', firstName: 'Kid', lastName: 'Parent', isActive: true });
    await db.collection('leads').doc('lead1').set({ contactName: 'Pat Parent', contactEmail: 'pat@example.com', studentName: 'Kid Parent', status: 'new', createdAt: '2026-10-01T15:00:00.000Z' });
    await db.collection('calendarEvents').doc('event1').set({ type: 'freeform', title: 'Event', start: '2099-05-04T17:00:00.000Z', end: '2099-05-04T18:00:00.000Z', visibility: 'company', isCanceled: false, seriesId: null });
    await db.collection('timeEntries').doc('entry1').set({ employeeId: 'emp1', employeeName: 'Front Desk', type: 'teaching', clockIn: '2026-10-01T15:00:00.000Z', clockOut: '2026-10-01T16:00:00.000Z', totalHours: 1, edits: [] });
  };

  let ip = 0;
  const owner = { ownerUserId: 'owner1', userIdForAuth: 'owner1', deviceId: 'd1', adminPin: '4321', pin: '4321' };
  const attempt = async (name, data) => {
    ip += 1;
    try {
      await fns[name].run({ data: { ...owner, ...data }, rawRequest: { ip: `10.88.${Math.floor(ip / 250)}.${ip % 250}`, headers: {} } });
      return null;
    } catch (error) {
      // A refusal is an HttpsError with a real code. Anything else is a crash.
      return error?.httpErrorCode && error.code !== 'internal' ? null : error;
    }
  };

  for (const { name, fields } of CALLABLES) {
    test(`${name} copes with odd input`, async () => {
      await seed();
      const crashes = [];
      const usual = Object.fromEntries(fields.filter((f) => f in USUAL).map((f) => [f, USUAL[f]]));
      const tryOne = async (label, data) => {
        const error = await attempt(name, data);
        if (error) crashes.push(`${label}: ${String(error.message).slice(0, 110)}`);
      };
      const boxes = fields.filter((f) => !(f in owner));
      const tries = [['usual', usual]];
      for (const [label, value] of Object.entries(ODD)) {
        tries.push([`all ${label}`, Object.fromEntries(boxes.map((f) => [f, value]))]);
        for (const field of boxes) tries.push([`${field} ${label}`, { ...usual, [field]: value }]);
      }
      for (let i = 0; i < tries.length; i += 12) await Promise.all(tries.slice(i, i + 12).map((args) => tryOne(...args)));
      assert.deepEqual(crashes.sort(), []);
    });
  }
}
