// Firebase callable errors carry the server's HttpsError code as
// "functions/<code>"; field-level validation messages ride along in
// error.details.fields (see prepareClassValue / parsePublicRegistration in
// functions/index.js). Codes whose SDK message is generic are mapped to a
// plain sentence; the server's own message is kept for actionable codes.
const FRIENDLY_MESSAGES = {
  internal: 'Something went wrong on our side. Please try again in a moment.',
  unknown: 'Something went wrong on our side. Please try again in a moment.',
  'data-loss': 'Something went wrong on our side. Please try again in a moment.',
  'deadline-exceeded': 'That took too long or the service is busy. Check the list before trying again \u2014 it may have gone through.',
  unavailable: 'That took too long or the service is busy. Check the list before trying again \u2014 it may have gone through.',
  unauthenticated: "You don't have permission to do that. Sign in again and retry.",
  'permission-denied': "You don't have permission to do that. Sign in again and retry."
};

export const getCallableErrorInfo = (error) => {
  const code = String(error?.code || '').replace(/^functions\//, '');
  return {
    code,
    message: FRIENDLY_MESSAGES[code] || error?.message || 'Something went wrong. Please try again.',
    fields: (error?.details && typeof error.details === 'object' && error.details.fields) || {}
  };
};
