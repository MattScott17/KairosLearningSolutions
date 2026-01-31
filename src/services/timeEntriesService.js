import { db } from '../firebase/config';
import {
  collection,
  addDoc,
  getDocs,
  query,
  where,
  orderBy,
  updateDoc,
  doc,
  getDoc,
  Timestamp
} from 'firebase/firestore';
import { format, differenceInHours, addHours, startOfWeek, addWeeks, isBefore, isAfter } from 'date-fns';

const TIME_ENTRIES_COLLECTION = 'timeEntries';
const MAX_HOURS_BEFORE_AUTO_CLOCKOUT = 8;

/**
 * Clock in for tutoring or teaching
 */
export const clockIn = async (employeeId, employeeName, type, studentId = null, studentName = null, notes = '') => {
  try {
    // Check if already clocked in
    const activeEntry = await getActiveEntry(employeeId);
    if (activeEntry) {
      throw new Error('You are already clocked in. Please clock out first.');
    }

    const now = new Date();
    const payPeriodStart = getPayPeriodStart(now);

    const entry = {
      employeeId,
      employeeName,
      type, // 'tutoring' or 'teaching'
      studentId: studentId || null,
      studentName: studentName || null,
      notes: notes || '',
      clockIn: now.toISOString(),
      clockOut: null,
      totalHours: 0,
      payPeriodId: payPeriodStart,
      isAutoClockOut: false,
      edits: [],
      createdAt: now.toISOString()
    };

    const docRef = await addDoc(collection(db, TIME_ENTRIES_COLLECTION), entry);

    return {
      id: docRef.id,
      ...entry
    };
  } catch (error) {
    console.error('Error clocking in:', error);
    throw error;
  }
};

/**
 * Clock out
 */
export const clockOut = async (entryId, sessionNotes = null) => {
  try {
    const now = new Date();
    const entryRef = doc(db, TIME_ENTRIES_COLLECTION, entryId);
    const entryDoc = await getDoc(entryRef);

    if (!entryDoc.exists()) {
      throw new Error('Time entry not found');
    }

    const entry = entryDoc.data();
    const clockInTime = new Date(entry.clockIn);
    const hours = differenceInHours(now, clockInTime, { roundingMethod: 'ceil' });
    const totalHours = parseFloat((hours + (now - clockInTime - hours * 3600000) / 3600000).toFixed(2));

    const updateData = {
      clockOut: now.toISOString(),
      totalHours: totalHours
    };

    if (sessionNotes) {
      updateData.notes = sessionNotes;
    }

    await updateDoc(entryRef, updateData);

    return {
      id: entryId,
      ...entry,
      clockOut: now.toISOString(),
      totalHours
    };
  } catch (error) {
    console.error('Error clocking out:', error);
    throw error;
  }
};

/**
 * Auto clock out after 8 hours
 */
export const checkAndAutoClockOut = async (entryId) => {
  try {
    const entryRef = doc(db, TIME_ENTRIES_COLLECTION, entryId);
    const entryDoc = await getDoc(entryRef);

    if (!entryDoc.exists()) {
      return null;
    }

    const entry = entryDoc.data();
    if (entry.clockOut) {
      return null; // Already clocked out
    }

    const clockInTime = new Date(entry.clockIn);
    const now = new Date();
    const hoursElapsed = differenceInHours(now, clockInTime);

    if (hoursElapsed >= MAX_HOURS_BEFORE_AUTO_CLOCKOUT) {
      const autoClockOutTime = addHours(clockInTime, MAX_HOURS_BEFORE_AUTO_CLOCKOUT);

      await updateDoc(entryRef, {
        clockOut: autoClockOutTime.toISOString(),
        totalHours: MAX_HOURS_BEFORE_AUTO_CLOCKOUT,
        isAutoClockOut: true
      });

      return {
        id: entryId,
        ...entry,
        clockOut: autoClockOutTime.toISOString(),
        totalHours: MAX_HOURS_BEFORE_AUTO_CLOCKOUT,
        isAutoClockOut: true
      };
    }

    return null;
  } catch (error) {
    console.error('Error auto clocking out:', error);
    return null;
  }
};

/**
 * Get active (not clocked out) entry for employee
 */
export const getActiveEntry = async (employeeId) => {
  try {
    const q = query(
      collection(db, TIME_ENTRIES_COLLECTION),
      where('employeeId', '==', employeeId),
      where('clockOut', '==', null)
    );

    const querySnapshot = await getDocs(q);

    if (querySnapshot.empty) {
      return null;
    }

    const doc = querySnapshot.docs[0];
    const entry = {
      id: doc.id,
      ...doc.data()
    };

    // Check if needs auto clock-out
    const autoClockOut = await checkAndAutoClockOut(entry.id);
    if (autoClockOut) {
      return autoClockOut;
    }

    return entry;
  } catch (error) {
    console.error('Error getting active entry:', error);
    return null;
  }
};

