import { db, functions } from '../firebase/config';
import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  orderBy,
  query,
  where
} from 'firebase/firestore';
import { httpsCallable } from 'firebase/functions';
import { addDays, format, isAfter, isBefore } from 'date-fns';
import { DateTime } from 'luxon';
import { getCurrentDeviceId } from './authService';

const TIME_ENTRIES_COLLECTION = 'timeEntries';
const deleteTimeEntryCallable = httpsCallable(functions, 'deleteTimeEntry');
const MAX_HOURS_BEFORE_AUTO_CLOCKOUT = 12;
const DEFAULT_PAY_PERIOD_START = '2025-01-26';
const DEFAULT_PAY_PERIOD_LENGTH = 14;

// A zero/negative length would make the while loops in getPayPeriodStart
// step away from (or never past) the target date and spin forever.
const resolvePayPeriodLength = (payPeriodLengthDays) => (
  Number.isInteger(payPeriodLengthDays) && payPeriodLengthDays > 0
    ? payPeriodLengthDays
    : DEFAULT_PAY_PERIOD_LENGTH
);
const DEFAULT_TIMEZONE = Intl.DateTimeFormat().resolvedOptions().timeZone;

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

// A plain day-count step works for any payPeriodLengthDays (7, 14, or a
// genuine custom value) — the previous version only special-cased 7/14 and
// silently fell back to "one calendar month" for anything else, ignoring
// the actual configured length entirely.
const addPayPeriodLength = (date, lengthDays) => addDays(date, lengthDays);

const subtractPayPeriodLength = (date, lengthDays) => addDays(date, -lengthDays);

export const roundToNearest15 = (hours) => Math.floor(hours * 4) / 4;

export const roundToTwoDecimals = (hours) => Math.round(hours * 100) / 100;

export const roundHours = (hours, type) => {
  if (type === 'tutoring') return roundToNearest15(hours);
  return roundToTwoDecimals(hours);
};

// clockIn/clockOut run server-side (Cloud Functions, Admin SDK) rather than
// as direct client Firestore writes: timeEntries is the app's payroll data,
// and a direct client write had no way to verify the caller actually is the
// employee being clocked in — anyone with the app's public Firebase config
// could fabricate or alter any employee's paid hours. The Cloud Function
// verifies the caller's own session (status/activeDeviceId, which are
// themselves Cloud-Functions-only — see the sessions security fix) before
// touching timeEntries at all.
const clockInCallable = httpsCallable(functions, 'clockIn');
const clockOutCallable = httpsCallable(functions, 'clockOut');
const createManualEntryCallable = httpsCallable(functions, 'createManualEntry');
const editTimeEntryCallable = httpsCallable(functions, 'editTimeEntry');

export const clockIn = async (
  employeeId,
  employeeName,
  type,
  studentId = null,
  studentName = null,
  notes = ''
) => {
  const response = await clockInCallable({
    employeeId,
    employeeName,
    type,
    studentId,
    studentName,
    notes,
    deviceId: getCurrentDeviceId()
  });
  return response.data;
};

export const clockOut = async (entryId, sessionNotes = null) => {
  try {
    const response = await clockOutCallable({
      entryId,
      sessionNotes,
      deviceId: getCurrentDeviceId()
    });
    return response.data;
  } catch (error) {
    console.error('Error clocking out:', error);
    throw error;
  }
};

const checkAndAutoClockOutCallable = httpsCallable(functions, 'checkAndAutoClockOut');

export const checkAndAutoClockOut = async (entryId) => {
  try {
    const response = await checkAndAutoClockOutCallable({
      entryId,
      deviceId: getCurrentDeviceId()
    });
    return response.data;
  } catch (error) {
    console.error('Error auto clocking out:', error);
    return null;
  }
};

export const getActiveEntry = async (employeeId, timezone = null, { throwOnError = false } = {}) => {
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
    if (throwOnError) throw error;
    return null;
  }
};

// Throws on a read failure (e.g. offline) instead of returning null, so
// callers can tell "confirmed gone" apart from "couldn't check" — those need
// very different handling when this backs an active clock-in/out decision.
export const getEntryById = async (entryId) => {
  const entryRef = doc(db, TIME_ENTRIES_COLLECTION, entryId);
  const entryDoc = await getDoc(entryRef);
  if (!entryDoc.exists()) return null;
  return { id: entryDoc.id, ...entryDoc.data() };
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
    // A snapshot error (commonly a dropped connection) doesn't mean the
    // entry is gone — only report 'empty' once a direct read confirms that.
    // Otherwise report 'error' so the caller can leave its current state
    // alone rather than treating "couldn't check" as "clocked out."
    getActiveEntry(employeeId, timezone || DEFAULT_TIMEZONE, { throwOnError: true })
      .then((entry) => {
        if (entry && entry.isAutoClockOut) {
          callback({ type: 'autoClockOut', entry });
        } else if (entry) {
          callback({ type: 'active', entry });
        } else {
          callback({ type: 'empty' });
        }
      })
      .catch(() => callback({ type: 'error' }));
  });

  return unsubscribe;
};

