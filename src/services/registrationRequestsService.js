import { httpsCallable } from 'firebase/functions';
import { functions } from '../firebase/config';
import { ownerAuthArgs } from './authService';

// The staff inbox: every online registration waits here until an admin
// approves it (nothing is enrolled automatically).
const listRegistrationRequestsCallable = httpsCallable(functions, 'listRegistrationRequests');
const resolveRegistrationRequestCallable = httpsCallable(functions, 'resolveRegistrationRequest');

// Resolves [{ id, email, contactName, contactPhone, studentName, classes,
// reasonText, knownStudents: [{ id, name }], createdAt }].
export const listRegistrationRequests = async (currentUser) => {
  const response = await listRegistrationRequestsCallable(ownerAuthArgs(currentUser));
  return response.data.requests || [];
};

// action: 'approve' (optionally with studentId from knownStudents) |
// 'convert' (make an intake lead) | 'dismiss'.
// `approve` with { dryRun: true } writes nothing and resolves
// { dryRun, newStudent, studentName, outcomes: [{ classId, className,
// outcome, consequence: { lines, primaryLabel } }] } — what approving would
// do, class by class — so staff see the consequences before confirming.
export const resolveRegistrationRequest = async (requestId, action, fields, currentUser) => {
  const response = await resolveRegistrationRequestCallable({
    requestId, action, ...(fields || {}), ...ownerAuthArgs(currentUser)
  });
  return response.data;
};
