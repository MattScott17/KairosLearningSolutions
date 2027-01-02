'use strict';

// Public website content the owner edits in the kiosk (Admin > Website) and
// the marketing site reads. Lives on the settings/website doc, which is
// publicly readable (firestore.rules settings/{id}) because everything on it
// is already public on the website. Writes go only through the owner-gated
// updateWebsiteContent callable, which runs everything through here.
//
// Pure: no Firestore, so the rules are unit tested on their own.

const { WEEKDAYS } = require('./shared/weekdays.mjs');

const WEBSITE_DOC = 'website';

// Monday first, the order the site shows them in.
const DAYS = WEEKDAYS.map((day) => day.key);
const DAY_NAMES = Object.fromEntries(WEEKDAYS.map((day) => [day.key, day.long]));
// open: opens/closes times. appointment: "By appointment". closed: "Closed".
const STATUSES = ['open', 'appointment', 'closed'];
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

class WebsiteContentError extends Error {
  constructor(message, fields = {}) {
    super(message);
    this.name = 'WebsiteContentError';
    this.fields = fields;
  }
}

/**
 * Seven days, Monday to Sunday, each { day, status, opens, closes }. Times are
 * 24-hour "HH:mm" and only kept for open days. Throws WebsiteContentError
 * with a per-day message for the first problem on each day.
 */
const validateHours = (input) => {
  if (!Array.isArray(input) || input.length !== DAYS.length) {
    throw new WebsiteContentError('Hours need all seven days, Monday to Sunday.');
  }
  const fields = {};
  const hours = DAYS.map((day, index) => {
    const raw = input[index];
    if (!raw || typeof raw !== 'object' || raw.day !== day) {
      fields[day] = `${DAY_NAMES[day]} is missing or out of order.`;
      return null;
    }
    const status = raw.status;
    if (!STATUSES.includes(status)) {
      fields[day] = `Choose open, by appointment or closed for ${DAY_NAMES[day]}.`;
      return null;
    }
    if (status !== 'open') return { day, status, opens: null, closes: null };
    const opens = String(raw.opens || '').trim();
    const closes = String(raw.closes || '').trim();
    if (!TIME.test(opens) || !TIME.test(closes)) {
      fields[day] = `Enter an opening and closing time for ${DAY_NAMES[day]}.`;
      return null;
    }
    if (closes <= opens) {
      fields[day] = `${DAY_NAMES[day]} has to close after it opens.`;
      return null;
    }
    return { day, status, opens, closes };
  });
  if (Object.keys(fields).length > 0) {
    throw new WebsiteContentError('Check the hours.', fields);
  }
  return hours;
};

// The public school calendar (website contact page, APEX "breaks" answer).
// Kinds match the site's colors: first day, last day, holiday, break, and
// special programming (August programming, bootcamp).
const CALENDAR_KINDS = ['first', 'last', 'holiday', 'break', 'program'];
const MAX_CALENDAR_EVENTS = 60;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;

const isRealDate = (value) => {
  if (!DATE.test(value)) return false;
  const [y, m, d] = value.split('-').map(Number);
  const date = new Date(Date.UTC(y, m - 1, d));
  return date.getUTCFullYear() === y && date.getUTCMonth() === m - 1 && date.getUTCDate() === d;
};

/**
 * { label: "2026 to 2027", firstMonth: "2026-08", events: [{ start, end, label, kind }] }.
 * The site shows twelve months from firstMonth. end is null for a single day.
 * Events come back sorted by start date. Field errors are keyed "label",
 * "firstMonth" and "events.<index>" (the index as sent).
 */
