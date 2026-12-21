'use strict';

// Public website content the owner edits in the kiosk (Admin > Website) and
// the marketing site reads. Lives on the settings/website doc, which is
// publicly readable (firestore.rules settings/{id}) because everything on it
// is already public on the website. Writes go only through the owner-gated
// updateWebsiteContent callable, which runs everything through here.
//
// Pure: no Firestore, so the rules are unit tested on their own.

const WEBSITE_DOC = 'website';

// Monday first, the order the site shows them in.
const DAYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];
const DAY_NAMES = {
  mon: 'Monday', tue: 'Tuesday', wed: 'Wednesday', thu: 'Thursday', fri: 'Friday', sat: 'Saturday', sun: 'Sunday'
};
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

const VALIDATORS = {
  hours: validateHours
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

module.exports = {
  WEBSITE_DOC,
  DAYS,
  WebsiteContentError,
  validateHours,
  validateWebsiteUpdate
};
