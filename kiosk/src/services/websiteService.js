import { db, functions } from '../firebase/config';
import { doc, getDoc } from 'firebase/firestore';
import { httpsCallable } from 'firebase/functions';
import { ownerAuthArgs } from './authService';

// What the public website shows from the kiosk (Admin > Website). Stored on
// settings/website, which the marketing site reads. Client-read-only: saves
// go through the owner-gated updateWebsiteContent callable, which validates
// everything (functions/websiteContent.js).

const updateWebsiteContentCallable = httpsCallable(functions, 'updateWebsiteContent');

export const WEEK_DAYS = [
  { day: 'mon', name: 'Monday' },
  { day: 'tue', name: 'Tuesday' },
  { day: 'wed', name: 'Wednesday' },
  { day: 'thu', name: 'Thursday' },
  { day: 'fri', name: 'Friday' },
  { day: 'sat', name: 'Saturday' },
  { day: 'sun', name: 'Sunday' }
];

// What the website shows until the owner saves hours here. Keep in step
// with the site's fallback (lib/site.ts hours).
export const DEFAULT_HOURS = WEEK_DAYS.map(({ day }) => (
  ['mon', 'tue', 'wed', 'thu'].includes(day)
    ? { day, status: 'open', opens: '09:00', closes: '18:00' }
    : { day, status: day === 'fri' ? 'appointment' : 'closed', opens: null, closes: null }
));

export const CALENDAR_KINDS = [
  { value: 'first', label: 'First day' },
  { value: 'holiday', label: 'Holiday (closed)' },
  { value: 'break', label: 'Break' },
  { value: 'last', label: 'Last day of school' },
  { value: 'program', label: 'Special programming' }
];

// The calendar the website shows until the owner saves one here. Keep in
// step with the site's fallback (lib/calendar.ts defaultCalendar).
export const DEFAULT_CALENDAR = {
  label: '2026 to 2027',
  firstMonth: '2026-08',
  events: [
    { start: '2026-08-05', end: null, label: 'First day of APEX and homeschool', kind: 'first' },
    { start: '2026-08-05', end: '2026-08-31', label: 'Special August programming', kind: 'program' },
    { start: '2026-09-01', end: null, label: 'First day of classes', kind: 'first' },
    { start: '2026-09-07', end: null, label: 'Labor Day', kind: 'holiday' },
    { start: '2026-10-12', end: null, label: 'National holiday', kind: 'holiday' },
    { start: '2026-11-11', end: null, label: 'Veterans Day', kind: 'holiday' },
    { start: '2026-11-23', end: '2026-11-27', label: 'Thanksgiving break', kind: 'holiday' },
    { start: '2026-12-18', end: '2027-01-04', label: 'Winter break', kind: 'break' },
    { start: '2027-01-18', end: null, label: 'Martin Luther King Jr. Day', kind: 'holiday' },
    { start: '2027-02-15', end: null, label: "Presidents' Day", kind: 'holiday' },
    { start: '2027-03-22', end: '2027-03-26', label: 'Spring break', kind: 'break' },
    { start: '2027-03-29', end: null, label: 'Easter Monday', kind: 'holiday' },
    { start: '2027-05-27', end: null, label: 'Last day of school', kind: 'last' },
    { start: '2027-05-31', end: null, label: 'Memorial Day', kind: 'holiday' },
    { start: '2027-07-19', end: '2027-07-30', label: 'Back-to-school bootcamp', kind: 'program' }
  ]
};

/**
 * { hours, hoursSaved, calendar, calendarSaved }. A section that was never
 * saved comes back as the website's built-in version, flagged unsaved.
 */
export const getWebsiteContent = async () => {
  const snap = await getDoc(doc(db, 'settings', 'website'));
  const data = snap.exists() ? snap.data() : {};
  const hoursSaved = Array.isArray(data.hours) && data.hours.length === 7;
  const calendarSaved = Boolean(data.calendar && Array.isArray(data.calendar.events));
  return {
    hours: hoursSaved ? data.hours : DEFAULT_HOURS,
    hoursSaved,
    calendar: calendarSaved ? data.calendar : DEFAULT_CALENDAR,
    calendarSaved
  };
};

export const updateWebsiteContent = async (content, currentUser) => {
  await updateWebsiteContentCallable({ content, ...ownerAuthArgs(currentUser) });
};
