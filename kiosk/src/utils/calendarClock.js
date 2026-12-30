import { DateTime } from 'luxon';
import { businessZone } from '@shared/time-zone.mjs';

// The calendar can only draw a Date in the device's own zone. This gives it a
// Date whose device clock reads what the business clock reads, so the grid is
// right on any device. Only for drawing: never save or compare one.
export const gridDate = (at, zone) => {
  const local = DateTime.fromJSDate(new Date(at), { zone: businessZone(zone) });
  return new Date(local.year, local.month - 1, local.day, local.hour, local.minute, local.second);
};
