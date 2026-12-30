// The weekly tutoring bill against hand-worked amounts. No Firebase.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { billingWeek, sessionCents, tutoringBill } from '../functions/shared/tutoring-bill.mjs';

const entry = (studentId, billedHours, extra = {}) => ({
  studentId, studentName: studentId, employeeName: 'Tutor', type: 'tutoring',
  clockIn: '2026-12-21T18:00:00.000Z', clockOut: '2026-12-21T22:00:00.000Z',
  totalHours: 3.98, billedHours, ...extra
});

test('a session on an exact half cent rounds up', () => {
  assert.equal(sessionCents(1001, 0.5), 501); // $5.005
  assert.equal(sessionCents(1001, 3.5), 3504); // $35.035
  assert.equal(sessionCents(4500, 1.25), 5625);
});

test('every price from $10 to $150 matches whole number math, for each quarter hour up to 12', () => {
  for (let cents = 1000; cents <= 15000; cents += 1) {
    for (let quarters = 1; quarters <= 48; quarters += 1) {
      const exact = Number((BigInt(cents) * BigInt(quarters) * 2n + 4n) / 8n);
      if (sessionCents(cents, quarters / 4) !== exact) assert.fail(`${cents} cents x ${quarters} quarters`);
    }
  }
});

test('totals are the sum of the lines, on billed hours and not pay hours', () => {
  const bill = tutoringBill(
    [entry('odd', 0.5), entry('odd', 3.5), entry('free', 1), entry('unset', 1), entry('email', 2)],
    { odd: { rate: 10.01 }, free: { rate: 0 }, email: { rate: null, parentEmail: 'a@example.com' } }
  );
  assert.deepEqual(bill.students.map(({ id, hours, rateCents, cents }) => [id, hours, rateCents, cents]), [
    ['odd', 4, 1001, 4005], ['free', 1, 0, 0], ['unset', 1, null, 0], ['email', 2, null, 0]
  ]);
  assert.deepEqual([bill.hours, bill.cents], [8, 4005]);
});

test('open sessions, teaching, no student and 0 billed hours are left out; older entries use their one number', () => {
  const bill = tutoringBill([
    entry('a', 1, { clockOut: null }), entry('a', 1, { type: 'teaching' }), entry(null, 1), entry('a', 0),
    entry('old', undefined, { totalHours: 1.75 })
  ], { old: { rate: 40 } });
  assert.deepEqual(bill.students.map((s) => [s.id, s.hours, s.cents]), [['old', 1.75, 7000]]);
});

test('a week is Monday to Sunday in Salinas, whatever the clocks do', () => {
  // Sunday 11:30 PM in Salinas is already Monday in UTC.
  const week = billingWeek('2026-12-28T07:30:00Z', 'America/Los_Angeles');
  assert.deepEqual([week.id, week.lastDay], ['2026-12-21', '2026-12-27']);
  assert.equal(week.start.toISOString(), '2026-12-21T08:00:00.000Z');
  assert.equal(week.end.toISOString(), '2026-12-28T08:00:00.000Z');
  assert.equal(billingWeek('2026-12-28T07:30:00Z', 'America/Los_Angeles', 1).id, '2026-12-14');
  // The week the clocks go back is an hour longer.
  const fall = billingWeek('2026-10-28T12:00:00Z', 'America/Los_Angeles');
  assert.equal((fall.end - fall.start) / 3600000, 169);
});
