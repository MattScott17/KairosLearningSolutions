import { db } from '../firebase/config';
import {
  collection,
  addDoc,
  getDocs,
  query,
  where,
  orderBy,
  limit,
  updateDoc,
  deleteDoc,
  doc,
  getDoc,
  onSnapshot,
  Timestamp
} from 'firebase/firestore';
import { format, addWeeks, addMonths, isBefore, isAfter } from 'date-fns';
import { DateTime } from 'luxon';

const TIME_ENTRIES_COLLECTION = 'timeEntries';
const MAX_HOURS_BEFORE_AUTO_CLOCKOUT = 12;
const DEFAULT_PAY_PERIOD_START = '2025-01-26'; // Sunday
const DEFAULT_PAY_PERIOD_LENGTH = 14; // days
const DEFAULT_TIMEZONE = 'America/New_York';

/**
 * Get auto clock-out time in UTC based on timezone policy.
 * Whichever comes first:
 *   1. 11:59 PM local time on the day they clocked in
 *   2. 12 hours after clock-in
 */
export const getAutoClockOutTime = (clockInISO, timezone = DEFAULT_TIMEZONE) => {
  const tz = timezone || DEFAULT_TIMEZONE;
  const clockInUtc = DateTime.fromISO(clockInISO, { zone: 'utc' });
  const clockInLocal = clockInUtc.setZone(tz);

  const twelveHourCutoff = clockInLocal.plus({ hours: MAX_HOURS_BEFORE_AUTO_CLOCKOUT });
  const endOfDay = clockInLocal.set({ hour: 23, minute: 59, second: 0, millisecond: 0 });

  const autoLocal = twelveHourCutoff < endOfDay ? twelveHourCutoff : endOfDay;
  return autoLocal.toUTC().toJSDate();
};

/**
 * Parse a YYYY-MM-DD string as local midnight (not UTC)
 */
const parseLocalDate = (dateStr) => {
  const [y, m, d] = dateStr.split('-').map(Number);
  return new Date(y, m - 1, d);
};

/**
 * Advance a date by the pay period length
 */
const addPayPeriodLength = (date, lengthDays) => {
  if (lengthDays === 7) return addWeeks(date, 1);
  if (lengthDays === 14) return addWeeks(date, 2);
  // For monthly (30), use calendar month
  return addMonths(date, 1);
};

/**
 * Go back one pay period length
 */
const subtractPayPeriodLength = (date, lengthDays) => {
  if (lengthDays === 7) return addWeeks(date, -1);
  if (lengthDays === 14) return addWeeks(date, -2);
  return addMonths(date, -1);
};

/**
 * Round hours DOWN to the nearest 15 minutes (0.25 hour increments).
 * Used for tutoring entries only.
 */
export const roundToNearest15 = (hours) => Math.floor(hours * 4) / 4;

/**
 * Round hours to 2 decimal places for exact tracking.
 * Used for teaching and admin entries.
 */
export const roundToTwoDecimals = (hours) => Math.round(hours * 100) / 100;

/**
 * Pick rounding strategy based on entry type.
 */
export const roundHours = (hours, type) => {
  if (type === 'tutoring') return roundToNearest15(hours);
  return roundToTwoDecimals(hours);
};

/**
 * Clock in for tutoring or teaching
 */
