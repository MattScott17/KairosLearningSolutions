// Sunday-first day-of-week abbreviations, indexed to match JS Date.getDay()
// (0 = Sunday). Used for room-booking recurrence day display. Was
// previously redefined identically in src/services/roomsService.js and
// src/components/rooms/AdminRoomsTab.jsx.
export const WEEKDAY_ABBREVIATIONS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

// Monday-first day list for weekly-availability grids (tutor availability
// editor, client-intake tutor matching), each with a short key used as a
// weeklyAvailability object key. Was previously redefined identically in
// src/components/tutors/TutorAvailabilityEditor.jsx and src/pages/ClientIntake.jsx.
export const AVAILABILITY_DAYS = [
  { key: 'mon', label: 'Mon' },
  { key: 'tue', label: 'Tue' },
  { key: 'wed', label: 'Wed' },
  { key: 'thu', label: 'Thu' },
  { key: 'fri', label: 'Fri' },
  { key: 'sat', label: 'Sat' },
  { key: 'sun', label: 'Sun' }
];

// Hourly start-time slots for the same availability grids: 8am-7pm start
// times (last slot ends 8pm). Was previously redefined identically
// alongside AVAILABILITY_DAYS in the same two files.
export const AVAILABILITY_HOURS = Array.from({ length: 12 }, (_, i) => 8 + i);
