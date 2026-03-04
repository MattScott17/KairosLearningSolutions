import { db } from '../firebase/config';
import { collection, addDoc, getDocs, query, where, updateDoc, doc, getDoc, setDoc } from 'firebase/firestore';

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
    return {
      employeeId,
      tutoringRate: 0,
      teachingRate: 0,
      adminRate: 0,
      updatedAt: new Date().toISOString()
    };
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
      tutoringRate: parseFloat(tutoringRate) || 0,
      teachingRate: parseFloat(teachingRate) || 0,
      adminRate: parseFloat(adminRate) || 0,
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
    return {};
  }
};

/**
 * Calculate pay for time entries
 */
export const calculatePay = (entries, rates) => {
  let totalPay = 0;
  let tutoringPay = 0;
  let teachingPay = 0;
  let adminPay = 0;

  entries.forEach(entry => {
    const employeeRates = rates[entry.employeeId];
    if (!employeeRates) return;

    const hours = entry.totalHours || 0;

    if (entry.type === 'tutoring') {
      const pay = hours * employeeRates.tutoringRate;
      tutoringPay += pay;
      totalPay += pay;
    } else if (entry.type === 'teaching') {
      const pay = hours * employeeRates.teachingRate;
      teachingPay += pay;
      totalPay += pay;
    } else if (entry.type === 'admin') {
      const pay = hours * (employeeRates.adminRate || 0);
      adminPay += pay;
      totalPay += pay;
    }
  });

  return {
    totalPay: parseFloat(totalPay.toFixed(2)),
    tutoringPay: parseFloat(tutoringPay.toFixed(2)),
    teachingPay: parseFloat(teachingPay.toFixed(2)),
    adminPay: parseFloat(adminPay.toFixed(2))
  };
};