const validateCalendar = (input) => {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new WebsiteContentError('The school calendar is missing.');
  }
  const fields = {};
  const label = String(input.label || '').trim();
  if (!label || label.length > 40) fields.label = 'Name the school year, like "2026 to 2027".';
  const firstMonth = String(input.firstMonth || '').trim();
  if (!MONTH.test(firstMonth)) fields.firstMonth = 'Choose the first month to show.';
  if (!Array.isArray(input.events)) {
    throw new WebsiteContentError('The school calendar needs a list of dates.', fields);
  }
  if (input.events.length > MAX_CALENDAR_EVENTS) {
    throw new WebsiteContentError(`The school calendar can hold up to ${MAX_CALENDAR_EVENTS} dates.`);
  }
  const events = input.events.map((raw, index) => {
    const key = `events.${index}`;
    const row = raw && typeof raw === 'object' ? raw : {};
    const start = String(row.start || '').trim();
    const end = row.end === null || row.end === undefined || String(row.end).trim() === '' ? null : String(row.end).trim();
    const eventLabel = String(row.label || '').trim();
    if (!eventLabel || eventLabel.length > 80) fields[key] = 'Give this date a name (up to 80 characters).';
    else if (!isRealDate(start)) fields[key] = `Pick a date for "${eventLabel}".`;
    else if (end !== null && (!isRealDate(end) || end < start)) fields[key] = `"${eventLabel}" has to end on or after it starts.`;
    else if (!CALENDAR_KINDS.includes(row.kind)) fields[key] = `Choose a type for "${eventLabel}".`;
    return { start, end: end === start ? null : end, label: eventLabel, kind: row.kind };
  });
  if (Object.keys(fields).length > 0) {
    throw new WebsiteContentError('Check the school calendar.', fields);
  }
  events.sort((a, b) => (a.start === b.start ? a.label.localeCompare(b.label) : (a.start < b.start ? -1 : 1)));
  return { label, firstMonth, events };
};

// Program prices on the website, in whole dollars or dollars and cents.
// A fixed set of named prices (no free text), so an edit can never break a
// page layout. Stored as cents. Homeschool Support is a table: four levels
// (A to D) by six monthly hour packages.
const PRICE_FIELDS = {
  tutoringHourlyLow: 'Tutoring, lowest hourly rate',
  tutoringHourlyHigh: 'Tutoring, highest hourly rate',
  tutoringWeeklyMonthly: 'Tutoring, one session a week (monthly)',
  apexMonthly: 'APEX full program (monthly)',
  apexAnnual: 'APEX full program (yearly)',
  apexAcademics: 'APEX academics only (monthly)',
  apexWorkshops: 'APEX workshops only (monthly)',
  earlyLearnersCore: 'Early Learners core program (monthly)',
  earlyLearnersMonday: 'Early Learners Monday enrichment (monthly)',
  registrationNew: 'Registration fee, new Homeschool Support or APEX student (yearly)',
  registrationReturning: 'Registration fee, returning Homeschool Support or APEX student (yearly)',
  registrationEnrichment: 'Registration fee, tutoring or enrichment (per semester)'
};
const HOMESCHOOL_LEVELS = ['A', 'B', 'C', 'D'];
const HOMESCHOOL_HOURS = [24, 32, 48, 64, 80, 100];
const MAX_PRICE_CENTS = 100000 * 100;

/** "1,800" / "1800.5" / 1800 -> 180000 cents, or null if it isn't a price. */
const toCents = (value) => {
  const text = String(value ?? '').trim().replace(/^\$/, '').replace(/,/g, '');
  if (!/^\d+(\.\d{1,2})?$/.test(text)) return null;
  const cents = Math.round(Number(text) * 100);
  return cents > 0 && cents <= MAX_PRICE_CENTS ? cents : null;
};

/**
 * Every price, all at once: { tutoringHourlyLow: "70", ..., homeschool: { A: [6 prices], ... } }.
 * Returns the same shape in cents. Field errors are keyed by price name, or
 * "homeschool.A.0" for a table cell.
 */
const validatePrices = (input) => {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new WebsiteContentError('The prices are missing.');
  }
  const fields = {};
  const prices = {};
  for (const [key, name] of Object.entries(PRICE_FIELDS)) {
    const cents = toCents(input[key]);
    if (cents === null) fields[key] = `Enter a price for ${name}, like 75 or 75.00.`;
    prices[key] = cents;
  }
  const table = input.homeschool && typeof input.homeschool === 'object' ? input.homeschool : {};
  prices.homeschool = {};
  for (const level of HOMESCHOOL_LEVELS) {
    const row = Array.isArray(table[level]) ? table[level] : [];
    prices.homeschool[level] = HOMESCHOOL_HOURS.map((hours, i) => {
      const cents = toCents(row[i]);
      if (cents === null) fields[`homeschool.${level}.${i}`] = `Enter a price for Level ${level}, ${hours} hours.`;
      return cents;
    });
  }
  if (!fields.tutoringHourlyLow && !fields.tutoringHourlyHigh && prices.tutoringHourlyHigh < prices.tutoringHourlyLow) {
    fields.tutoringHourlyHigh = 'The highest tutoring rate can\'t be below the lowest.';
  }
  if (Object.keys(fields).length > 0) {
    throw new WebsiteContentError('Check the prices.', fields);
  }
  return prices;
};

