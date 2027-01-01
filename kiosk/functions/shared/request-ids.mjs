// What can name a database record: text with no slash, not "." or "..", and
// not __wrapped__, which the database keeps for itself.
const isRecordId = (value) => (
  typeof value === 'string' && value.length <= 1000 && !value.includes('/') && !/^(\.{1,2}|__.*__)$/.test(value.trim())
);

const isMissing = (value) => value === null || value === undefined;

// The first field ending in Id (or named id) that can't be one, or the first
// Ids list holding one that can't. Null when all are fine. Blank and missing
// are left for each function to explain.
export const badIdField = (data) => (
  Object.entries(data && typeof data === 'object' ? data : {}).find(([field, value]) => (
    (/(^i|I)d$/.test(field) && !isMissing(value) && !isRecordId(value))
    || (/Ids$/.test(field) && Array.isArray(value) && value.some((id) => !isMissing(id) && !isRecordId(id)))
  ))?.[0] ?? null
);
