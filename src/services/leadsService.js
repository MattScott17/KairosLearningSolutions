import { httpsCallable } from 'firebase/functions';
import { functions } from '../firebase/config';
import { getCurrentDeviceId } from './authService';

// leads has no direct client read/write access (firestore.rules) — every
// operation goes through one of these owner-gated callables instead of a
// Firestore SDK call.
const listLeadsCallable = httpsCallable(functions, 'listLeads');
const createLeadCallable = httpsCallable(functions, 'createLead');
const sendWaiverEmailCallable = httpsCallable(functions, 'sendWaiverEmail');
const markLeadScheduledCallable = httpsCallable(functions, 'markLeadScheduled');
const markLeadTourScheduledCallable = httpsCallable(functions, 'markLeadTourScheduled');
const markLeadLostCallable = httpsCallable(functions, 'markLeadLost');
const markWaiverSignedCallable = httpsCallable(functions, 'markWaiverSigned');
const addLeadToSystemOnlyCallable = httpsCallable(functions, 'addLeadToSystemOnly');
const confirmLeadSchedulingCallable = httpsCallable(functions, 'confirmLeadScheduling');

// Matches the ownerUserId/deviceId shape every other owner-gated callable in
// this app uses (see authService.js's deactivateAccount/reactivateAccount).
const authArgs = (currentUser) => ({
  ownerUserId: currentUser?.id || null,
  deviceId: currentUser ? getCurrentDeviceId() : null
});

export const listLeads = async (currentUser) => {
  const response = await listLeadsCallable(authArgs(currentUser));
  return response.data.leads || [];
};

export const createLead = async (fields, currentUser) => {
  const response = await createLeadCallable({ ...fields, ...authArgs(currentUser) });
  return response.data;
};

export const sendWaiverEmail = async (leadId, currentUser) => {
  const response = await sendWaiverEmailCallable({ leadId, ...authArgs(currentUser) });
  return response.data;
};

export const markLeadScheduled = async (leadId, scheduledTutor, scheduledAt, currentUser) => {
  const response = await markLeadScheduledCallable({ leadId, scheduledTutor, scheduledAt, ...authArgs(currentUser) });
  return response.data;
};

export const markLeadTourScheduled = async (leadId, tourAt, currentUser) => {
  const response = await markLeadTourScheduledCallable({ leadId, tourAt, ...authArgs(currentUser) });
  return response.data;
};

export const markLeadLost = async (leadId, currentUser) => {
  const response = await markLeadLostCallable({ leadId, ...authArgs(currentUser) });
  return response.data;
};

export const markWaiverSigned = async (leadId, currentUser) => {
  const response = await markWaiverSignedCallable({ leadId, ...authArgs(currentUser) });
  return response.data;
};

export const addLeadToSystemOnly = async (leadId, currentUser) => {
  const response = await addLeadToSystemOnlyCallable({ leadId, ...authArgs(currentUser) });
  return response.data;
};

export const confirmLeadScheduling = async (leadId, scheduledTutor, scheduledTutorEmail, scheduledAt, currentUser) => {
  const response = await confirmLeadSchedulingCallable({
    leadId,
    scheduledTutor,
    scheduledTutorEmail,
    scheduledAt,
    ...authArgs(currentUser)
  });
  return response.data;
};
