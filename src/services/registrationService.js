import { httpsCallable } from 'firebase/functions';
import { functions } from '../firebase/config';

// PUBLIC, unauthenticated callables behind /register — the parent reaches
// them from the school's website, so no auth args are sent (same as
// waiverService's token calls). The server answers every well-formed
// submission identically; this service never learns whether the email was a
// known customer.
const listOpenClassesCallable = httpsCallable(functions, 'listOpenClasses');
const submitRegistrationCallable = httpsCallable(functions, 'submitRegistration');

// Resolves [{ id, name, description, grades, schedule, dates, price,
// registrationFee, isFull }] — all strings, already formatted.
export const listOpenClasses = async () => {
  const response = await listOpenClassesCallable({});
  return response.data.classes || [];
};

// `website` is the honeypot field; real visitors never fill it.
export const submitRegistration = async (fields) => {
  const response = await submitRegistrationCallable(fields);
  return response.data;
};
