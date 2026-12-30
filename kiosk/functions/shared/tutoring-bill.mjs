// The weekly tutoring bill: which sessions count, their hours and their price.
// The screen, email, PDF and CSV all print what this returns.
import { DateTime } from 'luxon';
import { businessZone } from './time-zone.mjs';
import { billedHoursOf, isFinished } from './hours.mjs';
import { sumCents } from './money.mjs';

const hundredths = (hours) => Math.round(hours * 100);

// Monday to Sunday in the business time zone. `end` is the next Monday's
// midnight, `lastDay` is Sunday. `weeksAgo` 0 is the week `at` falls in.
export const billingWeek = (at, zone, weeksAgo = 0) => {
  const start = DateTime.fromJSDate(new Date(at), { zone: businessZone(zone) })
    .startOf('week').minus({ weeks: weeksAgo });
  const end = start.plus({ weeks: 1 });
  return {
    id: start.toISODate(),
    start: start.toJSDate(),
    end: end.toJSDate(),
    lastDay: end.minus({ days: 1 }).toISODate()
  };
};

// Cents an hour, or null when nobody has set a rate. $0 is a real rate: free.
export const customerRateCents = (saved) => (
  saved?.rate === null || saved?.rate === undefined ? null : Math.round(Number(saved.rate) * 100)
);

// Whole numbers all the way, rounded once, so an exact half cent rounds up.
export const sessionCents = (rateCents, hours) => (
  Math.floor((rateCents * hundredths(hours) + 50) / 100)
);

// { students: [{ sessions, hours, rateCents, cents, … }], hours, cents }.
// A total is always the sum of the lines above it.
export const tutoringBill = (entries, customerRates) => {
  const byStudent = new Map();
  for (const entry of entries) {
    const hours = billedHoursOf(entry);
    if (!entry.studentId || !isFinished(entry) || hours <= 0) continue;

    if (!byStudent.has(entry.studentId)) {
      const saved = customerRates[entry.studentId];
      byStudent.set(entry.studentId, {
        id: entry.studentId,
        name: entry.studentName,
        parentEmail: saved?.parentEmail || '',
        rateCents: customerRateCents(saved),
        sessions: []
      });
    }
    const student = byStudent.get(entry.studentId);
    student.sessions.push({
      at: entry.clockIn,
      tutor: entry.employeeName,
      hours,
      cents: sessionCents(student.rateCents ?? 0, hours),
      notes: entry.notes || ''
    });
  }

  const total = (rows) => ({
    hours: rows.reduce((sum, row) => sum + hundredths(row.hours), 0) / 100,
    cents: sumCents(rows.map((row) => row.cents))
  });
  const students = [...byStudent.values()].map((student) => ({ ...student, ...total(student.sessions) }));
  return { students, ...total(students) };
};
