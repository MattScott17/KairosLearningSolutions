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
import { autoClockOut, autoClockOutLabel } from '@shared/hours.mjs';
import { timeText } from '@shared/format.mjs';
import { getCurrentDeviceId, keepFunctionsWarm, ownerAuthArgs } from './authService';

const TIME_ENTRIES_COLLECTION = 'timeEntries';
const deleteTimeEntryCallable = httpsCallable(functions, 'deleteTimeEntry');

export const getAutoClockOutTime = (clockInISO, timezone) => autoClockOut(clockInISO, timezone).at;

export const getAutoClockOutMessage = (entry, timezone) => {
  if (!entry?.clockOut) {
    return 'You were automatically clocked out.';
  }
  return `You were automatically clocked out at ${timeText(entry.clockOut, timezone)} because ${autoClockOutLabel(entry.autoClockOutReason)}.`;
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

// Warms clockIn/clockOut while the Dashboard is open — see keepFunctionsWarm
// for why an empty-payload ping is safe (both reject it before touching data).
export const keepClockFunctionsWarm = () => keepFunctionsWarm([clockInCallable, clockOutCallable]);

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

export const getActiveEntry = async (employeeId, { throwOnError = false } = {}) => {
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

    const autoClockOut = await checkAndAutoClockOut(entry.id);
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
    const autoClockOutTime = getAutoClockOutTime(entry.clockIn, timezone);

    if (new Date() >= autoClockOutTime) {
      const autoResult = await checkAndAutoClockOut(entry.id);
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
    getActiveEntry(employeeId, { throwOnError: true })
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
    ...ownerAuthArgs(currentUser)
  });
  return response.data;
};

const restoreTimeEntryCallable = httpsCallable(functions, 'restoreTimeEntry');

// The entries owners deleted last, newest first.
export const getDeletedEntries = async () => {
  const snapshot = await getDocs(query(collection(db, 'deletedTimeEntries'), orderBy('deletedAt', 'desc'), limit(50)));
  return snapshot.docs.map((docSnap) => ({ id: docSnap.id, ...docSnap.data() }));
};

export const restoreTimeEntry = async (entryId, currentUser) => {
  const response = await restoreTimeEntryCallable({ entryId, ...ownerAuthArgs(currentUser) });
  return response.data;
};

// currentUser (an owner with an active session) and adminPin (a freshly
// entered admin PIN, e.g. an employee confirming their own auto-clock-out)
// are alternate ways to authorize — mirrors requireOwner's two paths
// server-side. Real server-side verification replaces what used to be a
// bare `adminPinVerified` boolean the caller supplied with no proof at all.
export const editTimeEntry = async (entryId, updates, comment, editedBy, currentUser = null, adminPin = null) => {
  const response = await editTimeEntryCallable({
    entryId,
    updates,
    comment,
    editedBy,
    adminPin,
    ...ownerAuthArgs(currentUser)
  });
  return response.data;
};

const isWithinRange = (entryDate, startDate, endDate) => (
  entryDate >= startDate && entryDate < endDate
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
    ...ownerAuthArgs(currentUser)
  });
  return response.data;
};
