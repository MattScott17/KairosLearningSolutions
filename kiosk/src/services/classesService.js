import { httpsCallable } from 'firebase/functions';
import { functions } from '../firebase/config';
import { ownerAuthArgs } from './authService';

// classes is Cloud-Functions-only in firestore.rules — every operation is an
// owner-gated callable. All money and date text arrives pre-formatted from
// the server (see functions/classViews.js): money values are
// { cents, display, input }, and each class carries a `summary` of strings
// to render as-is. This client does no money arithmetic.
const getClassBillingConfigCallable = httpsCallable(functions, 'getClassBillingConfig');
const listClassesCallable = httpsCallable(functions, 'listClasses');
const createClassCallable = httpsCallable(functions, 'createClass');
const updateClassCallable = httpsCallable(functions, 'updateClass');
const cancelClassSessionCallable = httpsCallable(functions, 'cancelClassSession');
const setClassStatusCallable = httpsCallable(functions, 'setClassStatus');
const previewClassBillingCallable = httpsCallable(functions, 'previewClassBilling');
const getClassesAttentionCountsCallable = httpsCallable(functions, 'getClassesAttentionCounts');

export const getClassBillingConfig = async (currentUser) => {
  const response = await getClassBillingConfigCallable(ownerAuthArgs(currentUser));
  return response.data;
};

export const listClasses = async (currentUser) => {
  const response = await listClassesCallable(ownerAuthArgs(currentUser));
  return response.data.classes || [];
};

// `classInput.pricing.amount` is a plain string exactly as typed.
export const createClass = async (classInput, currentUser) => {
  const response = await createClassCallable({ class: classInput, ...ownerAuthArgs(currentUser) });
  return response.data.class;
};

// `seen` is the class as it was when its form opened, so a save can't undo
// what somebody else changed since.
export const updateClass = async (classId, classInput, currentUser, seen) => {
  const response = await updateClassCallable({ classId, class: classInput, seen, ...ownerAuthArgs(currentUser) });
  return response.data.class;
};

// Open / close / archive. Does not re-validate the rest of the class, so a
// class can always be closed even if its instructor or room has since gone.
export const setClassStatus = async (classId, status, currentUser) => {
  const response = await setClassStatusCallable({ classId, status, ...ownerAuthArgs(currentUser) });
  return response.data.class;
};

export const cancelClassSession = async (classId, date, cancelled, currentUser) => {
  const response = await cancelClassSessionCallable({ classId, date, cancelled, ...ownerAuthArgs(currentUser) });
  return response.data.class;
};

// Read-only. Resolves { valid: false, errors } or
// { valid: true, sessions, sentence, firstInvoice } — plain strings to show.
export const previewClassBilling = async (classInput, currentUser) => {
  const response = await previewClassBillingCallable({ class: classInput, ...ownerAuthArgs(currentUser) });
  return response.data;
};

export const getClassesAttentionCounts = async (currentUser) => {
  const response = await getClassesAttentionCountsCallable(ownerAuthArgs(currentUser));
  return response.data;
};
