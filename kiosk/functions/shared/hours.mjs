// How long a shift was, for pay and for billing, and when an open one ends.
import { DateTime } from 'luxon';
import { businessZone } from './time-zone.mjs';

export const MAX_SHIFT_HOURS = 12;
// The longest entry an owner can type in. Anything longer is a wrong date.
export const MAX_TYPED_SHIFT_HOURS = 24;

const ms = (at) => new Date(at).getTime();

// Pay: everyone is paid for the time they worked, to the nearest hundredth of
// an hour (36 seconds). Whole milliseconds are rounded, never a decimal hour,
// so a shift on the exact half cannot come out 0.01 short.
export const payHours = (clockIn, clockOut) => (
  Math.max(0, Math.floor((ms(clockOut) - ms(clockIn) + 18000) / 36000)) / 100
);

// Billing: families pay for tutoring in 15 minute steps, rounded down.
export const billedHours = (clockIn, clockOut) => (
  Math.max(0, Math.floor((ms(clockOut) - ms(clockIn)) / 900000)) / 4
);

// The two numbers saved on an entry. `totalHours` is pay. `billedHours` is
// what the family is charged for, and only tutoring has it.
export const entryHours = (clockIn, clockOut, type) => ({
  totalHours: payHours(clockIn, clockOut),
  billedHours: type === 'tutoring' ? billedHours(clockIn, clockOut) : null
});

// Entries saved before pay and billing were split hold one number, already
// rounded down to 15 minutes, so it is the billed one too.
export const billedHoursOf = (entry) => {
  if (entry?.type !== 'tutoring') return 0;
  return entry.billedHours ?? entry.totalHours ?? 0;
};

export const isFinished = (entry) => Boolean(entry?.clockOut);

// An open shift ends at 12 hours or 11:59 PM, whichever is first. A shift that
// starts in the last minute of the day runs to the next day's 11:59 PM instead
// of ending before it began.
export const autoClockOut = (clockIn, settings) => {
  const start = DateTime.fromMillis(ms(clockIn), { zone: businessZone(settings) });
  if (!start.isValid) return null;
  const limit = start.plus({ hours: MAX_SHIFT_HOURS });
  const today = start.set({ hour: 23, minute: 59, second: 0, millisecond: 0 });
  const endOfDay = today > start ? today : today.plus({ days: 1 });
  const at = limit < endOfDay ? limit : endOfDay;
  return {
    at: at.toJSDate(),
    reason: limit < endOfDay ? 'twelve_hour_limit' : 'end_of_day'
  };
};

// When someone really left a shift the kiosk closed by itself, from the "15:30"
// they type. Null when that isn't inside the shift. The minute the kiosk closed
// it keeps the saved time, seconds and all, so agreeing with it changes nothing.
export const leftAt = (entry, hhmm, settings) => {
  if (!hhmm || !isFinished(entry)) return null;
  const zone = businessZone(settings);
  const start = DateTime.fromMillis(ms(entry.clockIn), { zone });
  const closed = DateTime.fromMillis(ms(entry.clockOut), { zone });
  const [hour, minute] = hhmm.split(':').map(Number);
  const sameDay = start.set({ hour, minute, second: 0, millisecond: 0 });
  const left = sameDay > start ? sameDay : sameDay.plus({ days: 1 });
  if (left.hasSame(closed, 'minute')) return entry.clockOut;
  return left < closed ? left.toUTC().toISO() : null;
};

export const AUTO_CLOCK_OUT_RULE = `after ${MAX_SHIFT_HOURS} hours or at 11:59 PM`;
export const autoClockOutLabel = (reason) => {
  if (reason === 'account_off') return 'your account was turned off';
  if (reason === 'deleted') return 'an owner deleted this shift, then put it back';
  return `your session reached the ${reason === 'end_of_day' ? '11:59 PM cutoff' : `${MAX_SHIFT_HOURS}-hour limit`}`;
};
