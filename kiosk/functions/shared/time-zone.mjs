// The one place that decides which time zone the business runs in.
//
// Everything in functions/shared is used by both the server (index.js) and the
// screens (src/, as '@shared/...'), so a rule can only have one version. Keep
// these files free of the clock, the database and React: pass the time and the
// settings in. Pass plain Dates or ISO strings, never luxon objects, because
// the server and the screens each load their own copy of luxon.
import { DateTime } from 'luxon';

export const DEFAULT_TIME_ZONE = 'America/Los_Angeles';

export const TIME_ZONE_CHOICES = [
  { value: 'America/Los_Angeles', label: 'Pacific (Salinas, Monterey)' },
  { value: 'America/Denver', label: 'Mountain' },
  { value: 'America/Chicago', label: 'Central' },
  { value: 'America/New_York', label: 'Eastern' }
];

export const isTimeZone = (zone) => (
  typeof zone === 'string' && zone.trim() !== '' && DateTime.utc().setZone(zone).isValid
);

// `settings` is the settings/appSettings document, or a zone name.
export const businessZone = (settings) => {
  const zone = typeof settings === 'string' ? settings : settings?.timezone;
  return isTimeZone(zone) ? zone : DEFAULT_TIME_ZONE;
};
