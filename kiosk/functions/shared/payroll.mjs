// Hours and pay totals. Every screen, email, PDF and CSV gets them from here.

const FIELD = { tutoring: 'tutoringHours', admin: 'adminHours' };
const hoursField = (type) => FIELD[type] || 'teachingHours';

// Added up in whole hundredths, so 0.1 + 0.2 stays 0.30.
const hundredths = (hours) => Math.round((hours || 0) * 100);

export const summarizeHours = (entries) => {
  const sum = { totalHours: 0, tutoringHours: 0, teachingHours: 0, adminHours: 0 };
  for (const entry of entries) {
    const hours = hundredths(entry.totalHours);
    sum.totalHours += hours;
    sum[hoursField(entry.type)] += hours;
  }
  for (const key of Object.keys(sum)) sum[key] /= 100;
  return { ...sum, sessions: entries.length };
};

// One row per person, in the order they first appear.
export const summarizeByEmployee = (entries) => {
  const people = new Map();
  for (const entry of entries) {
    if (!people.has(entry.employeeId)) people.set(entry.employeeId, []);
    people.get(entry.employeeId).push(entry);
  }
  return [...people].map(([employeeId, own]) => ({
    employeeId,
    name: own[0].employeeName,
    ...summarizeHours(own),
    entries: own,
    editCount: own.reduce((count, entry) => count + (entry.edits?.length || 0), 0),
    needsReview: own.some((entry) => entry.isAutoClockOut)
  }));
};

const rateCents = (rate) => Math.max(0, Math.round((Number(rate) || 0) * 100));

// Pay before taxes, in cents. Worked out in whole numbers and rounded once at
// the end, so an exact half cent rounds up. No overtime.
export const estimatedPayCents = (hours, rates) => Math.round((
  hundredths(hours.tutoringHours) * rateCents(rates?.tutoringRate)
  + hundredths(hours.teachingHours) * rateCents(rates?.teachingRate)
  + hundredths(hours.adminHours) * rateCents(rates?.adminRate)
) / 100);
