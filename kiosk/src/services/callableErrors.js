// What to tell someone when a request fails. Every screen asks here.
//
// Our server writes its refusals as full sentences ("Invalid admin PIN."), so
// those are shown as they are. Anything else (dropped wifi, a timeout, a crash)
// arrives as one bare word like "internal" and gets a plain sentence instead.
const LOST = "That didn't go through. Check your connection and try again in a moment.";
const MAYBE = 'That took too long or the service is busy. Check the list before trying again: it may have gone through.';
const REFUSED = "You don't have permission to do that. Sign in again and retry.";
const PLAIN = {
  internal: LOST,
  unknown: LOST,
  'data-loss': LOST,
  'deadline-exceeded': MAYBE,
  unavailable: MAYBE,
  unauthenticated: REFUSED,
  'permission-denied': REFUSED
};

const isSentence = (text) => /\S\s+\S/.test(text);

const messageFor = (error, fallback) => {
  const rawCode = String(error?.code || '');
  const text = String(error?.message || '');
  const fromServer = rawCode.startsWith('functions/');
  // A coding mistake or a failed fetch says nothing useful to the person.
  const ours = !rawCode && !(error instanceof TypeError || error instanceof ReferenceError);
  if ((fromServer || ours) && isSentence(text)) return text;
  return PLAIN[rawCode.replace(/^functions\//, '')] || fallback;
};

// The server's field by field problems ride along in error.details.fields.
export const getCallableErrorInfo = (error, fallback = 'Something went wrong. Please try again.') => ({
  code: String(error?.code || '').replace(/^functions\//, ''),
  message: messageFor(error, fallback),
  fields: (error?.details && typeof error.details === 'object' && error.details.fields) || {}
});

export const errorText = (error, fallback) => getCallableErrorInfo(error, fallback).message;
