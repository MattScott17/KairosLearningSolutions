// How dates, times and hours read, always in the business time zone.
import { DateTime } from 'luxon';
import { businessZone } from './time-zone.mjs';
import { WEEKDAYS } from './weekdays.mjs';

export const formatInZone = (at, zone, pattern) => (
  DateTime.fromJSDate(new Date(at), { zone: businessZone(zone) }).toFormat(pattern)
);
export const timeText = (at, zone) => formatInZone(at, zone, 'h:mm a');
export const dayText = (at, zone) => formatInZone(at, zone, 'MM/dd/yyyy');
export const shortDayText = (at, zone) => formatInZone(at, zone, 'MMM d');
export const dateTimeText = (at, zone) => formatInZone(at, zone, 'MMM d, yyyy, h:mm a');
export const todayIn = (now, zone) => formatInZone(now, zone, 'yyyy-MM-dd');

// Times saved as the clock on the wall reads, with no zone: "15:30" for a class
// and "2026-12-30T15:30" for a tour. They are never moved between zones.
const wall = (text) => DateTime.fromISO(String(text), { zone: 'utc' });
export const clockTimeText = (hhmm) => (hhmm ? wall(`2000-01-01T${hhmm}`).toFormat('h:mm a') : '');
export const hourText = (hour) => clockTimeText(`${String(hour % 24).padStart(2, '0')}:00`);
export const hourRangeText = (hour) => `${hourText(hour)} - ${hourText(hour + 1)}`;
export const wallDateTimeText = (text, pattern = 'ccc, MMM d, h:mm a') => {
  const at = wall(text);
  return at.isValid ? at.toFormat(pattern) : String(text || '');
};

// The day and hour a typed-in time falls on, to match a tutor's saved hours.
export const wallDayAndHour = (text) => {
  const at = wall(text);
  return at.isValid ? { day: WEEKDAYS[at.weekday - 1].key, hour: at.hour } : { day: '', hour: null };
};
// The next time a day and hour comes around, as "2026-12-30T15:00". An hour
// that has already started counts as gone.
export const nextWallTime = (dayKey, hour, now, zone) => {
  const target = WEEKDAYS.find((day) => day.key === dayKey);
  if (!target || hour === '' || hour == null) return '';
  const today = DateTime.fromJSDate(new Date(now), { zone: businessZone(zone) });
  let days = (target.iso - today.weekday + 7) % 7;
  if (days === 0 && today.hour >= Number(hour)) days = 7;
  return `${today.plus({ days }).toFormat('yyyy-MM-dd')}T${String(hour).padStart(2, '0')}:00`;
};

export const hoursText = (hours) => (hours || 0).toFixed(2);

// "Dec 13 - Dec 26", or with a pattern "12/13/2026 - 12/26/2026".
export const periodText = (period, pattern = 'MMM d', lastPattern = pattern) => {
  const day = (iso, p) => DateTime.fromISO(iso, { zone: 'utc' }).toFormat(p);
  return `${day(period.id, pattern)} - ${day(period.lastDay, lastPattern)}`;
};

// The big clock on the sign-in screen and sidebars.
export const clockText = (now, zone) => ({
  day: formatInZone(now, zone, 'ccc, LLL d'),
  time: formatInZone(now, zone, 'h:mm'),
  ampm: formatInZone(now, zone, 'a').toLowerCase()
});
