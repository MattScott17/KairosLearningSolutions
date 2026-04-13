import { db } from '../firebase/config';
import {
  addDoc,
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  orderBy,
  query,
  runTransaction,
  updateDoc,
  where
} from 'firebase/firestore';
import { addMonths, addWeeks, format, isAfter, isBefore } from 'date-fns';
import { DateTime } from 'luxon';

const TIME_ENTRIES_COLLECTION = 'timeEntries';
const SESSIONS_COLLECTION = 'sessions';
const MAX_HOURS_BEFORE_AUTO_CLOCKOUT = 12;
const DEFAULT_PAY_PERIOD_START = '2025-01-26';
const DEFAULT_PAY_PERIOD_LENGTH = 14;
const DEFAULT_TIMEZONE = Intl.DateTimeFormat().resolvedOptions().timeZone;

const getSessionRef = (employeeId) => doc(db, SESSIONS_COLLECTION, employeeId);

export const getAutoClockOutDetails = (clockInISO, timezone = DEFAULT_TIMEZONE) => {
  const tz = timezone || DEFAULT_TIMEZONE;
  const clockInUtc = DateTime.fromISO(clockInISO, { zone: 'utc' });
  const clockInLocal = clockInUtc.setZone(tz);

  const twelveHourCutoff = clockInLocal.plus({ hours: MAX_HOURS_BEFORE_AUTO_CLOCKOUT });
  const endOfDay = clockInLocal.set({ hour: 23, minute: 59, second: 0, millisecond: 0 });
  const useTwelveHourLimit = twelveHourCutoff < endOfDay;
  const autoLocal = useTwelveHourLimit ? twelveHourCutoff : endOfDay;

  return {
    autoClockOutTime: autoLocal.toUTC().toJSDate(),
    autoClockOutDeadline: autoLocal.toUTC().toISO(),
    autoClockOutReason: useTwelveHourLimit ? 'twelve_hour_limit' : 'end_of_day',
    autoClockOutLabel: useTwelveHourLimit ? '12-hour limit' : '11:59 PM cutoff'
  };
};

export const getAutoClockOutTime = (clockInISO, timezone = DEFAULT_TIMEZONE) => {
  return getAutoClockOutDetails(clockInISO, timezone).autoClockOutTime;
};

export const getAutoClockOutMessage = (entry) => {
  if (!entry?.clockOut) {
    return 'You were automatically clocked out.';
  }

  const effectiveTime = format(new Date(entry.clockOut), 'h:mm a');
  if (entry.autoClockOutReason === 'end_of_day') {
    return `You were automatically clocked out at ${effectiveTime} because your session reached the 11:59 PM cutoff.`;
  }

  return `You were automatically clocked out at ${effectiveTime} because your session reached the 12-hour limit.`;
};

const parseLocalDate = (dateStr) => {
  const [y, m, d] = dateStr.split('-').map(Number);
  return new Date(y, m - 1, d);
};

const addPayPeriodLength = (date, lengthDays) => {
  if (lengthDays === 7) return addWeeks(date, 1);
  if (lengthDays === 14) return addWeeks(date, 2);
  return addMonths(date, 1);
};

const subtractPayPeriodLength = (date, lengthDays) => {
  if (lengthDays === 7) return addWeeks(date, -1);
  if (lengthDays === 14) return addWeeks(date, -2);
  return addMonths(date, -1);
};

export const roundToNearest15 = (hours) => Math.floor(hours * 4) / 4;

export const roundToTwoDecimals = (hours) => Math.round(hours * 100) / 100;

export const roundHours = (hours, type) => {
  if (type === 'tutoring') return roundToNearest15(hours);
  return roundToTwoDecimals(hours);
};

const buildClosedEntryData = (entry, clockOutISO, sessionNotes = null, extraFields = {}) => {
  const clockInTime = new Date(entry.clockIn);
  const clockOutTime = new Date(clockOutISO);
  const rawHours = (clockOutTime - clockInTime) / 3600000;
  const totalHours = Math.max(0, roundHours(rawHours, entry.type));
  const updateData = {
    clockOut: clockOutISO,
    totalHours,
    ...extraFields
  };

  if (sessionNotes != null && sessionNotes.trim() !== '') {
    updateData.notes = sessionNotes.trim();
  }

  return updateData;
};

