import { db, functions } from '../firebase/config';
import { doc, getDoc, onSnapshot, setDoc } from 'firebase/firestore';
import { httpsCallable } from 'firebase/functions';
import { getCurrentDeviceId } from './authService';

const SETTINGS_DOC = 'appSettings';
const SETTINGS_COLLECTION = 'settings';

// The Resend API key is never stored on the publicly-readable settings doc
// (see firestore.rules) — it's written via this Cloud Function into a
// Cloud-Functions-only collection, and never read back to the client at
// all. The public settings doc only ever holds a `hasResendApiKey` boolean.
const updateResendApiKeyCallable = httpsCallable(functions, 'updateResendApiKey');
const updateQuickbooksCredentialsCallable = httpsCallable(functions, 'updateQuickbooksCredentials');
const getQuickbooksAuthUrlCallable = httpsCallable(functions, 'getQuickbooksAuthUrl');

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
  payPeriodStartDate: '2025-01-26',
  payPeriodLengthDays: 14,
  timezone: 'America/New_York',
  tutorSubjects: ['Math', 'Reading', 'Writing', 'Science', 'Test Prep', 'SAT Prep', 'School Work', 'Executive Functioning', 'Other']
};

/**
 * Get app settings
 */
export const getSettings = async () => {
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
 * Update app settings
 */
export const updateSettings = async (settings) => {
  try {
    const settingsRef = doc(db, SETTINGS_COLLECTION, SETTINGS_DOC);
    await setDoc(settingsRef, settings, { merge: true });
    return settings;
  } catch (error) {
    console.error('Error updating settings:', error);
    throw error;
  }
};

export const updateResendApiKey = async (apiKey, currentUser) => {
  await updateResendApiKeyCallable({
    apiKey,
    ownerUserId: currentUser?.role === 'owner' ? currentUser.id : null,
    deviceId: currentUser?.role === 'owner' ? getCurrentDeviceId() : null
  });
};

export const updateQuickbooksCredentials = async (clientId, clientSecret, currentUser) => {
  await updateQuickbooksCredentialsCallable({
    clientId,
    clientSecret,
    ownerUserId: currentUser?.role === 'owner' ? currentUser.id : null,
    deviceId: currentUser?.role === 'owner' ? getCurrentDeviceId() : null
  });
};

export const getQuickbooksAuthUrl = async (currentUser) => {
  const response = await getQuickbooksAuthUrlCallable({
    ownerUserId: currentUser?.role === 'owner' ? currentUser.id : null,
    deviceId: currentUser?.role === 'owner' ? getCurrentDeviceId() : null
  });
  return response.data.url;
};
