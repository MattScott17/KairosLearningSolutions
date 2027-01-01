// Dates, times and lists that every screen and email share.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { clockTimeText, dateTimeText, hourRangeText, hourText, nextWallTime, isoDay, wallDateTimeText, wallDayAndHour } from '../functions/shared/format.mjs';
import { SUNDAY_FIRST, WEEKDAYS, isoDayName } from '../functions/shared/weekdays.mjs';
import { BOOKABLE_ROOMS } from '../functions/shared/rooms.mjs';
import { MAX_NAME_LENGTH, isPin, nameProblem } from '../functions/shared/lists.mjs';
import { badIdField } from '../functions/shared/request-ids.mjs';
import { cleanEmail, isEmail } from '../functions/shared/contact.mjs';

test('clock times read the same everywhere', () => {
  assert.deepEqual(['00:30', '09:05', '12:00', '15:30', '23:59'].map(clockTimeText),
    ['12:30 AM', '9:05 AM', '12:00 PM', '3:30 PM', '11:59 PM']);
  assert.equal(clockTimeText(''), '');
  assert.deepEqual([hourText(7), hourText(12), hourText(21)], ['7:00 AM', '12:00 PM', '9:00 PM']);
  assert.equal(hourRangeText(11), '11:00 AM - 12:00 PM');
  assert.equal(hourRangeText(23), '11:00 PM - 12:00 AM');
});

test('a tour time is shown exactly as typed, even one that clocks skip', () => {
  assert.equal(wallDateTimeText('2026-12-30T15:00'), 'Wed, Dec 30, 3:00 PM');
  // 2:30 AM does not exist in California on March 14, 2027.
  assert.equal(wallDateTimeText('2027-03-14T02:30'), 'Sun, Mar 14, 2:30 AM');
  assert.equal(wallDateTimeText('not a date'), 'not a date');
  assert.equal(wallDateTimeText(''), '');
});

test('the next open slot is worked out on the business clock', () => {
  const next = (day, hour, now) => nextWallTime(day, hour, now, 'America/Los_Angeles');
  // Wednesday, December 30, 9:30 PM in California. Already Thursday in New York and Tokyo.
  const now = '2026-12-31T05:30:00Z';
  assert.equal(next('wed', 21, now), '2027-01-06T21:00', 'an hour that has started is gone');
  assert.equal(next('wed', 22, now), '2026-12-30T22:00');
  assert.equal(next('thu', '8', now), '2026-12-31T08:00');
  assert.equal(next('tue', 19, now), '2027-01-05T19:00');
  assert.equal(next('', 9, now), '');
  assert.equal(next('mon', '', now), '');
  assert.deepEqual(wallDayAndHour(next('tue', 19, now)), { day: 'tue', hour: 19 });
  assert.deepEqual(wallDayAndHour(''), { day: '', hour: null });
});

test('a moment is shown in the business zone', () => {
  assert.equal(dateTimeText('2026-12-31T05:30:00Z', 'America/Los_Angeles'), 'Dec 30, 2026, 9:30 PM');
  assert.equal(isoDay('2026-12-31T05:30:00Z', 'America/Los_Angeles'), '2026-12-30');
});

test('the three ways a day is saved name the same day', () => {
  // January 3, 2027 is a Sunday.
  for (const day of WEEKDAYS) {
    const date = new Date(Date.UTC(2027, 0, 3 + day.sunday));
    assert.equal(date.toLocaleDateString('en-US', { weekday: 'long', timeZone: 'UTC' }), day.long);
    assert.equal(day.iso % 7, day.sunday);
    assert.equal(day.key, day.short.toLowerCase());
    assert.equal(isoDayName(day.iso), day.short);
    assert.equal(SUNDAY_FIRST[day.sunday], day);
  }
});

test('rooms, PINs and emails', () => {
  assert.deepEqual(BOOKABLE_ROOMS.map((room) => room.id).sort(),
    ['big', 'front', 'office', 'room1', 'room2', 'room3', 'room4', 'room5']);
  assert.deepEqual(['1234', '123', '12345', '12a4', 1234].map(isPin), [true, false, false, false, false]);
  assert.deepEqual(['a@b.co', 'a+x@b.co', 'a/b@x.com', 'a@b@c.com', '__a__@b.co', 'a@b', ''].map(isEmail),
    [true, true, false, false, false, false, false]);
  assert.equal(cleanEmail('  Mom@Example.COM '), 'mom@example.com');
});

test('a name that cannot be a record is refused, and real names are not', () => {
  for (const name of ['Ana O\'Brien-Nuñez', '李小龍', 'J', 'x'.repeat(MAX_NAME_LENGTH)]) assert.equal(nameProblem(name), null, name);
  for (const name of ['', '..', '.', '__x__', 'a/b', '!!!', 'x'.repeat(MAX_NAME_LENGTH + 1)]) assert.ok(nameProblem(name), name);
  assert.equal(nameProblem('', 'Student name'), 'Student name is required.');
});

test('a broken id is named, and a blank or missing one is left for the function to explain', () => {
  assert.equal(badIdField({ leadId: 'lead_1', id: 'a b', note: 'x/y', studentIds: ['a', null], eventId: '', roomId: null }), null);
  for (const bad of ['a/b', '.', '..', '__x__', 5, {}, ['a'], 'x'.repeat(1001)]) assert.equal(badIdField({ leadId: bad }), 'leadId');
  assert.equal(badIdField({ studentIds: ['ok', 'a/b'] }), 'studentIds');
  assert.equal(badIdField(null), null);
  assert.equal(badIdField('text'), null);
});
