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