const clearSessionActiveEntry = (transaction, sessionSnap, entryId, atISO) => {
  if (!sessionSnap.exists()) return;

  const sessionData = sessionSnap.data();
  if (sessionData.activeEntryId !== entryId) return;

  transaction.set(sessionSnap.ref, {
    activeEntryId: null,
    activeEntryStartedAt: null,
    lastClockActionAt: atISO
  }, { merge: true });
};

export const clockIn = async (
  employeeId,
  employeeName,
  type,
  studentId = null,
  studentName = null,
  notes = '',
  referenceStartDate = null,
  payPeriodLengthDays = null
) => {
  try {
    const existingEntry = await getActiveEntry(employeeId);
    if (existingEntry && !existingEntry.clockOut) {
      throw new Error('You are already clocked in. Please clock out first.');
    }

    const now = new Date();
    const nowISO = now.toISOString();
    const payPeriodStart = getPayPeriodStart(now, referenceStartDate, payPeriodLengthDays);
    const entryRef = doc(collection(db, TIME_ENTRIES_COLLECTION));
    const sessionRef = getSessionRef(employeeId);

    const entry = {
      employeeId,
      employeeName,
      type,
      studentId: studentId || null,
      studentName: studentName || null,
      notes: notes || '',
      clockIn: nowISO,
      clockOut: null,
      totalHours: 0,
      payPeriodId: payPeriodStart,
      isAutoClockOut: false,
      autoClockOutReason: null,
      autoClockOutDeadline: null,
      clockOutReason: null,
      closedBy: null,
      edits: [],
      createdAt: nowISO
    };

    await runTransaction(db, async (transaction) => {
      const sessionSnap = await transaction.get(sessionRef);
      const sessionData = sessionSnap.exists() ? sessionSnap.data() : {};
      const activeEntryId = sessionData.activeEntryId || null;

      if (activeEntryId) {
        const activeEntryRef = doc(db, TIME_ENTRIES_COLLECTION, activeEntryId);
        const activeEntrySnap = await transaction.get(activeEntryRef);
        if (activeEntrySnap.exists() && !activeEntrySnap.data().clockOut) {
          throw new Error('You are already clocked in. Please clock out first.');
        }
      }

      transaction.set(entryRef, entry);
      transaction.set(sessionRef, {
        activeEntryId: entryRef.id,
        activeEntryStartedAt: nowISO,
        lastClockActionAt: nowISO
      }, { merge: true });
    });

    return {
      id: entryRef.id,
      ...entry
    };
  } catch (error) {
    console.error('Error clocking in:', error);
    throw error;
  }
};

export const clockOut = async (entryId, sessionNotes = null) => {
  try {
    let closedEntry = null;

    await runTransaction(db, async (transaction) => {
      const entryRef = doc(db, TIME_ENTRIES_COLLECTION, entryId);
      const entryDoc = await transaction.get(entryRef);

      if (!entryDoc.exists()) {
        throw new Error('Time entry not found');
      }

      const entry = entryDoc.data();
      if (entry.clockOut) {
        closedEntry = { id: entryId, ...entry };
        return;
      }

      const nowISO = new Date().toISOString();
      const sessionRef = getSessionRef(entry.employeeId);
      const sessionSnap = await transaction.get(sessionRef);
      const updateData = buildClosedEntryData(entry, nowISO, sessionNotes, {
        isAutoClockOut: false,
        autoClockOutReason: null,
        autoClockOutDeadline: null,
        clockOutReason: 'manual_clock_out',
        closedBy: 'user'
      });

      transaction.update(entryRef, updateData);
      clearSessionActiveEntry(transaction, sessionSnap, entryId, nowISO);

      closedEntry = {
        id: entryId,
        ...entry,
        ...updateData
      };
    });

    return closedEntry;
  } catch (error) {
    console.error('Error clocking out:', error);
    throw error;
  }
};

