import { httpsCallable } from 'firebase/functions';
import { functions } from '../firebase/config';
import { getCurrentDeviceId } from './authService';

// getPaymentLinkContext/attachPaymentMethodByToken are public, unauthenticated
// callables — the link token itself is the authorization, matching
// getWaiverSigningContext/signWaiverByToken's model exactly. The rest are
// owner/staff-gated, matching the existing authArgs(currentUser) convention.
const getPaymentLinkContextCallable = httpsCallable(functions, 'getPaymentLinkContext');
const attachPaymentMethodByTokenCallable = httpsCallable(functions, 'attachPaymentMethodByToken');
const attachPaymentMethodForLeadCallable = httpsCallable(functions, 'attachPaymentMethodForLead');
const logAlternatePaymentMethodCallable = httpsCallable(functions, 'logAlternatePaymentMethod');
const resendPaymentMethodLinkCallable = httpsCallable(functions, 'resendPaymentMethodLink');
const getFamilyPaymentStatusCallable = httpsCallable(functions, 'getFamilyPaymentStatus');
const backfillPaymentMethodRequestsCallable = httpsCallable(functions, 'backfillPaymentMethodRequests');

const authArgs = (currentUser) => ({
  ownerUserId: currentUser?.id || null,
  deviceId: currentUser ? getCurrentDeviceId() : null
});

export const getPaymentLinkContext = async (token) => {
  const response = await getPaymentLinkContextCallable({ token });
  return response.data;
};

export const attachPaymentMethodByToken = async ({ token, intuitToken, paymentType }) => {
  const response = await attachPaymentMethodByTokenCallable({ token, intuitToken, paymentType });
  return response.data;
};

export const attachPaymentMethodForLead = async ({ leadId, intuitToken, paymentType }, currentUser) => {
  const response = await attachPaymentMethodForLeadCallable({ leadId, intuitToken, paymentType, ...authArgs(currentUser) });
  return response.data;
};

export const logAlternatePaymentMethod = async (leadId, note, currentUser) => {
  const response = await logAlternatePaymentMethodCallable({ leadId, note, ...authArgs(currentUser) });
  return response.data;
};

export const resendPaymentMethodLink = async (leadId, currentUser) => {
  const response = await resendPaymentMethodLinkCallable({ leadId, ...authArgs(currentUser) });
  return response.data;
};

export const getFamilyPaymentStatus = async (emails, currentUser) => {
  const response = await getFamilyPaymentStatusCallable({ emails, ...authArgs(currentUser) });
  return response.data.statuses || {};
};

export const backfillPaymentMethodRequests = async (currentUser) => {
  const response = await backfillPaymentMethodRequestsCallable({ ...authArgs(currentUser) });
  return response.data;
};
