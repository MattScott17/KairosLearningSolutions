// Two people have the same form open. Each form sends what it showed when it
// was opened (`seen`) along with what it wants saved (`sent`), and this works
// out what to keep: a box nobody touched never puts an old value back, and a
// box both people changed is reported instead of overwritten.

const isBlank = (value) => value === null || value === undefined || value === '';

// Same value, whatever order an object's keys are in. Empty counts as empty.
export const sameValue = (a, b) => {
  if (a === b || (isBlank(a) && isBlank(b))) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || isBlank(a) || isBlank(b)) return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length
    && keys.every((key) => Object.prototype.hasOwnProperty.call(b, key) && sameValue(a[key], b[key]));
};

// { values, conflicts }. A field never saved before can't be in conflict.
export const mergeEdits = (current, seen, sent) => {
  const values = { ...sent };
  const conflicts = [];
  for (const key of Object.keys(sent)) {
    const saved = current?.[key];
    if (!seen || !(key in seen) || saved === undefined || sameValue(saved, sent[key])) continue;
    if (sameValue(sent[key], seen[key])) values[key] = saved;
    else if (!sameValue(saved, seen[key])) conflicts.push(key);
  }
  return { values, conflicts };
};

// After a refused save: what the form should show now. Boxes the person typed
// in stay as typed, the rest move to what is saved.
export const rebaseEdits = (latest, seen, typed) => Object.fromEntries(
  Object.keys(typed).map((key) => [key, sameValue(String(typed[key] ?? ''), String(seen?.[key] ?? '')) ? latest[key] : typed[key]])
);
