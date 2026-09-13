import { httpsCallable } from 'firebase/functions';
import { functions } from '../firebase/config';
import { getCurrentDeviceId } from './authService';

// getWaiverSigningContext/signWaiverByToken are this app's first-ever
// unauthenticated callables — the token itself is the authorization, so no
// auth args are sent at all. getWaiverDownloadUrl/getStudentWaiverFlags are
// owner/staff-gated, matching the existing authArgs(currentUser) convention
// used throughout the other services.
const getWaiverSigningContextCallable = httpsCallable(functions, 'getWaiverSigningContext');
const signWaiverByTokenCallable = httpsCallable(functions, 'signWaiverByToken');
const getWaiverDownloadUrlCallable = httpsCallable(functions, 'getWaiverDownloadUrl');
const getStudentWaiverFlagsCallable = httpsCallable(functions, 'getStudentWaiverFlags');

const authArgs = (currentUser) => ({
  ownerUserId: currentUser?.id || null,
  deviceId: currentUser ? getCurrentDeviceId() : null
});

export const getWaiverSigningContext = async (token) => {
  const response = await getWaiverSigningContextCallable({ token });
  return response.data;
};

export const signWaiverByToken = async (fields) => {
  const response = await signWaiverByTokenCallable(fields);
  return response.data;
};

export const getWaiverDownloadUrl = async (studentId, docType, currentUser) => {
  const response = await getWaiverDownloadUrlCallable({ studentId, docType, ...authArgs(currentUser) });
  return response.data;
};

export const getStudentWaiverFlags = async (studentIds, currentUser) => {
  const response = await getStudentWaiverFlagsCallable({ studentIds, ...authArgs(currentUser) });
  return response.data.flags || {};
};
