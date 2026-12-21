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

// Prices, grouped the way the website shows them. Keys match
// functions/websiteContent.js PRICE_FIELDS.
export const PRICE_GROUPS = [
  { title: 'Private tutoring', fields: [
    { key: 'tutoringHourlyLow', label: 'Lowest hourly rate' },
    { key: 'tutoringHourlyHigh', label: 'Highest hourly rate' },
    { key: 'tutoringWeeklyMonthly', label: 'One session a week, per month' }
  ] },
  { title: 'APEX', fields: [
    { key: 'apexMonthly', label: 'Full program, per month' },
    { key: 'apexAnnual', label: 'Full program, per year' },
    { key: 'apexAcademics', label: 'Academics only, per month' },
    { key: 'apexWorkshops', label: 'Workshops only, per month' }
  ] },
  { title: 'Early Learners', fields: [
    { key: 'earlyLearnersCore', label: 'Core program, per month' },
    { key: 'earlyLearnersMonday', label: 'Monday enrichment, per month' }
  ] },
  { title: 'Registration fees', fields: [
    { key: 'registrationNew', label: 'New Homeschool Support or APEX student, per year' },
    { key: 'registrationReturning', label: 'Returning Homeschool Support or APEX student, per year' },
    { key: 'registrationEnrichment', label: 'Tutoring or enrichment, per semester' }
  ] }
];
export const HOMESCHOOL_LEVELS = ['A', 'B', 'C', 'D'];
export const HOMESCHOOL_HOURS = [24, 32, 48, 64, 80, 100];

// In dollars. What the website shows until the owner saves prices here.
// Keep in step with the site's fallback (lib/prices.ts defaultPrices).
export const DEFAULT_PRICES = {
  tutoringHourlyLow: 70,
  tutoringHourlyHigh: 120,
  tutoringWeeklyMonthly: 360,
  apexMonthly: 1800,
  apexAnnual: 18000,
  apexAcademics: 1450,
  apexWorkshops: 650,
  earlyLearnersCore: 600,
  earlyLearnersMonday: 250,
  registrationNew: 150,
  registrationReturning: 75,
  registrationEnrichment: 75,
  homeschool: {
    A: [528, 690, 999, 1280, 1599, 1899],
    B: [816, 1050, 1399, 1728, 1999, 2550],
    C: [1320, 1760, 2400, 2990, 3680, 4500],
    D: [1968, 2560, 3800, 4990, 6160, 7600]
  }
};

const centsToDollars = (cents) => (cents % 100 === 0 ? String(cents / 100) : (cents / 100).toFixed(2));

/** Saved prices (stored in cents) as dollar strings for the form. */
const pricesForForm = (saved) => {
  const out = {};
  for (const [key, value] of Object.entries(saved)) {
    if (key === 'homeschool') continue;
    out[key] = centsToDollars(value);
  }
  out.homeschool = Object.fromEntries(HOMESCHOOL_LEVELS.map((level) => [level, (saved.homeschool?.[level] || []).map(centsToDollars)]));
  return out;
};

const defaultPricesForForm = () => ({
  ...Object.fromEntries(Object.entries(DEFAULT_PRICES).filter(([k]) => k !== 'homeschool').map(([k, v]) => [k, String(v)])),
  homeschool: Object.fromEntries(HOMESCHOOL_LEVELS.map((level) => [level, DEFAULT_PRICES.homeschool[level].map(String)]))
});

// Summer programs on the website's /summer page. With none, the site shows its
// own "details coming soon" page. Limits match functions/websiteContent.js.
export const MAX_SUMMER_PROGRAMS = 6;
export const EMPTY_SUMMER_PROGRAM = { title: '', dates: '', description: '', times: [], prices: [], note: '' };
export const defaultSummer = (today = new Date()) => ({
  // After August, plan for next summer.
  year: today.getMonth() >= 8 ? today.getFullYear() + 1 : today.getFullYear(),
  intro: '',
  programs: []
});

/**
 * { hours, hoursSaved, calendar, calendarSaved, prices, pricesSaved, summer }. A section that was never
 * saved comes back as the website's built-in version, flagged unsaved.
 */
export const getWebsiteContent = async () => {
  const snap = await getDoc(doc(db, 'settings', 'website'));
  const data = snap.exists() ? snap.data() : {};
  const hoursSaved = Array.isArray(data.hours) && data.hours.length === 7;
  const calendarSaved = Boolean(data.calendar && Array.isArray(data.calendar.events));
  // Prices come back from the server in cents; the form works in dollars.
  return {
    hours: hoursSaved ? data.hours : DEFAULT_HOURS,
    hoursSaved,
    calendar: calendarSaved ? data.calendar : DEFAULT_CALENDAR,
    calendarSaved,
    prices: data.prices ? pricesForForm(data.prices) : defaultPricesForForm(),
    pricesSaved: Boolean(data.prices),
    summer: data.summer && Array.isArray(data.summer.programs) ? data.summer : defaultSummer()
  };
};

export const updateWebsiteContent = async (content, currentUser) => {
  await updateWebsiteContentCallable({ content, ...ownerAuthArgs(currentUser) });
};