/**
 * Edit time entry (requires admin PIN and comment)
 */
export const editTimeEntry = async (entryId, updates, adminPinVerified, comment, editedBy) => {
  if (!adminPinVerified) {
    throw new Error('Admin PIN verification required');
  }

  if (!comment || comment.trim() === '') {
    throw new Error('Comment is required for edits');
  }

  try {
    const entryRef = doc(db, TIME_ENTRIES_COLLECTION, entryId);
    const entryDoc = await getDoc(entryRef);

    if (!entryDoc.exists()) {
      throw new Error('Time entry not found');
    }

    const entry = entryDoc.data();

    // Calculate new total hours if clock times are updated
    let totalHours = entry.totalHours;
    if (updates.clockIn || updates.clockOut) {
      const clockIn = new Date(updates.clockIn || entry.clockIn);
      const clockOut = new Date(updates.clockOut || entry.clockOut);
      const hours = differenceInHours(clockOut, clockIn, { roundingMethod: 'ceil' });
      totalHours = parseFloat((hours + (clockOut - clockIn - hours * 3600000) / 3600000).toFixed(2));
    }

    const edit = {
      timestamp: new Date().toISOString(),
      editedBy,
      comment: comment.trim(),
      changes: updates
    };

    const edits = entry.edits || [];
    edits.push(edit);

    await updateDoc(entryRef, {
      ...updates,
      totalHours,
      edits,
      isAutoClockOut: false
    });

    return {
      id: entryId,
      ...entry,
      ...updates,
      totalHours,
      edits
    };
  } catch (error) {
    console.error('Error editing time entry:', error);
    throw error;
  }
};

/**
 * Get all time entries for an employee
 */
export const getEmployeeEntries = async (employeeId, startDate = null, endDate = null) => {
  try {
    let q = query(
      collection(db, TIME_ENTRIES_COLLECTION),
      where('employeeId', '==', employeeId),
      orderBy('clockIn', 'desc')
    );

    const querySnapshot = await getDocs(q);
    let entries = querySnapshot.docs.map(doc => ({
      id: doc.id,
      ...doc.data()
    }));

    // Filter by date range if provided
    if (startDate && endDate) {
      entries = entries.filter(entry => {
        const entryDate = new Date(entry.clockIn);
        return isAfter(entryDate, startDate) && isBefore(entryDate, endDate);
      });
    }

    return entries;
  } catch (error) {
    console.error('Error getting employee entries:', error);
    throw error;
  }
};

/**
 * Get all time entries for all employees (admin view)
 */
export const getAllEntries = async (startDate = null, endDate = null) => {
  try {
    const q = query(
      collection(db, TIME_ENTRIES_COLLECTION),
      orderBy('clockIn', 'desc')
    );

    const querySnapshot = await getDocs(q);
    let entries = querySnapshot.docs.map(doc => ({
      id: doc.id,
      ...doc.data()
    }));

    // Filter by date range if provided
    if (startDate && endDate) {
      entries = entries.filter(entry => {
        const entryDate = new Date(entry.clockIn);
        return isAfter(entryDate, startDate) && isBefore(entryDate, endDate);
      });
    }

    return entries;
  } catch (error) {
    console.error('Error getting all entries:', error);
    throw error;
  }
};

/**
 * Get pay period start date (bi-weekly, starting on Monday)
 */
export const getPayPeriodStart = (date = new Date()) => {
  // Bi-weekly pay periods starting from a reference date (first Monday of 2024)
  const referenceDate = new Date('2024-01-01'); // Adjust this to your actual pay period start
  const weekStart = startOfWeek(date, { weekStartsOn: 1 }); // Monday

  let payPeriodStart = startOfWeek(referenceDate, { weekStartsOn: 1 });

  while (isBefore(payPeriodStart, weekStart) || payPeriodStart.getTime() === weekStart.getTime()) {
    const nextPeriod = addWeeks(payPeriodStart, 2);
    if (isAfter(nextPeriod, weekStart)) {
      break;
    }
    payPeriodStart = nextPeriod;
  }

  return format(payPeriodStart, 'yyyy-MM-dd');
};

/**
 * Get current pay period range
 */
export const getCurrentPayPeriod = () => {
  const now = new Date();
  const start = new Date(getPayPeriodStart(now));
  const end = addWeeks(start, 2);

  return {
    start,
    end,
    id: format(start, 'yyyy-MM-dd')
  };
};

/**
 * Get entries for current pay period
 */
export const getCurrentPayPeriodEntries = async () => {
  const { start, end } = getCurrentPayPeriod();
  return await getAllEntries(start, end);
};
