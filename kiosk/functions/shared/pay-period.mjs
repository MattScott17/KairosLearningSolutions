// Which pay period a moment falls in, and where periods start and end.
// Every function takes the settings document, so the start date, length and
// time zone always come from the same place.
import { DateTime } from 'luxon';
import { businessZone } from './time-zone.mjs';

export const DEFAULT_PAY_PERIOD_START = '2025-01-26';
export const DEFAULT_PAY_PERIOD_LENGTH = 14;
const DAY = 86400000;

export const payPeriodLength = (settings) => {
  const days = settings?.payPeriodLengthDays;
  return Number.isInteger(days) && days > 0 ? days : DEFAULT_PAY_PERIOD_LENGTH;
};
const referenceDay = (settings) => settings?.payPeriodStartDate || DEFAULT_PAY_PERIOD_START;

// Dates are counted as whole calendar days, so clock changes cannot move them.
const dayNumber = (day) => Date.parse(`${day}T00:00:00Z`) / DAY;
const dayFromNumber = (number) => new Date(number * DAY).toISOString().slice(0, 10);

const periodStarting = (number, settings) => {
  const zone = businessZone(settings);
  const midnight = (n) => DateTime.fromISO(dayFromNumber(n), { zone }).startOf('day').toJSDate();
  const end = number + payPeriodLength(settings);
  return { id: dayFromNumber(number), start: midnight(number), end: midnight(end), lastDay: dayFromNumber(end - 1) };
};

const startNumber = (day, settings) => {
  const length = payPeriodLength(settings);
  const reference = dayNumber(referenceDay(settings));
  const number = reference + Math.floor((dayNumber(day) - reference) / length) * length;
  if (!Number.isFinite(number)) throw new Error('Invalid date for pay period calculation.');
  return number;
};

// { id, start, end, lastDay }. `end` is the midnight the next period starts;
// `lastDay` is the last date inside this one.
export const payPeriodAt = (at, settings) => {
  const day = DateTime.fromJSDate(new Date(at), { zone: businessZone(settings) }).toISODate();
  return periodStarting(startNumber(day, settings), settings);
};

export const payPeriodsFrom = (first, count, settings) => (
  Array.from({ length: count }, (_, i) => (
    periodStarting(dayNumber(first.id) + i * payPeriodLength(settings), settings)
  ))
);

// Every period up to now, newest first. Starts from the first day the kiosk
// could hold hours, not from the start date setting: moving that setting must
// not hide older periods.
export const payPeriodsUntil = (now, settings) => {
  const reference = referenceDay(settings);
  const first = reference < DEFAULT_PAY_PERIOD_START ? reference : DEFAULT_PAY_PERIOD_START;
  const last = dayNumber(payPeriodAt(now, settings).id);
  const periods = [];
  for (let n = startNumber(first, settings); n <= last; n += payPeriodLength(settings)) {
    periods.push(periodStarting(n, settings));
  }
  return periods.reverse();
};
