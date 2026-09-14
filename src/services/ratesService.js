import { db } from '../firebase/config';
import { collection, getDocs, doc, getDoc, setDoc } from 'firebase/firestore';

const RATES_COLLECTION = 'rates';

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
export const updateEmployeeRates = async (employeeId, tutoringRate, teachingRate, adminRate) => {
  try {
    const ratesRef = doc(db, RATES_COLLECTION, employeeId);

    const ratesData = {
      employeeId,
      tutoringRate: Math.max(0, parseFloat(tutoringRate) || 0),
      teachingRate: Math.max(0, parseFloat(teachingRate) || 0),
      adminRate: Math.max(0, parseFloat(adminRate) || 0),
      updatedAt: new Date().toISOString()
    };

    await setDoc(ratesRef, ratesData);
    return ratesData;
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

