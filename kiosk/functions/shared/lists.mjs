// Lists and small rules that the server checks and the screens offer.

// What staff can clock in for, and which of their pay rates it uses.
export const WORK_TYPES = [
  { type: 'tutoring', label: 'Tutoring', rateField: 'tutoringRate' },
  { type: 'teaching', label: 'Teaching', rateField: 'teachingRate' },
  // The clock button says more, so owners don't mix it up with the Admin Panel.
  { type: 'admin', label: 'Admin', clockLabel: 'Admin Work', rateField: 'adminRate' }
];
export const workTypeLabel = (type) => WORK_TYPES.find((work) => work.type === type)?.label || type;

export const GRADE_LEVELS = ['Pre-K', 'K', '1st', '2nd', '3rd', '4th', '5th', '6th', '7th', '8th', '9th', '10th', '11th', '12th', 'College'];

export const DEFAULT_TUTOR_SUBJECTS = ['Math', 'Reading', 'Writing', 'Science', 'Test Prep', 'SAT Prep', 'School Work', 'Executive Functioning', 'Other'];

// Hours a tutor can mark as available: 8 AM up to the one that starts at 7 PM.
export const TUTOR_HOURS = Array.from({ length: 12 }, (_, i) => 8 + i);

// A person's name also becomes part of their record's id, so it has to be
// something that can be one. Returns what's wrong, or null.
export const MAX_NAME_LENGTH = 100;
export const nameProblem = (name, label = 'Name') => {
  if (!name) return `${label} is required.`;
  if (name.length > MAX_NAME_LENGTH) return `${label} must be ${MAX_NAME_LENGTH} characters or fewer.`;
  if (name.includes('/')) return `${label} cannot contain "/".`;
  if (!/[\p{L}\p{N}]/u.test(name) || /^__.*__$/.test(name)) return `${label} needs at least one letter.`;
  return null;
};

export const PIN_LENGTH = 4;
export const PIN_RULE = `PIN must be exactly ${PIN_LENGTH} digits.`;
export const isPin = (pin) => typeof pin === 'string' && pin.length === PIN_LENGTH && /^\d+$/.test(pin);
