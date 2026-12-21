import { db, functions } from '../firebase/config';
import { doc, getDoc } from 'firebase/firestore';
import { httpsCallable } from 'firebase/functions';
import { ownerAuthArgs } from './authService';

// What the public website shows from the kiosk (Admin > Website). Stored on
// settings/website, which the marketing site reads. Client-read-only: saves
// go through the owner-gated updateWebsiteContent callable, which validates
// everything (functions/websiteContent.js).

const updateWebsiteContentCallable = httpsCallable(functions, 'updateWebsiteContent');

export const WEEK_DAYS = [
  { day: 'mon', name: 'Monday' },
  { day: 'tue', name: 'Tuesday' },
  { day: 'wed', name: 'Wednesday' },
  { day: 'thu', name: 'Thursday' },
  { day: 'fri', name: 'Friday' },
  { day: 'sat', name: 'Saturday' },
  { day: 'sun', name: 'Sunday' }
];

// What the website shows until the owner saves hours here. Keep in step
// with the site's fallback (lib/site.ts hours).
export const DEFAULT_HOURS = WEEK_DAYS.map(({ day }) => (
  ['mon', 'tue', 'wed', 'thu'].includes(day)
    ? { day, status: 'open', opens: '09:00', closes: '18:00' }
    : { day, status: day === 'fri' ? 'appointment' : 'closed', opens: null, closes: null }
));

/** { hours, saved } — saved is false while the website still uses its built-in hours. */
export const getWebsiteContent = async () => {
  const snap = await getDoc(doc(db, 'settings', 'website'));
  const data = snap.exists() ? snap.data() : {};
  const saved = Array.isArray(data.hours) && data.hours.length === 7;
  return { hours: saved ? data.hours : DEFAULT_HOURS, saved };
};

export const updateWebsiteContent = async (content, currentUser) => {
  await updateWebsiteContentCallable({ content, ...ownerAuthArgs(currentUser) });
};
