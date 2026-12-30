import { db, functions } from '../firebase/config';
import { collection, getDocs } from 'firebase/firestore';
import { httpsCallable } from 'firebase/functions';
import { DateTime } from 'luxon';
import { ownerAuthArgs } from './authService';
import { businessZone } from '@shared/time-zone.mjs';
import { billedHoursOf, isFinished } from '@shared/hours.mjs';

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
export const updateCustomerRate = async (studentId, studentName, rate, parentEmail = '', currentUser = null) => {
  try {
    const response = await updateCustomerRateCallable({
      studentId,
      studentName,
      rate,
      parentEmail,
      ...ownerAuthArgs(currentUser)
    });
    return response.data;
  } catch (error) {
    console.error('Error updating customer rate:', error);
    throw error;
  }
};

/**
 * Get current week range
 */
export const getCurrentWeek = (timezone) => {
  const zone = businessZone(timezone);
  // Week boundaries computed in the studio's configured timezone, not the
  // admin's browser-local zone — otherwise a session logged near either edge
  // of the week can land in the wrong week's billing report (or be missed
  // entirely) when the two zones differ, the same class of bug already fixed
  // for pay-period bucketing and the calendar view.
  const now = DateTime.now().setZone(zone);
  const start = now.startOf('week'); // Luxon weeks start Monday
  const end = now.endOf('week');

  return {
    start: start.toJSDate(),
    end: end.toJSDate(),
    id: start.toISODate()
  };
};

/**
 * Generate customer billing report by student
 */
export const generateCustomerBillingReport = (entries, customerRates) => {
  // Only finished sessions with something to bill. Families are billed in
  // 15 minute steps, so this is billedHours, not the hours staff are paid.
  const tutoringEntries = entries.filter((entry) => entry.studentId && isFinished(entry) && billedHoursOf(entry) > 0);

  // Group by student
  const studentBilling = {};

  tutoringEntries.forEach(entry => {
    const studentId = entry.studentId;
    const studentName = entry.studentName;

    if (!studentBilling[studentId]) {
      const customerRate = customerRates[studentId];
      studentBilling[studentId] = {
        studentId,
        studentName,
        totalHours: 0,
        sessions: [],
        rate: customerRate?.rate || 0,
        parentEmail: customerRate?.parentEmail || '',
        // No rate doc at all (vs. a rate deliberately set to 0) means this
        // student was never configured for billing — flag it so a real
        // customer's hours don't get quietly reported/emailed as a $0.00
        // invoice with nothing calling out that the rate was never set.
        rateConfigured: Boolean(customerRate),
        totalAmount: 0
      };
    }

    const student = studentBilling[studentId];
    const hours = billedHoursOf(entry);
    student.totalHours += hours;
    student.sessions.push({
      date: entry.clockIn,
      tutor: entry.employeeName,
      hours: hours,
      // Each session is billed at a whole-cent amount so the per-session
      // lines on screen/CSV always sum exactly to the student's total.
      amount: Math.round(hours * student.rate * 100) / 100,
      notes: entry.notes || ''
    });
  });

  // Student total = sum of the rounded session amounts, accumulated in integer
  // cents so float drift can't make it disagree with the itemised lines.
  Object.values(studentBilling).forEach(student => {
    const totalCents = student.sessions.reduce((sum, s) => sum + Math.round(s.amount * 100), 0);
    student.totalAmount = totalCents / 100;
  });

  return studentBilling;
};

/**
 * Calculate total billing for all customers
 */
export const calculateTotalBilling = (studentBilling) => {
  let totalHours = 0;
  let totalCents = 0;
  let totalStudents = Object.keys(studentBilling).length;

  Object.values(studentBilling).forEach(student => {
    totalHours += student.totalHours;
    totalCents += Math.round(student.totalAmount * 100);
  });

  return {
    totalHours: parseFloat(totalHours.toFixed(2)),
    totalAmount: totalCents / 100,
    totalStudents
  };
};

