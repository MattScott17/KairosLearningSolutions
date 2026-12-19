// Formats a real instant (an ISO timestamp), not a yyyy-MM-dd class date, so
// building a Date is fine. Returns null when missing or unparseable.
export const formatInstant = (value) => {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toLocaleString();
};

export default formatInstant;
