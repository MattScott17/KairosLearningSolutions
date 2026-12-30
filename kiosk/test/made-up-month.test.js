// A whole made-up month, March 2027 in Salinas, worked out by hand and then
// compared with what the kiosk says: every shift, every pay period, every
// weekly tutoring bill, the classes, and the totals tying together. The clocks
// go forward on Sunday the 14th. Never change an answer here to match the code
// without redoing the sum by hand.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { DateTime } from 'luxon';
import { entryHours } from '../functions/shared/hours.mjs';
import { payPeriodAt } from '../functions/shared/pay-period.mjs';
import { estimatedPayCents, summarizeByEmployee, summarizeHours } from '../functions/shared/payroll.mjs';
import { billingWeek, tutoringBill } from '../functions/shared/tutoring-bill.mjs';

const { getDueLines } = createRequire(import.meta.url)('../functions/classBilling.js');

const zone = 'America/Los_Angeles';
const settings = { timezone: zone, payPeriodStartDate: '2025-01-26', payPeriodLengthDays: 14 };
const PAY = {
  Ana: { tutoringRate: 22.5, teachingRate: 24.7, adminRate: 18.25 },
  Ben: { tutoringRate: 20, teachingRate: 25, adminRate: 17 }
};
const CHARGE = { Maya: { rate: 45 }, Leo: { rate: 52.5 } };

// who, work, student, day, in, out, paid hours, billed hours
const SHIFTS = [
  ['Ana', 'tutoring', 'Maya', '2027-03-02', '15:00:00', '16:20:00', 1.33, 1.25], // 80 min
  ['Ana', 'tutoring', 'Leo', '2027-03-04', '16:00:00', '16:50:00', 0.83, 0.75], // 50 min
  ['Ana', 'teaching', null, '2027-03-06', '09:00:00', '11:10:00', 2.17, null], // 130 min
  ['Ben', 'tutoring', 'Leo', '2027-03-07', '10:00:00', '11:00:00', 1, 1], // a Sunday: new pay period, same billing week
  ['Ana', 'tutoring', 'Maya', '2027-03-09', '15:00:00', '16:14:59', 1.25, 1], // a second short of 1 h 15
  ['Ben', 'admin', null, '2027-03-10', '09:00:00', '12:35:00', 3.58, null], // 215 min
  ['Ana', 'teaching', null, '2027-03-14', '01:30:00', '03:30:00', 1, null], // clocks skip 2 AM: 1 real hour
  ['Ben', 'tutoring', 'Maya', '2027-03-15', '15:00:00', '15:40:00', 0.67, 0.5], // 40 min
  ['Ben', 'tutoring', 'Leo', '2027-03-17', '16:00:00', '17:55:00', 1.92, 1.75], // 115 min
  ['Ana', 'admin', null, '2027-03-20', '13:00:00', '13:25:00', 0.42, null], // 25 min
  ['Ana', 'tutoring', 'Leo', '2027-03-21', '10:00:00', '10:30:00', 0.5, 0.5], // a Sunday again
  ['Ana', 'tutoring', 'Maya', '2027-03-30', '15:00:00', '16:05:00', 1.08, 1], // 65 min
  ['Ben', 'teaching', null, '2027-03-31', '08:00:00', '15:50:00', 7.83, null] // 470 min
];
const at = (day, time) => DateTime.fromISO(`${day}T${time}`, { zone }).toUTC().toISO();
const entries = SHIFTS.map(([who, type, student, day, start, end]) => ({
  employeeId: who, employeeName: who, type, studentId: student, studentName: student,
  clockIn: at(day, start), clockOut: at(day, end), ...entryHours(at(day, start), at(day, end), type)
}));

test('every shift has the right paid and billed hours', () => {
  SHIFTS.forEach(([who, type, , day, , , paid, billed], i) => {
    assert.deepEqual([entries[i].totalHours, entries[i].billedHours], [paid, billed], `${who} ${type} ${day}`);
  });
});