export const clockIn = async (employeeId, employeeName, type, studentId = null, studentName = null, notes = '', referenceStartDate = null, payPeriodLengthDays = null) => {
  try {
    // Check if already clocked in
    const activeEntry = await getActiveEntry(employeeId);
    if (activeEntry) {
      throw new Error('You are already clocked in. Please clock out first.');
    }

    const now = new Date();
    const payPeriodStart = getPayPeriodStart(now, referenceStartDate, payPeriodLengthDays);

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
    const totalHours = roundHours(rawHours, entry.type);

    // If it rounds to 0 hours, still clock out to avoid stuck active entries
    if (totalHours <= 0) {
      const updateData = {
        clockOut: now.toISOString(),
        totalHours: 0
      };

      if (sessionNotes != null && sessionNotes.trim() !== '') {
        updateData.notes = sessionNotes.trim();
      }

      await updateDoc(entryRef, updateData);

      return {
        id: entryId,
        ...entry,
        clockOut: now.toISOString(),
        totalHours: 0
      };
    }

    const updateData = {
      clockOut: now.toISOString(),
      totalHours: totalHours
    };

    if (sessionNotes != null && sessionNotes.trim() !== '') {
      updateData.notes = sessionNotes.trim();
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
 * Auto clock out — whichever comes first:
 *   1. 11:59 PM on the day they clocked in
 *   2. 12 hours after clock-in
 */
export const checkAndAutoClockOut = async (entryId, timezone = null) => {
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

    const autoClockOutTime = getAutoClockOutTime(entry.clockIn, timezone || DEFAULT_TIMEZONE);

    if (now >= autoClockOutTime) {
      const rawHours = (autoClockOutTime - clockInTime) / 3600000;
      const totalHours = roundHours(rawHours, entry.type);

      await updateDoc(entryRef, {
        clockOut: autoClockOutTime.toISOString(),
        totalHours,
        isAutoClockOut: true
      });

      return {
        id: entryId,
        ...entry,
        clockOut: autoClockOutTime.toISOString(),
        totalHours,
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
export const getActiveEntry = async (employeeId, timezone = null) => {
  try {
    const q = query(
      collection(db, TIME_ENTRIES_COLLECTION),
      where('employeeId', '==', employeeId),
      where('clockOut', '==', null),
      orderBy('clockIn', 'desc'),
      limit(1)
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
    const autoClockOut = await checkAndAutoClockOut(entry.id, timezone || DEFAULT_TIMEZONE);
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
 * Get a single time entry by ID
 */
export const getEntryById = async (entryId) => {
  try {
    const entryRef = doc(db, TIME_ENTRIES_COLLECTION, entryId);
    const entryDoc = await getDoc(entryRef);
    if (!entryDoc.exists()) return null;
    return { id: entryDoc.id, ...entryDoc.data() };
  } catch (error) {
    console.error('Error getting entry by ID:', error);
    return null;
  }
};

/**
 * Subscribe to real-time updates for the active (not clocked out) entry.
 * Returns an unsubscribe function.
 */
export const subscribeToActiveEntry = (employeeId, callback, timezone = null) => {
  const q = query(
    collection(db, TIME_ENTRIES_COLLECTION),
    where('employeeId', '==', employeeId),
    where('clockOut', '==', null),
    orderBy('clockIn', 'desc'),
    limit(1)
  );

  const unsubscribe = onSnapshot(q, async (snapshot) => {
    if (snapshot.empty) {
      callback({ type: 'empty' });
      return;
    }

    const docSnap = snapshot.docs[0];
    const entry = { id: docSnap.id, ...docSnap.data() };

    // Check if auto clock-out deadline has passed (locally, no server read)
    const autoClockOutTime = getAutoClockOutTime(entry.clockIn, timezone || DEFAULT_TIMEZONE);

    if (new Date() >= autoClockOutTime) {
      const autoResult = await checkAndAutoClockOut(entry.id, timezone || DEFAULT_TIMEZONE);
      if (autoResult) {
        callback({ type: 'autoClockOut', entry: autoResult });
        return;
      }
    }

    callback({ type: 'active', entry });
  }, (error) => {
    console.error('Active entry listener error:', error);
    // Fallback to one-time fetch on error
    getActiveEntry(employeeId, timezone || DEFAULT_TIMEZONE).then((entry) => {
      if (entry && entry.isAutoClockOut) {
        callback({ type: 'autoClockOut', entry });
      } else if (entry) {
        callback({ type: 'active', entry });
      } else {
        callback({ type: 'empty' });
      }
    }).catch(() => callback({ type: 'empty' }));
  });

  return unsubscribe;
};

/**
 * Edit time entry (requires admin PIN and comment)
 */
export const deleteTimeEntry = async (entryId) => {
  const entryRef = doc(db, TIME_ENTRIES_COLLECTION, entryId);
  await deleteDoc(entryRef);
};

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

    // Calculate new total hours if clock times or type are updated
    const effectiveType = updates.type || entry.type;
    let totalHours = entry.totalHours;
    if (updates.clockIn || updates.clockOut || updates.type) {
      const clockIn = new Date(updates.clockIn || entry.clockIn);
      const clockOut = new Date(updates.clockOut || entry.clockOut);
      const rawHours = (clockOut - clockIn) / 3600000;
      totalHours = roundHours(rawHours, effectiveType);
    }

    // Capture previous values for audit trail
    const previousValues = {};
    for (const key of Object.keys(updates)) {
      if (entry[key] !== undefined) {
        previousValues[key] = entry[key];
      }
    }
    if (updates.clockIn || updates.clockOut || updates.type) {
      previousValues.totalHours = entry.totalHours;
    }

    const edit = {
      timestamp: new Date().toISOString(),
      editedBy,
      comment: comment.trim(),
      changes: updates,
      previous: previousValues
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
 * Get pay period start date from configurable reference date and length
 * @param {Date} date - The date to find the pay period for
 * @param {string} referenceStartDate - Reference pay period start date (YYYY-MM-DD)
 * @param {number} payPeriodLengthDays - Pay period length in days (7, 14, or 30)
 */
export const getPayPeriodStart = (date = new Date(), referenceStartDate = null, payPeriodLengthDays = null) => {
  const lengthDays = payPeriodLengthDays || DEFAULT_PAY_PERIOD_LENGTH;
  let payPeriodStart = parseLocalDate(referenceStartDate || DEFAULT_PAY_PERIOD_START);

  const target = new Date(date);
  target.setHours(0, 0, 0, 0);

  // If target is before reference, go backwards
  if (isBefore(target, payPeriodStart)) {
    while (isAfter(payPeriodStart, target)) {
      payPeriodStart = subtractPayPeriodLength(payPeriodStart, lengthDays);
    }
  } else {
    // Go forward until we find the period containing the target
    while (true) {
      const nextPeriod = addPayPeriodLength(payPeriodStart, lengthDays);
      if (isAfter(nextPeriod, target) || nextPeriod.getTime() === target.getTime()) {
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
 * @param {number} payPeriodLengthDays - Pay period length in days (7, 14, or 30)
 */
export const getCurrentPayPeriod = (referenceStartDate = null, payPeriodLengthDays = null) => {
  const lengthDays = payPeriodLengthDays || DEFAULT_PAY_PERIOD_LENGTH;
  const now = new Date();
  const start = parseLocalDate(getPayPeriodStart(now, referenceStartDate, lengthDays));
  const end = addPayPeriodLength(start, lengthDays);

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
export const getCurrentPayPeriodEntries = async (referenceStartDate = null, payPeriodLengthDays = null) => {
  const { start, end } = getCurrentPayPeriod(referenceStartDate, payPeriodLengthDays);
  return await getAllEntries(start, end);
};

/**
 * Get all pay periods from reference date to now (newest first)
 */
export const getAllPayPeriods = (referenceStartDate = null, payPeriodLengthDays = null) => {
  const lengthDays = payPeriodLengthDays || DEFAULT_PAY_PERIOD_LENGTH;
  const refDate = parseLocalDate(referenceStartDate || DEFAULT_PAY_PERIOD_START);

  const now = new Date();
  now.setHours(0, 0, 0, 0);

  const periods = [];
  let periodStart = new Date(refDate);

  while (isBefore(periodStart, now) || periodStart.getTime() === now.getTime()) {
    const periodEnd = addPayPeriodLength(periodStart, lengthDays);
    periods.push({
      start: new Date(periodStart),
      end: new Date(periodEnd),
      id: format(periodStart, 'yyyy-MM-dd')
    });
    periodStart = periodEnd;
  }

  return periods.reverse();
};

/**
 * Create a manual time entry (admin-only, bypasses clock in/out flow)
 */
export const createManualEntry = async (params, referenceStartDate = null, payPeriodLengthDays = null) => {
  try {
    const clockInDate = new Date(params.clockIn);
    const clockOutDate = new Date(params.clockOut);

    if (clockOutDate <= clockInDate) {
      throw new Error('Clock out time must be after clock in time.');
    }

    const rawHours = (clockOutDate - clockInDate) / 3600000;
    const totalHours = roundHours(rawHours, params.type);

    if (totalHours <= 0) {
      throw new Error('Duration is too short (rounds to 0 hours).');
    }

    const payPeriodId = getPayPeriodStart(clockInDate, referenceStartDate, payPeriodLengthDays);

    const entry = {
      employeeId: params.employeeId,
      employeeName: params.employeeName,
      type: params.type,
      studentId: params.studentId || null,
      studentName: params.studentName || null,
      notes: params.notes || '',
      clockIn: clockInDate.toISOString(),
      clockOut: clockOutDate.toISOString(),
      totalHours,
      payPeriodId,
      isAutoClockOut: false,
      isManualEntry: true,
      manualEntryCreatedBy: params.createdBy,
      edits: [],
      createdAt: new Date().toISOString()
    };

    const docRef = await addDoc(collection(db, TIME_ENTRIES_COLLECTION), entry);

    return {
      id: docRef.id,
      ...entry
    };
  } catch (error) {
    console.error('Error creating manual entry:', error);
    throw error;
  }
};
