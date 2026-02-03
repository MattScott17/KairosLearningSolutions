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
const DEFAULT_PAY_PERIOD_START = '2025-01-25';

/**
 * Round hours to the nearest 15 minutes (0.25 hour increments)
 */
export const roundToNearest15 = (hours) => Math.round(hours * 4) / 4;

/**
 * Clock in for tutoring or teaching
 */
export const clockIn = async (employeeId, employeeName, type, studentId = null, studentName = null, notes = '', referenceStartDate = null) => {
  try {
    // Check if already clocked in
    const activeEntry = await getActiveEntry(employeeId);
    if (activeEntry) {
      throw new Error('You are already clocked in. Please clock out first.');
    }

    const now = new Date();
    const payPeriodStart = getPayPeriodStart(now, referenceStartDate);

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
    const rawHours = (now - clockInTime) / 3600000;
    const totalHours = roundToNearest15(rawHours);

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
      const rawHours = (clockOut - clockIn) / 3600000;
      totalHours = roundToNearest15(rawHours);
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
 * Get pay period start date (bi-weekly from configurable reference date)
 * @param {Date} date - The date to find the pay period for
 * @param {string} referenceStartDate - Reference pay period start date (YYYY-MM-DD), e.g. '2025-01-25'
 */
export const getPayPeriodStart = (date = new Date(), referenceStartDate = null) => {
  const refDate = new Date(referenceStartDate || DEFAULT_PAY_PERIOD_START);
  // Use the reference date directly (no week alignment - owner sets exact start)
  let payPeriodStart = new Date(refDate);
  payPeriodStart.setHours(0, 0, 0, 0);

  const target = new Date(date);
  target.setHours(0, 0, 0, 0);

  // If target is before reference, go backwards
  if (isBefore(target, payPeriodStart)) {
    while (isAfter(payPeriodStart, target)) {
      payPeriodStart = addWeeks(payPeriodStart, -2);
    }
  } else {
    // Go forward until we find the period containing the target
    while (true) {
      const nextPeriod = addWeeks(payPeriodStart, 2);
      if (isAfter(nextPeriod, target) || nextPeriod.getTime() === target.getTime()) {
        // If target equals nextPeriod start, that's the start of the new period
        if (nextPeriod.getTime() === target.getTime()) {
          payPeriodStart = nextPeriod;
        }
        break;
      }
      payPeriodStart = nextPeriod;
    }
  }

  return format(payPeriodStart, 'yyyy-MM-dd');
};

/**
 * Get current pay period range
 * @param {string} referenceStartDate - Reference pay period start date (YYYY-MM-DD)
 */
export const getCurrentPayPeriod = (referenceStartDate = null) => {
  const now = new Date();
  const start = new Date(getPayPeriodStart(now, referenceStartDate));
  const end = addWeeks(start, 2);

  return {
    start,
    end,
    id: format(start, 'yyyy-MM-dd')
  };
};

/**
 * Get entries for current pay period
 * @param {string} referenceStartDate - Reference pay period start date (YYYY-MM-DD)
 */
export const getCurrentPayPeriodEntries = async (referenceStartDate = null) => {
  const { start, end } = getCurrentPayPeriod(referenceStartDate);
  return await getAllEntries(start, end);
};
