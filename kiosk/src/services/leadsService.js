import { httpsCallable } from 'firebase/functions';
import { functions } from '../firebase/config';
import { staffAuthArgs as authArgs } from './authService';

// leads has no direct client read/write access (firestore.rules) — every
// operation goes through one of these owner-gated callables instead of a
// Firestore SDK call.
const listLeadsCallable = httpsCallable(functions, 'listLeads');
const createLeadCallable = httpsCallable(functions, 'createLead');
const updateLeadCallable = httpsCallable(functions, 'updateLead');
const sendWaiverEmailCallable = httpsCallable(functions, 'sendWaiverEmail');
const markLeadScheduledCallable = httpsCallable(functions, 'markLeadScheduled');
const markLeadTourScheduledCallable = httpsCallable(functions, 'markLeadTourScheduled');
const markLeadLostCallable = httpsCallable(functions, 'markLeadLost');
const reactivateLeadCallable = httpsCallable(functions, 'reactivateLead');
const confirmLeadSchedulingCallable = httpsCallable(functions, 'confirmLeadScheduling');

export const listLeads = async (currentUser) => {
  const response = await listLeadsCallable(authArgs(currentUser));
  return response.data.leads || [];
};

export const createLead = async (fields, currentUser) => {
  const response = await createLeadCallable({ ...fields, ...authArgs(currentUser) });
  return response.data;
};

// `seen` is what the form showed when it was opened, so a save can't undo
// something another person changed since.
export const updateLead = async (leadId, fields, currentUser, seen) => {
  const response = await updateLeadCallable({ leadId, ...fields, seen, ...authArgs(currentUser) });
  return response.data;
};

export const sendWaiverEmail = async (leadId, currentUser) => {
  const response = await sendWaiverEmailCallable({ leadId, ...authArgs(currentUser) });
  return response.data;
};

export const markLeadScheduled = async (leadId, scheduledTutor, scheduledTutorId, scheduledAt, currentUser) => {
  const response = await markLeadScheduledCallable({ leadId, scheduledTutor, scheduledTutorId, scheduledAt, ...authArgs(currentUser) });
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

export const reactivateLead = async (leadId, currentUser) => {
  const response = await reactivateLeadCallable({ leadId, ...authArgs(currentUser) });
  return response.data;
};

export const confirmLeadScheduling = async (leadId, scheduledTutor, scheduledTutorId, scheduledTutorEmail, scheduledAt, currentUser) => {
  const response = await confirmLeadSchedulingCallable({
    leadId,
    scheduledTutor,
    scheduledTutorId,
    scheduledTutorEmail,
    scheduledAt,
    ...authArgs(currentUser)
  });
  return response.data;
};