export const checkAndAutoClockOut = async (entryId, timezone = null) => {
  try {
    let autoClosedEntry = null;

    await runTransaction(db, async (transaction) => {
      const entryRef = doc(db, TIME_ENTRIES_COLLECTION, entryId);
      const entryDoc = await transaction.get(entryRef);

      if (!entryDoc.exists()) {
        return;
      }

      const entry = entryDoc.data();
      if (entry.clockOut) {
        return;
      }

      const autoDetails = getAutoClockOutDetails(entry.clockIn, timezone || DEFAULT_TIMEZONE);
      if (new Date() < autoDetails.autoClockOutTime) {
        return;
      }

      const sessionRef = getSessionRef(entry.employeeId);
      const sessionSnap = await transaction.get(sessionRef);
      const updateData = buildClosedEntryData(entry, autoDetails.autoClockOutTime.toISOString(), null, {
        isAutoClockOut: true,
        autoClockOutReason: autoDetails.autoClockOutReason,
        autoClockOutDeadline: autoDetails.autoClockOutDeadline,
        clockOutReason: autoDetails.autoClockOutReason,
        closedBy: 'system'
      });

      transaction.update(entryRef, updateData);
      clearSessionActiveEntry(transaction, sessionSnap, entryId, autoDetails.autoClockOutDeadline);

      autoClosedEntry = {
        id: entryId,
        ...entry,
        ...updateData
      };
    });

    return autoClosedEntry;
  } catch (error) {
    console.error('Error auto clocking out:', error);
    return null;
  }
};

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

    const snapshot = querySnapshot.docs[0];
    const entry = {
      id: snapshot.id,
      ...snapshot.data()
    };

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
    const effectiveType = updates.type || entry.type;
    let totalHours = entry.totalHours;
    if (updates.clockIn || updates.clockOut || updates.type) {
      const clockInValue = new Date(updates.clockIn || entry.clockIn);
      const clockOutValue = new Date(updates.clockOut || entry.clockOut);
      const rawHours = (clockOutValue - clockInValue) / 3600000;
      totalHours = roundHours(rawHours, effectiveType);
    }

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
      isAutoClockOut: false,
      autoClockOutReason: null,
      autoClockOutDeadline: null,
      clockOutReason: updates.clockOut || entry.clockOut ? 'admin_edit' : entry.clockOutReason || null,
      closedBy: updates.clockOut || entry.clockOut ? 'admin' : entry.closedBy || null
    });

    return {
      id: entryId,
      ...entry,
      ...updates,
      totalHours,
      edits,
      isAutoClockOut: false,
      autoClockOutReason: null,
      autoClockOutDeadline: null
    };
  } catch (error) {
    console.error('Error editing time entry:', error);
    throw error;
  }
};

export const getEmployeeEntries = async (employeeId, startDate = null, endDate = null) => {
  try {
    const q = query(
      collection(db, TIME_ENTRIES_COLLECTION),
      where('employeeId', '==', employeeId),
      orderBy('clockIn', 'desc')
    );

    const querySnapshot = await getDocs(q);
    let entries = querySnapshot.docs.map((snapshot) => ({
      id: snapshot.id,
      ...snapshot.data()
    }));

    if (startDate && endDate) {
      entries = entries.filter((entry) => {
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

export const getAllEntries = async (startDate = null, endDate = null) => {
  try {
    const q = query(
      collection(db, TIME_ENTRIES_COLLECTION),
      orderBy('clockIn', 'desc')
    );

    const querySnapshot = await getDocs(q);
    let entries = querySnapshot.docs.map((snapshot) => ({
      id: snapshot.id,
      ...snapshot.data()
    }));

    if (startDate && endDate) {
      entries = entries.filter((entry) => {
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

export const getPayPeriodStart = (date = new Date(), referenceStartDate = null, payPeriodLengthDays = null) => {
  const lengthDays = payPeriodLengthDays || DEFAULT_PAY_PERIOD_LENGTH;
  let payPeriodStart = parseLocalDate(referenceStartDate || DEFAULT_PAY_PERIOD_START);

  const target = new Date(date);
  target.setHours(0, 0, 0, 0);

  if (isBefore(target, payPeriodStart)) {
    while (isAfter(payPeriodStart, target)) {
      payPeriodStart = subtractPayPeriodLength(payPeriodStart, lengthDays);
    }
  } else {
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

export const getCurrentPayPeriodEntries = async (referenceStartDate = null, payPeriodLengthDays = null) => {
  const { start, end } = getCurrentPayPeriod(referenceStartDate, payPeriodLengthDays);
  return getAllEntries(start, end);
};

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
      autoClockOutReason: null,
      autoClockOutDeadline: null,
      clockOutReason: 'manual_entry',
      closedBy: 'admin',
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