// Summer programs on the website's /summer page. Free text (the camps differ
// every year), but short and with a fixed shape: a name, dates, a sentence or
// two, and label/value rows for times and prices. No programs means the site
// shows its own "details coming soon" page.
const MAX_SUMMER_PROGRAMS = 6;
const MAX_SUMMER_ROWS = 12;

const text = (value, max) => {
  const t = String(value ?? '').trim();
  return t.length <= max ? t : null;
};

/** Label/value rows: fully blank rows are dropped; returns null if any row is half filled or too long. */
const summerRows = (rows) => {
  if (rows === undefined || rows === null) return [];
  if (!Array.isArray(rows) || rows.length > MAX_SUMMER_ROWS) return null;
  const kept = [];
  for (const raw of rows) {
    const label = text(raw?.label, 60);
    const value = text(raw?.value, 60);
    if (label === null || value === null) return null;
    if (!label && !value) continue;
    if (!label || !value) return null;
    kept.push({ label, value });
  }
  return kept;
};

/**
 * { year, intro, programs: [{ title, dates, description, times, prices, note }] }.
 * Field errors: "year", "intro", and "programs.<index>" (first problem per program).
 */
const validateSummer = (input) => {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new WebsiteContentError('The summer programs are missing.');
  }
  const fields = {};
  const year = Number(input.year);
  if (!Number.isInteger(year) || year < 2024 || year > 2100) fields.year = 'Enter the summer\'s year, like 2027.';
  const intro = text(input.intro, 400);
  if (intro === null) fields.intro = 'Keep the intro under 400 characters.';
  if (!Array.isArray(input.programs)) {
    throw new WebsiteContentError('The summer programs need a list.', fields);
  }
  if (input.programs.length > MAX_SUMMER_PROGRAMS) {
    throw new WebsiteContentError(`The summer page can show up to ${MAX_SUMMER_PROGRAMS} programs.`);
  }
  const programs = input.programs.map((raw, index) => {
    const key = `programs.${index}`;
    const row = raw && typeof raw === 'object' ? raw : {};
    const title = text(row.title, 80);
    const dates = text(row.dates, 120);
    const description = text(row.description, 600);
    const note = text(row.note, 300);
    const times = summerRows(row.times);
    const prices = summerRows(row.prices);
    const name = title ? `"${title}"` : 'This program';
    if (!title) fields[key] = 'Give this program a name (up to 80 characters).';
    else if (!dates) fields[key] = `Add the dates for ${name} (up to 120 characters).`;
    else if (description === null) fields[key] = `Keep the description for ${name} under 600 characters.`;
    else if (times === null) fields[key] = `Each time for ${name} needs a label and a time (up to 60 characters each).`;
    else if (prices === null) fields[key] = `Each price for ${name} needs a label and a price (up to 60 characters each).`;
    else if (note === null) fields[key] = `Keep the note for ${name} under 300 characters.`;
    return { title, dates, description, times, prices, note };
  });
  if (Object.keys(fields).length > 0) {
    throw new WebsiteContentError('Check the summer programs.', fields);
  }
  return { year, intro, programs };
};

const VALIDATORS = {
  hours: validateHours,
  calendar: validateCalendar,
  prices: validatePrices,
  summer: validateSummer
};

/** Validates a partial update. Only known sections; at least one. */
const validateWebsiteUpdate = (content) => {
  if (!content || typeof content !== 'object' || Array.isArray(content)) {
    throw new WebsiteContentError('Nothing to save.');
  }
  const keys = Object.keys(content);
  if (keys.length === 0) throw new WebsiteContentError('Nothing to save.');
  const update = {};
  for (const key of keys) {
    const validate = VALIDATORS[key];
    if (!validate) throw new WebsiteContentError(`${key} can't be changed here.`);
    update[key] = validate(content[key]);
  }
  return update;
};

// What a form showed when it was opened, in the shape it would be saved in.
// A section that can't be read that way is left out, so it isn't compared.
const storedSections = (seen) => {
  const sections = {};
  for (const [key, value] of Object.entries(seen && typeof seen === 'object' ? seen : {})) {
    try {
      Object.assign(sections, validateWebsiteUpdate({ [key]: value }));
    } catch {
      // Not comparable.
    }
  }
  return sections;
};

module.exports = {
  storedSections,
  WEBSITE_DOC,
  DAYS,
  WebsiteContentError,
  validateHours,
  validateCalendar,
  CALENDAR_KINDS,
  validatePrices,
  PRICE_FIELDS,
  HOMESCHOOL_LEVELS,
  HOMESCHOOL_HOURS,
  validateSummer,
  MAX_SUMMER_PROGRAMS,
  validateWebsiteUpdate
};
