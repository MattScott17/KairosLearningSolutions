import { db, functions } from '../firebase/config';
import { doc, getDoc, onSnapshot } from 'firebase/firestore';
import { httpsCallable } from 'firebase/functions';
import { ownerAuthArgs } from './authService';
import { DEFAULT_TIME_ZONE } from '@shared/time-zone.mjs';
import { DEFAULT_PAY_PERIOD_START, DEFAULT_PAY_PERIOD_LENGTH } from '@shared/pay-period.mjs';

const SETTINGS_DOC = 'appSettings';
const SETTINGS_COLLECTION = 'settings';

// The Resend API key is never stored on the publicly-readable settings doc
// (see firestore.rules) — it's written via this Cloud Function into a
// Cloud-Functions-only collection, and never read back to the client at
// all. The public settings doc only ever holds a `hasResendApiKey` boolean.
const updateResendApiKeyCallable = httpsCallable(functions, 'updateResendApiKey');
const updateQuickbooksCredentialsCallable = httpsCallable(functions, 'updateQuickbooksCredentials');
const getQuickbooksAuthUrlCallable = httpsCallable(functions, 'getQuickbooksAuthUrl');
const updateSettingsCallable = httpsCallable(functions, 'updateSettings');

export const DEFAULT_LEAD_PHONE_SCRIPT = [
  'Greeting: "Thanks for calling [Center Name], this is [Your Name] — how can I help?"',
  'If asking about tutoring: "What subject is your student looking for help with — math, science, history, or something else?"',
  'Get the basics: student\'s name, age, and grade.',
  'Ask the reason for calling: "What brought you to look for tutoring right now?"',
  'Get availability: "What days and times generally work best for your family?"',
  'Get contact info: best phone number and email address.',
  'Set expectations: "I\'ll get you set up in our system, and if you\'re ready, I can find a tutor and get you scheduled today — or if you\'d rather see the space first, I can set up a tour right now."'
].join('\n');

const DEFAULT_SETTINGS = {
  ownerEmail: '',
  leadNotifyEmail: '',
  leadPhoneScript: DEFAULT_LEAD_PHONE_SCRIPT,
  payPeriodStartDate: DEFAULT_PAY_PERIOD_START,
  payPeriodLengthDays: DEFAULT_PAY_PERIOD_LENGTH,
  timezone: DEFAULT_TIME_ZONE,
  tutorSubjects: ['Math', 'Reading', 'Writing', 'Science', 'Test Prep', 'SAT Prep', 'School Work', 'Executive Functioning', 'Other']
};

/**
 * Get app settings.
 *
 * Kiosk callers keep the default-fallback behaviour (a transient read error
 * must not stop someone clocking in). Admin callers pass `{ strict: true }`
 * so a failed read throws instead of masquerading as the stored settings —
 * otherwise the Settings form would show (and could save) the defaults over
 * the real owner email / pay-period anchor.
 */
export const getSettings = async ({ strict = false } = {}) => {
  try {
    const settingsRef = doc(db, SETTINGS_COLLECTION, SETTINGS_DOC);
    const settingsDoc = await getDoc(settingsRef);

    if (settingsDoc.exists()) {
      // Merge over DEFAULT_SETTINGS rather than returning the raw doc: every
      // real deployment already has a settings doc from before a given
      // field existed (e.g. tutorSubjects), so a field missing from the
      // stored doc must still fall back to its default instead of coming
      // back undefined.
      return { ...DEFAULT_SETTINGS, ...settingsDoc.data() };
    }

    return { ...DEFAULT_SETTINGS };
  } catch (error) {
    console.error('Error getting settings:', error);
    if (strict) throw error;
    return { ...DEFAULT_SETTINGS };
  }
};

// Live subscription: settings a kiosk keeps open all day (pay period
// start/length, timezone) must reflect admin edits immediately, not just on
// next reload — a stale payPeriodStartDate/payPeriodLengthDays would get
// baked into a clock-in written after an admin changes the pay period.
export const subscribeToSettings = (callback) => {
  const settingsRef = doc(db, SETTINGS_COLLECTION, SETTINGS_DOC);
  return onSnapshot(settingsRef, (snapshot) => {
    callback(snapshot.exists() ? { ...DEFAULT_SETTINGS, ...snapshot.data() } : { ...DEFAULT_SETTINGS });
  }, (error) => {
    console.error('Settings subscription error:', error);
  });
};

/**
 * Update app settings. Goes through the owner-gated updateSettings Cloud
 * Function — the settings doc is client-read-only (Cloud Functions trust
 * where it says to email waivers/lead PII and how pay periods are cut).
 */
export const updateSettings = async (settings, currentUser) => {
  try {
    await updateSettingsCallable({ settings, ...ownerAuthArgs(currentUser) });
    return settings;
  } catch (error) {
    console.error('Error updating settings:', error);
    throw error;
  }
};

export const updateResendApiKey = async (apiKey, currentUser) => {
  await updateResendApiKeyCallable({
    apiKey,
    ...ownerAuthArgs(currentUser)
  });
};

export const updateQuickbooksCredentials = async (clientId, clientSecret, currentUser) => {
  await updateQuickbooksCredentialsCallable({
    clientId,
    clientSecret,
    ...ownerAuthArgs(currentUser)
  });
};

export const getQuickbooksAuthUrl = async (currentUser) => {
  const response = await getQuickbooksAuthUrlCallable({
    ...ownerAuthArgs(currentUser)
  });
  return response.data.url;
};
