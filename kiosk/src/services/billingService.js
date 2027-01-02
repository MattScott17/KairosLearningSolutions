import { db, functions } from '../firebase/config';
import { collection, getDocs } from 'firebase/firestore';
import { httpsCallable } from 'firebase/functions';
import { ownerAuthArgs } from './authService';

const CUSTOMER_RATES_COLLECTION = 'customerRates';

// Writes go through this owner-gated Cloud Function, not a direct
// setDoc — customerRates/{id} is Cloud-Functions-only in firestore.rules
// (see the comment there): a direct client write would let anyone with the
// app's public web config silently corrupt the customer billing report.
const updateCustomerRateCallable = httpsCallable(functions, 'updateCustomerRate');

/**
 * Get all customer rates
 */
export const getAllCustomerRates = async () => {
  try {
    const ratesSnapshot = await getDocs(collection(db, CUSTOMER_RATES_COLLECTION));
    const rates = {};

    ratesSnapshot.forEach((doc) => {
      rates[doc.id] = doc.data();
    });

    return rates;
  } catch (error) {
    console.error('Error getting all customer rates:', error);
    // Rethrow rather than returning {} — a silent empty result here is
    // indistinguishable from "no rates configured" and would make every
    // student's billing report show "No rate set — not billed" with no
    // indication the read actually failed.
    throw error;
  }
};

/**
 * Update customer billing rate
 */
export const updateCustomerRate = async (studentId, studentName, rate, parentEmail = '', currentUser = null, seen = null) => {
  try {
    const response = await updateCustomerRateCallable({
      studentId,
      studentName,
      rate,
      parentEmail,
      seen,
      ...ownerAuthArgs(currentUser)
    });
    return response.data;
  } catch (error) {
    console.error('Error updating customer rate:', error);
    throw error;
  }
};
