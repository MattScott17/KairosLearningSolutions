// Day names, and the three ways a day is saved.
//   iso:    1 is Monday, 7 is Sunday. Classes.
//   sunday: 0 is Sunday, 6 is Saturday. Room blocks.
//   key:    'mon'. Tutor availability and the website's hours.
export const WEEKDAYS = [
  { iso: 1, sunday: 1, key: 'mon', short: 'Mon', long: 'Monday' },
  { iso: 2, sunday: 2, key: 'tue', short: 'Tue', long: 'Tuesday' },
  { iso: 3, sunday: 3, key: 'wed', short: 'Wed', long: 'Wednesday' },
  { iso: 4, sunday: 4, key: 'thu', short: 'Thu', long: 'Thursday' },
  { iso: 5, sunday: 5, key: 'fri', short: 'Fri', long: 'Friday' },
  { iso: 6, sunday: 6, key: 'sat', short: 'Sat', long: 'Saturday' },
  { iso: 7, sunday: 0, key: 'sun', short: 'Sun', long: 'Sunday' }
];

// For calendars that start on Sunday.
export const SUNDAY_FIRST = [WEEKDAYS[6], ...WEEKDAYS.slice(0, 6)];

export const isoDayName = (iso) => WEEKDAYS[iso - 1]?.short;
