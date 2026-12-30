// How dates, times and hours read, always in the business time zone.
import { DateTime } from 'luxon';
import { businessZone } from './time-zone.mjs';

export const formatInZone = (at, zone, pattern) => (
  DateTime.fromJSDate(new Date(at), { zone: businessZone(zone) }).toFormat(pattern)
);
export const timeText = (at, zone) => formatInZone(at, zone, 'h:mm a');
export const dayText = (at, zone) => formatInZone(at, zone, 'MM/dd/yyyy');
export const shortDayText = (at, zone) => formatInZone(at, zone, 'MMM d');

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
