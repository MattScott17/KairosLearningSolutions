import { httpsCallable } from 'firebase/functions';
import { functions } from '../firebase/config';
import { ownerAuthArgs } from './authService';

const listEnrollmentsCallable = httpsCallable(functions, 'listEnrollments');
const getEnrollmentFamilySuggestionsCallable = httpsCallable(functions, 'getEnrollmentFamilySuggestions');
const enrollStudentCallable = httpsCallable(functions, 'enrollStudent');
const dropEnrollmentCallable = httpsCallable(functions, 'dropEnrollment');
const reinstateEnrollmentCallable = httpsCallable(functions, 'reinstateEnrollment');
const promoteWaitlistedEnrollmentCallable = httpsCallable(functions, 'promoteWaitlistedEnrollment');
const activateEnrollmentOverrideCallable = httpsCallable(functions, 'activateEnrollmentOverride');
const setEnrollmentBillingCallable = httpsCallable(functions, 'setEnrollmentBilling');
const recountClassSeatsCallable = httpsCallable(functions, 'recountClassSeats');
const waiveRegistrationFeeCallable = httpsCallable(functions, 'waiveRegistrationFee');
const reissueRegistrationFeeCallable = httpsCallable(functions, 'reissueRegistrationFee');
const listClassAuditEventsCallable = httpsCallable(functions, 'listClassAuditEvents');

// Resolves { class, enrollments } — each enrollment carries a plain-English
// `explanation: { code, message, blocked }` of why it is / isn't being billed.
export const listEnrollments = async (classId, currentUser) => {
  const response = await listEnrollmentsCallable({ classId, ...ownerAuthArgs(currentUser) });
  return response.data;
};

export const getEnrollmentFamilySuggestions = async (studentId, currentUser) => {
  const response = await getEnrollmentFamilySuggestionsCallable({ studentId, ...ownerAuthArgs(currentUser) });
  return response.data.suggestions || [];
};

// With { dryRun: true } nothing is written and the response carries the
// `consequence: { lines, primaryLabel }` to show before confirming.
export const enrollStudent = async (fields, currentUser) => {
  const response = await enrollStudentCallable({ ...fields, ...ownerAuthArgs(currentUser) });
  return response.data;
};

export const dropEnrollment = async (enrollmentId, currentUser) => {
  const response = await dropEnrollmentCallable({ enrollmentId, ...ownerAuthArgs(currentUser) });
  return response.data.enrollment;
};

export const reinstateEnrollment = async (enrollmentId, currentUser) => {
  const response = await reinstateEnrollmentCallable({ enrollmentId, ...ownerAuthArgs(currentUser) });
  return response.data;
};

// With { dryRun: true } nothing changes and this resolves
// { dryRun: true, hasSeat, consequence: { lines, primaryLabel } }; otherwise
// it resolves the promoted enrollment.
export const promoteWaitlistedEnrollment = async (enrollmentId, currentUser, { dryRun } = {}) => {
  const response = await promoteWaitlistedEnrollmentCallable({
    enrollmentId, ...(dryRun ? { dryRun: true } : {}), ...ownerAuthArgs(currentUser)
  });
  return dryRun ? response.data : response.data.enrollment;
};

// Sends a fresh registration fee invoice when the earlier one was voided in QuickBooks.
export const reissueRegistrationFee = async (enrollmentId, currentUser) => {
  const response = await reissueRegistrationFeeCallable({ enrollmentId, ...ownerAuthArgs(currentUser) });
  return response.data;
};

export const activateEnrollmentOverride = async (enrollmentId, reason, currentUser) => {
  const response = await activateEnrollmentOverrideCallable({ enrollmentId, reason, ...ownerAuthArgs(currentUser) });
  return response.data.enrollment;
};

export const setEnrollmentBilling = async (enrollmentId, enabled, currentUser) => {
  const response = await setEnrollmentBillingCallable({ enrollmentId, enabled, ...ownerAuthArgs(currentUser) });
  return response.data.enrollment;
};

export const recountClassSeats = async (classId, currentUser) => {
  const response = await recountClassSeatsCallable({ classId, ...ownerAuthArgs(currentUser) });
  return response.data;
};

export const waiveRegistrationFee = async (enrollmentId, reason, currentUser) => {
  const response = await waiveRegistrationFeeCallable({ enrollmentId, reason, ...ownerAuthArgs(currentUser) });
  return response.data;
};

// Exactly one of { enrollmentId, invoiceId, classId }.
export const listClassAuditEvents = async (filter, currentUser) => {
  const response = await listClassAuditEventsCallable({ ...filter, ...ownerAuthArgs(currentUser) });
  return response.data.events || [];
};
