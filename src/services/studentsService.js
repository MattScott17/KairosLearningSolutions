import { httpsCallable } from 'firebase/functions';
import { functions } from '../firebase/config';
import { staffAuthArgs, ownerAuthArgs } from './authService';
import { getCallableErrorInfo } from './callableErrors';

// students/{id} is Cloud-Functions-only (firestore.rules): this app has no
// Firebase Auth, so a public read exposed every child's name to anyone with
// the app's public config, and a public write let anyone rename a student
// (a name that is copied onto QuickBooks invoices). Every read and write now
// goes through these callables, which check the staff session server-side.
const listStudentsCallable = httpsCallable(functions, 'listStudents');
const addStudentCallable = httpsCallable(functions, 'addStudent');
const renameStudentCallable = httpsCallable(functions, 'renameStudent');
const archiveStudentCallable = httpsCallable(functions, 'archiveStudent');
const reactivateStudentCallable = httpsCallable(functions, 'reactivateStudent');

// Keep the server's message for validation errors ("Student with this name
// already exists") and a plain sentence for the generic ones.
const rethrow = (error) => {
  console.error('Student request failed:', error);
  throw new Error(getCallableErrorInfo(error).message);
};

/**
 * Add a new student (any signed-in staff member).
 */
export const addStudent = async (firstName, lastName, currentUser) => {
  try {
    const response = await addStudentCallable({
      firstName: String(firstName || ''),
      lastName: String(lastName || ''),
      ...staffAuthArgs(currentUser)
    });
    return response.data;
  } catch (error) {
    return rethrow(error);
  }
};

/**
 * Get all active students, sorted by name.
 * Rethrows rather than returning [] — a silent empty list is
 * indistinguishable from "no active students" and would make a billing
 * report or student picker look correctly empty when the read failed.
 */
export const getActiveStudents = async (currentUser) => {
  try {
    const response = await listStudentsCallable(staffAuthArgs(currentUser));
    return response.data.students || [];
  } catch (error) {
    return rethrow(error);
  }
};

// How often a long-open kiosk refreshes its student list. It also refreshes
// whenever the tab regains focus.
const STUDENT_REFRESH_MS = 60 * 1000;

// Near-live student list: a kiosk can stay open for a long shift, and a
// one-shot list would keep a since-archived student selectable (and
// submittable on a clock-in) until the page remounts. Replaces the old
// Firestore onSnapshot listener, which needed public read access.
export const subscribeToActiveStudents = (currentUser, callback) => {
  let stopped = false;
  let inFlight = false;

  const refresh = async () => {
    if (stopped || inFlight) return;
    inFlight = true;
    try {
      const students = await getActiveStudents(currentUser);
      if (!stopped) callback(students);
    } catch (error) {
      console.error('Active students refresh error:', error);
    } finally {
      inFlight = false;
    }
  };

  const onVisible = () => {
    if (document.visibilityState === 'visible') refresh();
  };

  refresh();
  const timer = setInterval(refresh, STUDENT_REFRESH_MS);
  document.addEventListener('visibilitychange', onVisible);
  window.addEventListener('focus', refresh);

  return () => {
    stopped = true;
    clearInterval(timer);
    document.removeEventListener('visibilitychange', onVisible);
    window.removeEventListener('focus', refresh);
  };
};

/**
 * Get all students (active and archived) for admin management. Owner only.
 */
export const getAllStudents = async (currentUser) => {
  try {
    const response = await listStudentsCallable({ includeArchived: true, ...ownerAuthArgs(currentUser) });
    return response.data.students || [];
  } catch (error) {
    return rethrow(error);
  }
};

/**
 * Archive a student (soft delete). Owner only.
 */
export const archiveStudent = async (studentId, currentUser) => {
  try {
    await archiveStudentCallable({ studentId, ...ownerAuthArgs(currentUser) });
  } catch (error) {
    rethrow(error);
  }
};

/**
 * Rename a student (correct a typo'd name entered at creation). Owner only.
 * Only the display name fields change — the doc id stays put, and past time
 * entries keep their own stored studentName.
 */
export const renameStudent = async (studentId, firstName, lastName, currentUser) => {
  const trimmedFirst = String(firstName || '').trim();
  const trimmedLast = String(lastName || '').trim();
  if (!trimmedFirst || !trimmedLast) {
    throw new Error('First and last name are required');
  }
  try {
    await renameStudentCallable({ studentId, firstName: trimmedFirst, lastName: trimmedLast, ...ownerAuthArgs(currentUser) });
  } catch (error) {
    rethrow(error);
  }
};

/**
 * Reactivate a student. Owner only.
 */
export const reactivateStudent = async (studentId, currentUser) => {
  try {
    await reactivateStudentCallable({ studentId, ...ownerAuthArgs(currentUser) });
  } catch (error) {
    rethrow(error);
  }
};
