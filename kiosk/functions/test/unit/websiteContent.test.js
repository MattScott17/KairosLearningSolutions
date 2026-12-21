'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { validateHours, validateWebsiteUpdate, WebsiteContentError, DAYS } = require('../../websiteContent');

const week = (overrides = {}) => DAYS.map((day) => ({
  day,
  status: ['mon', 'tue', 'wed', 'thu'].includes(day) ? 'open' : day === 'fri' ? 'appointment' : 'closed',
  opens: '09:00',
  closes: '18:00',
  ...(overrides[day] || {})
}));

const rejects = (fn, check) => assert.throws(fn, (error) => {
  assert.ok(error instanceof WebsiteContentError, error.message);
  if (check) check(error);
  return true;
});

test('a normal week saves, and closed or by-appointment days drop their times', () => {
  const hours = validateHours(week());
  assert.equal(hours.length, 7);
  assert.deepEqual(hours[0], { day: 'mon', status: 'open', opens: '09:00', closes: '18:00' });
  assert.deepEqual(hours[4], { day: 'fri', status: 'appointment', opens: null, closes: null });
  assert.deepEqual(hours[6], { day: 'sun', status: 'closed', opens: null, closes: null });
});

test('times are trimmed', () => {
  const hours = validateHours(week({ mon: { opens: ' 08:30 ', closes: '17:00 ' } }));
  assert.equal(hours[0].opens, '08:30');
  assert.equal(hours[0].closes, '17:00');
});

test('hours must be all seven days in order', () => {
  rejects(() => validateHours(week().slice(0, 6)));
  rejects(() => validateHours('9 to 6'));
  const swapped = week();
  [swapped[0], swapped[1]] = [swapped[1], swapped[0]];
  rejects(() => validateHours(swapped), (e) => assert.ok(e.fields.mon));
});

test('an open day needs real times, closing after opening', () => {
  rejects(() => validateHours(week({ tue: { opens: '9am' } })), (e) => assert.match(e.fields.tue, /Tuesday/));
  rejects(() => validateHours(week({ wed: { opens: '18:00', closes: '09:00' } })), (e) => assert.match(e.fields.wed, /close after/));
  rejects(() => validateHours(week({ thu: { opens: '10:00', closes: '10:00' } })), (e) => assert.ok(e.fields.thu));
  rejects(() => validateHours(week({ mon: { opens: '24:00' } })), (e) => assert.ok(e.fields.mon));
});

test('every bad day is reported, not just the first', () => {
  rejects(
    () => validateHours(week({ mon: { status: 'sometimes' }, sat: { status: 'open', opens: '', closes: '' } })),
    (e) => assert.deepEqual(Object.keys(e.fields).sort(), ['mon', 'sat'])
  );
});

test('an update only takes known sections', () => {
  assert.deepEqual(Object.keys(validateWebsiteUpdate({ hours: week() })), ['hours']);
  rejects(() => validateWebsiteUpdate({}));
  rejects(() => validateWebsiteUpdate(null));
  rejects(() => validateWebsiteUpdate([]));
  rejects(() => validateWebsiteUpdate({ hours: week(), ownerEmail: 'x@example.com' }), (e) => assert.match(e.message, /ownerEmail/));
});

const { validateCalendar } = require('../../websiteContent');

const calendar = (events, overrides = {}) => ({ label: '2027 to 2028', firstMonth: '2027-08', events, ...overrides });
const ev = (overrides = {}) => ({ start: '2027-12-20', end: '2028-01-03', label: 'Winter break', kind: 'break', ...overrides });

test('a school calendar saves sorted by date, and a one-day range becomes a single day', () => {
  const saved = validateCalendar(calendar([
    ev(),
    ev({ start: '2027-08-04', end: '', label: 'First day', kind: 'first' }),
    ev({ start: '2027-11-11', end: '2027-11-11', label: 'Veterans Day', kind: 'holiday' })
  ]));
  assert.deepEqual(saved.events.map((e) => e.label), ['First day', 'Veterans Day', 'Winter break']);
  assert.equal(saved.events[0].end, null);
  assert.equal(saved.events[1].end, null);
  assert.equal(saved.events[2].end, '2028-01-03');
  assert.equal(saved.label, '2027 to 2028');
});

test('an empty list of dates is allowed', () => {
  assert.deepEqual(validateCalendar(calendar([])).events, []);
});

test('bad calendar rows are reported by their position', () => {
  rejects(() => validateCalendar(calendar([
    ev(),
    ev({ label: '' }),
    ev({ start: '2027-02-30' }),
    ev({ end: '2027-12-01' }),
    ev({ kind: 'party' })
  ])), (e) => {
    assert.deepEqual(Object.keys(e.fields).sort(), ['events.1', 'events.2', 'events.3', 'events.4']);
    assert.match(e.fields['events.3'], /end on or after/);
  });
});

test('the school year needs a name and a first month', () => {
  rejects(() => validateCalendar(calendar([], { label: ' ', firstMonth: '2027-13' })), (e) => {
    assert.ok(e.fields.label);
    assert.ok(e.fields.firstMonth);
  });
  rejects(() => validateCalendar(null));
  rejects(() => validateCalendar(calendar('lots')));
  rejects(() => validateCalendar(calendar(Array.from({ length: 61 }, () => ev()))));
});

