import { db, functions } from '../firebase/config';
import { collection, getDocs, doc, getDoc } from 'firebase/firestore';
import { httpsCallable } from 'firebase/functions';
import { getCurrentDeviceId } from './authService';

const RATES_COLLECTION = 'rates';

// Writes go through this owner-gated Cloud Function, not a direct
// setDoc — rates/{id} is Cloud-Functions-only in firestore.rules: a direct
// client write would let anyone with the app's public web config set any
// employee's pay rate to anything with no authorization.
const updateEmployeeRateCallable = httpsCallable(functions, 'updateEmployeeRate');

/**
 * Get employee rates
 */
export const getEmployeeRates = async (employeeId) => {
  try {
    const ratesRef = doc(db, RATES_COLLECTION, employeeId);
    const ratesDoc = await getDoc(ratesRef);

    if (ratesDoc.exists()) {
      return ratesDoc.data();
    }

    // Return default rates if none set
    return {
      employeeId,
      tutoringRate: 0,
      teachingRate: 0,
      adminRate: 0,
      updatedAt: new Date().toISOString()
    };
  } catch (error) {
    console.error('Error getting employee rates:', error);
    // Rethrow rather than returning all-zero rates — a silent $0/hr default
    // here is indistinguishable from "rates deliberately set to 0" and would
    // make a transient Firestore error look like this employee is unpaid.
    throw error;
  }
};

/**
 * Update employee rates
 */
export const updateEmployeeRates = async (employeeId, tutoringRate, teachingRate, adminRate, currentUser = null) => {
  try {
    const response = await updateEmployeeRateCallable({
      employeeId,
      tutoringRate,
      teachingRate,
      adminRate,
      ownerUserId: currentUser?.role === 'owner' ? currentUser.id : null,
      deviceId: currentUser?.role === 'owner' ? getCurrentDeviceId() : null
    });
    return response.data;
  } catch (error) {
    console.error('Error updating employee rates:', error);
    throw error;
  }
};

/**
 * Get all employee rates
 */
export const getAllRates = async () => {
  try {
    const ratesSnapshot = await getDocs(collection(db, RATES_COLLECTION));
    const rates = {};

    ratesSnapshot.forEach((doc) => {
      rates[doc.id] = doc.data();
    });

    return rates;
  } catch (error) {
    console.error('Error getting all rates:', error);
    // Rethrow rather than returning {} — see getEmployeeRates above.
    throw error;
  }
};

