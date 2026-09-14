import { db } from '../firebase/config';
import { collection, getDocs, doc, setDoc } from 'firebase/firestore';
import { format } from 'date-fns';
import { DateTime } from 'luxon';

const DEFAULT_TIMEZONE = 'America/New_York';

const CUSTOMER_RATES_COLLECTION = 'customerRates';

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
export const updateCustomerRate = async (studentId, studentName, rate, parentEmail = '') => {
  try {
    const rateRef = doc(db, CUSTOMER_RATES_COLLECTION, studentId);

    const rateData = {
      studentId,
      studentName,
      rate: Math.max(0, parseFloat(rate) || 0),
      parentEmail: parentEmail || '',
      updatedAt: new Date().toISOString()
    };

    await setDoc(rateRef, rateData);
    return rateData;
  } catch (error) {
    console.error('Error updating customer rate:', error);
    throw error;
  }
};

/**
 * Get current week range
 */
export const getCurrentWeek = (timezone) => {
  const zone = timezone || DEFAULT_TIMEZONE;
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
    id: format(start.toJSDate(), 'yyyy-MM-dd')
  };
};

/**
 * Generate customer billing report by student
 */
export const generateCustomerBillingReport = (entries, customerRates) => {
  // Filter only completed tutoring entries with actual hours logged
  const tutoringEntries = entries.filter(entry => entry.type === 'tutoring' && entry.studentId && entry.clockOut && entry.totalHours > 0);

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

    const hours = entry.totalHours || 0;
    studentBilling[studentId].totalHours += hours;
    studentBilling[studentId].sessions.push({
      date: entry.clockIn,
      tutor: entry.employeeName,
      hours: hours,
      notes: entry.notes || ''
    });
  });

  // Calculate total amounts
  Object.values(studentBilling).forEach(student => {
    student.totalAmount = student.totalHours * student.rate;
  });

  return studentBilling;
};

/**
 * Calculate total billing for all customers
 */
export const calculateTotalBilling = (studentBilling) => {
  let totalHours = 0;
  let totalAmount = 0;
  let totalStudents = Object.keys(studentBilling).length;

  Object.values(studentBilling).forEach(student => {
    totalHours += student.totalHours;
    totalAmount += student.totalAmount;
  });

  return {
    totalHours: parseFloat(totalHours.toFixed(2)),
    totalAmount: parseFloat(totalAmount.toFixed(2)),
    totalStudents
  };
};

