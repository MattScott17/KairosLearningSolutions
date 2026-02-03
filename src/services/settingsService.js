import { db } from '../firebase/config';
import { doc, getDoc, setDoc } from 'firebase/firestore';

const SETTINGS_DOC = 'appSettings';
const SETTINGS_COLLECTION = 'settings';

/**
 * Get app settings
 */
export const getSettings = async () => {
  try {
    const settingsRef = doc(db, SETTINGS_COLLECTION, SETTINGS_DOC);
    const settingsDoc = await getDoc(settingsRef);

    if (settingsDoc.exists()) {
      return settingsDoc.data();
    }

    // Return defaults if no settings exist
    return {
      ownerEmail: '',
      payPeriodType: 'biweekly',
      payPeriodStartDate: '2025-01-25',
      timezone: 'America/New_York'
    };
  } catch (error) {
    console.error('Error getting settings:', error);
    return {
      ownerEmail: '',
      payPeriodType: 'biweekly',
      payPeriodStartDate: '2025-01-25',
      timezone: 'America/New_York'
    };
  }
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