test('each pay period: hours by kind of work and pay', () => {
  const periods = {};
  for (const entry of entries) (periods[payPeriodAt(entry.clockIn, settings).id] ||= []).push(entry);
  const found = Object.fromEntries(Object.entries(periods).map(([id, own]) => [id, summarizeByEmployee(own).map((p) => [
    p.name, p.tutoringHours, p.teachingHours, p.adminHours, p.totalHours, estimatedPayCents(p, PAY[p.name])
  ])]));
  assert.deepEqual(found, {
    // 2.16 x 22.50 = 48.60, 2.17 x 24.70 = 53.599
    '2027-02-21': [['Ana', 2.16, 2.17, 0, 4.33, 10220]],
    // Ben: 3.59 x 20 = 71.80, 3.58 x 17 = 60.86. Ana: 28.125 + 24.70 + 7.665 = 60.49
    '2027-03-07': [['Ben', 3.59, 0, 3.58, 7.17, 13266], ['Ana', 1.25, 1, 0.42, 2.67, 6049]],
    // Ana: 1.58 x 22.50. Ben: 7.83 x 25
    '2027-03-21': [['Ana', 1.58, 0, 0, 1.58, 3555], ['Ben', 0, 7.83, 0, 7.83, 19575]]
  });
});

test('each weekly tutoring bill, line by line', () => {
  const weeks = {};
  for (const entry of entries) (weeks[billingWeek(entry.clockIn, zone).id] ||= []).push(entry);
  const found = Object.fromEntries(Object.entries(weeks).map(([id, own]) => {
    const bill = tutoringBill(own, CHARGE);
    return [id, { cents: bill.cents, hours: bill.hours, lines: bill.students.map((s) => [s.name, s.cents, s.sessions.map((x) => x.cents)]) }];
  }));
  assert.deepEqual(found, {
    // Leo: 0.75 x 52.50 = 39.375, then 52.50 on Sunday
    '2027-03-01': { cents: 14813, hours: 3, lines: [['Maya', 5625, [5625]], ['Leo', 9188, [3938, 5250]]] },
    '2027-03-08': { cents: 4500, hours: 1, lines: [['Maya', 4500, [4500]]] },
    // Leo: 1.75 x 52.50 = 91.875, then 26.25 on Sunday
    '2027-03-15': { cents: 14063, hours: 2.75, lines: [['Maya', 2250, [2250]], ['Leo', 11813, [9188, 2625]]] },
    '2027-03-29': { cents: 4500, hours: 1, lines: [['Maya', 4500, [4500]]] }
  });
});

test('the month ties together: nothing is dropped between periods or weeks, or counted twice', () => {
  assert.equal(summarizeHours(entries).totalHours, 23.58);
  assert.equal(10220 + 13266 + 6049 + 3555 + 19575, 52665); // $526.65 paid
  const whole = tutoringBill(entries, CHARGE);
  assert.deepEqual([whole.hours, whole.cents], [7.75, 37876]); // $378.76 billed
  assert.equal(14813 + 4500 + 14063 + 4500, 37876);
});

test('the classes that month', () => {
  const enrollment = { id: 'e', classId: 'c', studentName: 'Maya', status: 'active', billingEnabled: true, startDate: '2027-03-01', droppedOn: null };
  const cls = { name: 'Class', cancelledDates: [], capacity: 10, seatsTaken: 1 };
  const amounts = (more) => getDueLines({ cls: { ...cls, ...more }, enrollment, todayStr: '2027-04-01' }).map((line) => line.amountCents);

  // $200 a month, Tuesdays and Thursdays, starting March 9: 7 of March's 9
  // class days, so 200 x 7 / 9 = 155.556. It stops before April.
  assert.deepEqual(amounts({
    schedule: { weekdays: [2, 4], startTime: '15:30', endTime: '16:30' }, startDate: '2027-03-09', endDate: '2027-03-30',
    pricing: { model: 'monthly', amountCents: 20000 }, billing: { frequency: 'monthly', timing: 'advance' }
  }), [15556]);

  // $30 a class, five Wednesdays with the 17th canceled.
  assert.deepEqual(amounts({
    schedule: { weekdays: [3], startTime: '10:00', endTime: '11:00' }, startDate: '2027-03-03', endDate: '2027-03-31', cancelledDates: ['2027-03-17'],
    pricing: { model: 'per_session', amountCents: 3000 }, billing: { frequency: 'weekly', timing: 'advance' }
  }), [3000, 3000, 3000, 3000]);
});
