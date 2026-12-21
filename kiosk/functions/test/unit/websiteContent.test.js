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
