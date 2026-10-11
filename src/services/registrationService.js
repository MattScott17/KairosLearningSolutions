import { httpsCallable } from 'firebase/functions';
import { functions } from '../firebase/config';

// PUBLIC, unauthenticated callables behind /register — the parent reaches
// them from the school's website, so no auth args are sent (same as
// waiverService's token calls). The server answers every well-formed
// submission identically; this service never learns whether the email was a
// known customer.
const listOpenClassesCallable = httpsCallable(functions, 'listOpenClasses');
const submitRegistrationCallable = httpsCallable(functions, 'submitRegistration');

// Resolves { classes, invoicing }. `classes` is [{ id, name, description,
// grades, schedule, dates, price, registrationFee, isFull }] — all strings,
// already formatted; registrationFee is null when fee levels aren't saved.
// `invoicing` is true only when invoicing is on and fee levels are saved.
export const listOpenClasses = async () => {
  const response = await listOpenClassesCallable({});
  const data = response.data || {};
  return {
    classes: Array.isArray(data.classes) ? data.classes : [],
    invoicing: Boolean(data.invoicing)
  };
};

// `website` is the honeypot field; real visitors never fill it.
export const submitRegistration = async (fields) => {
  const response = await submitRegistrationCallable(fields);
  return response.data;
};
