import { db } from '../firebase/config';
import { collection, getDocs, doc, getDoc, setDoc } from 'firebase/firestore';
import { startOfWeek, endOfWeek, format, addWeeks } from 'date-fns';

const CUSTOMER_RATES_COLLECTION = 'customerRates';

/**
 * Get customer (student) billing rate
 */
export const getCustomerRate = async (studentId) => {
  try {
    const rateRef = doc(db, CUSTOMER_RATES_COLLECTION, studentId);
    const rateDoc = await getDoc(rateRef);

    if (rateDoc.exists()) {
      return rateDoc.data();
    }

    // Return default rate if none set
    return {
      studentId,
      rate: 0,
      studentName: '',
      parentEmail: '',
      updatedAt: new Date().toISOString()
    };
  } catch (error) {
    console.error('Error getting customer rate:', error);
    return {
      studentId,
      rate: 0,
      studentName: '',
      parentEmail: '',
      updatedAt: new Date().toISOString()
    };
  }
};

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
    return {};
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
      rate: parseFloat(rate) || 0,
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
export const getCurrentWeek = () => {
  const now = new Date();
  const start = startOfWeek(now, { weekStartsOn: 1 }); // Monday
  const end = endOfWeek(now, { weekStartsOn: 1 }); // Sunday

  return {
    start,
    end,
    id: format(start, 'yyyy-MM-dd')
  };
};

/**
 * Generate customer billing report by student
 */
export const generateCustomerBillingReport = (entries, customerRates, weekRange) => {
  // Filter only completed tutoring entries with actual hours logged
  const tutoringEntries = entries.filter(entry => entry.type === 'tutoring' && entry.studentId && entry.clockOut && entry.totalHours > 0);

  // Group by student
  const studentBilling = {};

  tutoringEntries.forEach(entry => {
    const studentId = entry.studentId;
    const studentName = entry.studentName;

    if (!studentBilling[studentId]) {
      const customerRate = customerRates[studentId] || { rate: 0, parentEmail: '' };
      studentBilling[studentId] = {
        studentId,
        studentName,
        totalHours: 0,
        sessions: [],
        rate: customerRate.rate || 0,
        parentEmail: customerRate.parentEmail || '',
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

/**
 * Format billing data for display
 */
export const formatBillingData = (studentBilling) => {
  return Object.values(studentBilling).map(student => ({
    ...student,
    totalHours: parseFloat(student.totalHours.toFixed(2)),
    totalAmount: parseFloat(student.totalAmount.toFixed(2)),
    sessions: student.sessions.map(session => ({
      ...session,
      hours: parseFloat(session.hours.toFixed(2)),
      dateFormatted: format(new Date(session.date), 'MM/dd/yyyy h:mm a')
    }))
  }));
};