// Firestore rules deny direct client deletes on timeEntries, so this always
// goes through the deleteTimeEntry Cloud Function, which requires owner
// authorization and archives the entry (with who/why) before removing it.
export const deleteTimeEntry = async (entryId, reason, currentUser) => {
  const response = await deleteTimeEntryCallable({
    entryId,
    reason,
    ownerUserId: currentUser?.role === 'owner' ? currentUser.id : null,
    deviceId: currentUser?.role === 'owner' ? getCurrentDeviceId() : null
  });
  return response.data;
};

// currentUser (an owner with an active session) and adminPin (a freshly
// entered admin PIN, e.g. an employee confirming their own auto-clock-out)
// are alternate ways to authorize — mirrors getAuthorizedOwner's two paths
// server-side. Real server-side verification replaces what used to be a
// bare `adminPinVerified` boolean the caller supplied with no proof at all.
export const editTimeEntry = async (entryId, updates, comment, editedBy, currentUser = null, adminPin = null) => {
  const response = await editTimeEntryCallable({
    entryId,
    updates,
    comment,
    editedBy,
    adminPin,
    ownerUserId: currentUser?.role === 'owner' ? currentUser.id : null,
    deviceId: currentUser?.role === 'owner' ? getCurrentDeviceId() : null
  });
  return response.data;
};

const isWithinRange = (entryDate, startDate, endDate) => (
  !isBefore(entryDate, startDate) && isBefore(entryDate, endDate)
);

export const getEmployeeEntries = async (employeeId, startDate = null, endDate = null) => {
  try {
    const constraints = [
      collection(db, TIME_ENTRIES_COLLECTION),
      where('employeeId', '==', employeeId)
    ];

    if (startDate && endDate) {
      constraints.push(where('clockIn', '>=', startDate.toISOString()));
      constraints.push(where('clockIn', '<', endDate.toISOString()));
    }
    constraints.push(orderBy('clockIn', 'desc'));

    const q = query(...constraints);
    const querySnapshot = await getDocs(q);
    let entries = querySnapshot.docs.map((snapshot) => ({
      id: snapshot.id,
      ...snapshot.data()
    }));

    if (startDate && endDate) {
      entries = entries.filter((entry) => isWithinRange(new Date(entry.clockIn), startDate, endDate));
    }

    return entries;
  } catch (error) {
    console.error('Error getting employee entries:', error);
    throw error;
  }
};

export const getAllEntries = async (startDate = null, endDate = null) => {
  try {
    const constraints = [collection(db, TIME_ENTRIES_COLLECTION)];

    if (startDate && endDate) {
      constraints.push(where('clockIn', '>=', startDate.toISOString()));
      constraints.push(where('clockIn', '<', endDate.toISOString()));
    }
    constraints.push(orderBy('clockIn', 'desc'));

    const q = query(...constraints);
    const querySnapshot = await getDocs(q);
    let entries = querySnapshot.docs.map((snapshot) => ({
      id: snapshot.id,
      ...snapshot.data()
    }));

    if (startDate && endDate) {
      entries = entries.filter((entry) => isWithinRange(new Date(entry.clockIn), startDate, endDate));
    }

    return entries;
  } catch (error) {
    console.error('Error getting all entries:', error);
    throw error;
  }
};

export const getPayPeriodStart = (date = new Date(), referenceStartDate = null, payPeriodLengthDays = null) => {
  const lengthDays = resolvePayPeriodLength(payPeriodLengthDays);
  let payPeriodStart = parseLocalDate(referenceStartDate || DEFAULT_PAY_PERIOD_START);

  const target = new Date(date);
  target.setHours(0, 0, 0, 0);

  // Without this, a malformed `date` or `referenceStartDate` (e.g. a
  // corrupted Firestore settings doc, or an invalid clockIn string reaching
  // this via createManualEntry) produces an Invalid Date whose comparisons
  // against `payPeriodStart` are always false — the while loops below would
  // then advance forever and hang the tab/function.
  if (Number.isNaN(target.getTime()) || Number.isNaN(payPeriodStart.getTime())) {
    throw new Error('Invalid date provided for pay period calculation.');
  }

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
  const lengthDays = resolvePayPeriodLength(payPeriodLengthDays);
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
  const lengthDays = resolvePayPeriodLength(payPeriodLengthDays);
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

export const createManualEntry = async (params, currentUser) => {
  const response = await createManualEntryCallable({
    employeeId: params.employeeId,
    employeeName: params.employeeName,
    type: params.type,
    studentId: params.studentId,
    studentName: params.studentName,
    clockIn: params.clockIn,
    clockOut: params.clockOut,
    notes: params.notes,
    createdBy: params.createdBy,
    ownerUserId: currentUser?.role === 'owner' ? currentUser.id : null,
    deviceId: currentUser?.role === 'owner' ? getCurrentDeviceId() : null
  });
  return response.data;
};
