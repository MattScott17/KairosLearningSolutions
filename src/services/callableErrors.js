// Firebase callable errors carry the server's HttpsError code as
// "functions/<code>"; field-level validation messages ride along in
// error.details.fields (see prepareClassValue / parsePublicRegistration in
// functions/index.js).
export const getCallableErrorInfo = (error) => ({
  code: String(error?.code || '').replace(/^functions\//, ''),
  message: error?.message || 'Something went wrong. Please try again.',
  fields: (error?.details && typeof error.details === 'object' && error.details.fields) || {}
});