test('an update can save the calendar on its own', () => {
  assert.deepEqual(Object.keys(validateWebsiteUpdate({ calendar: calendar([ev()]) })), ['calendar']);
});

const { validatePrices, PRICE_FIELDS } = require('../../websiteContent');

const prices = (overrides = {}) => ({
  tutoringHourlyLow: '70',
  tutoringHourlyHigh: '120',
  tutoringWeeklyMonthly: '360',
  apexMonthly: '$1,800',
  apexAnnual: '18000',
  apexAcademics: 1450,
  apexWorkshops: '650.00',
  earlyLearnersCore: '600',
  earlyLearnersMonday: '250',
  registrationNew: '150',
  registrationReturning: '75',
  registrationEnrichment: '75',
  homeschool: {
    A: [528, 690, 999, 1280, 1599, 1899],
    B: [816, 1050, 1399, 1728, 1999, 2550],
    C: [1320, 1760, 2400, 2990, 3680, 4500],
    D: [1968, 2560, 3800, 4990, 6160, 7600]
  },
  ...overrides
});

test('prices save as cents, accepting $, commas and cents', () => {
  const saved = validatePrices(prices());
  assert.equal(saved.apexMonthly, 180000);
  assert.equal(saved.apexAcademics, 145000);
  assert.equal(saved.apexWorkshops, 65000);
  assert.equal(saved.homeschool.D[5], 760000);
  assert.deepEqual(Object.keys(saved).sort(), [...Object.keys(PRICE_FIELDS), 'homeschool'].sort());
});

test('every price is required and must be a real amount', () => {
  rejects(() => validatePrices(prices({ apexMonthly: '', registrationNew: 'free', tutoringWeeklyMonthly: '0' })), (e) => {
    assert.deepEqual(Object.keys(e.fields).sort(), ['apexMonthly', 'registrationNew', 'tutoringWeeklyMonthly']);
  });
  rejects(() => validatePrices(prices({ apexAnnual: '12.345' })), (e) => assert.ok(e.fields.apexAnnual));
  rejects(() => validatePrices(prices({ apexAnnual: '-5' })), (e) => assert.ok(e.fields.apexAnnual));
});

test('a missing homeschool cell is reported by level and column', () => {
  const p = prices();
  p.homeschool.B = [816, 1050, '', 1728, 1999];
  rejects(() => validatePrices(p), (e) => {
    assert.deepEqual(Object.keys(e.fields).sort(), ['homeschool.B.2', 'homeschool.B.5']);
    assert.match(e.fields['homeschool.B.2'], /Level B, 48 hours/);
  });
});

test('the tutoring range must go low to high', () => {
  rejects(() => validatePrices(prices({ tutoringHourlyLow: '130' })), (e) => assert.ok(e.fields.tutoringHourlyHigh));
});

const { validateSummer, MAX_SUMMER_PROGRAMS } = require('../../websiteContent');

const bootCamp = (overrides = {}) => ({
  title: ' Back-to-School Boot Camp ',
  dates: 'July 19 to 23 and July 26 to 30',
  description: 'Reading, math and language arts.',
  times: [{ label: 'Morning session', value: '9:30 AM to 12:00 PM' }, { label: '', value: '' }],
  prices: [{ label: 'One week', value: '$185' }],
  note: '',
  ...overrides
});

test('summer programs save trimmed, and blank time or price rows are dropped', () => {
  const saved = validateSummer({ year: 2027, intro: '', programs: [bootCamp()] });
  assert.equal(saved.year, 2027);
  assert.equal(saved.intro, '');
  assert.equal(saved.programs[0].title, 'Back-to-School Boot Camp');
  assert.deepEqual(saved.programs[0].times, [{ label: 'Morning session', value: '9:30 AM to 12:00 PM' }]);
  assert.deepEqual(saved.programs[0].prices, [{ label: 'One week', value: '$185' }]);
  assert.equal(saved.programs[0].note, '');
});

test('no summer programs is allowed (the site shows its own "coming soon")', () => {
  assert.deepEqual(validateSummer({ year: '2027', intro: ' ', programs: [] }), { year: 2027, intro: '', programs: [] });
});

test('a program needs a name and dates, and half-filled rows are pointed out', () => {
  rejects(
    () => validateSummer({
      year: 2027,
      intro: '',
      programs: [bootCamp({ title: '' }), bootCamp({ dates: ' ' }), bootCamp({ prices: [{ label: 'One week', value: '' }] })]
    }),
    (e) => {
      assert.deepEqual(Object.keys(e.fields).sort(), ['programs.0', 'programs.1', 'programs.2']);
      assert.match(e.fields['programs.2'], /price/i);
    }
  );
});

test('the summer needs a real year and a short list', () => {
  rejects(() => validateSummer({ year: 'next', intro: '', programs: [] }), (e) => assert.ok(e.fields.year));
  rejects(
    () => validateSummer({ year: 2027, intro: '', programs: Array.from({ length: MAX_SUMMER_PROGRAMS + 1 }, () => bootCamp()) })
  );
});

test('an update can save summer on its own', () => {
  assert.deepEqual(Object.keys(validateWebsiteUpdate({ summer: { year: 2027, intro: '', programs: [] } })), ['summer']);
});
