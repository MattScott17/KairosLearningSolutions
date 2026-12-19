'use strict';

// The single money module for class enrollment / invoicing.
//
// Every amount in that feature is an integer number of cents. Rounding,
// parsing, summing, proration and display formatting all live here and
// nowhere else — no other module re-implements them, and the front end does
// no money arithmetic at all (it renders the `display`/`input` strings this
// module produces and sends plain strings back).
//
// Pure: no Firebase, no clock, no I/O.

class MoneyError extends Error {
  constructor(message) {
    super(message);
    this.name = 'MoneyError';
    this.code = 'invalid_money';
  }
}

// $10,000.00 — a sanity ceiling for a class price or fee, not a business
// limit. It exists to catch a fat-fingered "75000". Mirrors the intent of
// MAX_SANE_HOURLY_RATE in index.js (which is hourly-specific, hence not reused).
const DEFAULT_MAX_CENTS = 1_000_000;

const isSafeNonNegativeInt = (value) => Number.isSafeInteger(value) && value >= 0;

const assertCents = (value, label = 'Amount') => {
  if (!isSafeNonNegativeInt(value)) {
    throw new MoneyError(`${label} must be a whole number of cents (0 or more).`);
  }
  return value;
};

// Accepts "75", "75.5", "75.00", "$75.00", "1,250.50" (and, for convenience,
// a finite number). Rejects anything else — negative, more than two decimals,
// exponent notation, blanks, NaN. Throws rather than clamping so a typo is a
// rejected save the owner notices, not a silently "corrected" number.
const DOLLAR_PATTERN = /^\$?\s*(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d{1,2}))?$/;

const parseDollarsToCents = (input, { label = 'Amount', maxCents = DEFAULT_MAX_CENTS } = {}) => {
  let cents;
  if (typeof input === 'number') {
    if (!Number.isFinite(input) || input < 0) {
      throw new MoneyError(`${label} must be a non-negative amount.`);
    }
    const scaled = Math.round(input * 100);
    if (Math.abs(input * 100 - scaled) > 1e-6) {
      throw new MoneyError(`${label} can have at most two decimal places.`);
    }
    cents = scaled;
  } else if (typeof input === 'string') {
    const trimmed = input.trim();
    if (!trimmed) {
      throw new MoneyError(`${label} is required.`);
    }
    const match = DOLLAR_PATTERN.exec(trimmed);
    if (!match) {
      throw new MoneyError(`${label} must be a dollar amount like 75 or 75.00.`);
    }
    const whole = Number(match[1].replace(/,/g, ''));
    const fraction = match[2] ? Number(match[2].padEnd(2, '0')) : 0;
    cents = whole * 100 + fraction;
  } else {
    throw new MoneyError(`${label} is required.`);
  }

  if (!Number.isSafeInteger(cents)) {
    throw new MoneyError(`${label} is too large.`);
  }
  if (cents > maxCents) {
    throw new MoneyError(`${label} is higher than the ${formatUsd(maxCents)} sanity limit — double-check it wasn't a typo.`);
  }
  return cents;
};

// Cents → a JS number of dollars. Used at exactly one boundary: building the
// QuickBooks request body (see classBilling.buildQuickbooksInvoicePayload).
// Integer cents divided by 100 is the correctly rounded double of the exact
// decimal, so it round-trips through JSON as e.g. 75.5, never 75.49999….
const centsToDollarsNumber = (cents) => assertCents(cents, 'Amount') / 100;

// The inverse boundary: a dollar amount QuickBooks returned (a JSON number
// such as 75.5) → integer cents. Rejects anything that is not an exact
// two-decimal amount, so a malformed response fails loudly instead of being
// rounded into a wrong balance.
const dollarsNumberToCents = (value, label = 'Amount') => parseDollarsToCents(value, {
  label,
  maxCents: Number.MAX_SAFE_INTEGER
});

const withThousands = (digits) => digits.replace(/\B(?=(\d{3})+(?!\d))/g, ',');

// "$1,250.50". Negative cents (credits) render as "-$5.00".
const formatUsd = (cents) => {
  if (!Number.isSafeInteger(cents)) {
    throw new MoneyError('Amount must be a whole number of cents.');
  }
  const sign = cents < 0 ? '-' : '';
  const abs = Math.abs(cents);
  const dollars = Math.trunc(abs / 100);
  const remainder = String(abs % 100).padStart(2, '0');
  return `${sign}$${withThousands(String(dollars))}.${remainder}`;
};

// "1250.50" — the value to put back into an <input> when editing.
const toInputString = (cents) => {
  assertCents(cents, 'Amount');
  return `${Math.trunc(cents / 100)}.${String(cents % 100).padStart(2, '0')}`;
};

const sumCents = (list) => {
  let total = 0;
  for (const value of list) {
    total += assertCents(value, 'Amount');
    if (!Number.isSafeInteger(total)) {
      throw new MoneyError('Total is too large.');
    }
  }
  return total;
};

const multiplyCents = (unitCents, quantity) => {
  assertCents(unitCents, 'Unit amount');
  if (!isSafeNonNegativeInt(quantity)) {
    throw new MoneyError('Quantity must be a whole number (0 or more).');
  }
  const product = unitCents * quantity;
  if (!Number.isSafeInteger(product)) {
    throw new MoneyError('Total is too large.');
  }
  return product;
};

// cents × numerator / denominator, rounded half up (all inputs non-negative,
// so half-up equals half-away-from-zero). Pure integer arithmetic — no float
// division — so the same inputs always give the same cents.
const prorateCents = (cents, numerator, denominator) => {
  assertCents(cents, 'Amount');
  if (!isSafeNonNegativeInt(numerator) || !Number.isSafeInteger(denominator) || denominator <= 0) {
    throw new MoneyError('Proration needs a whole numerator and a positive denominator.');
  }
  if (numerator > denominator) {
    throw new MoneyError('Proration numerator cannot exceed the denominator.');
  }
  const scaled = cents * numerator;
  if (!Number.isSafeInteger(scaled)) {
    throw new MoneyError('Total is too large.');
  }
  return Math.floor((scaled * 2 + denominator) / (denominator * 2));
};

// The shape every money value takes when it leaves the server.
const moneyView = (cents) => ({
  cents: assertCents(cents, 'Amount'),
  display: formatUsd(cents),
  input: toInputString(cents)
});

module.exports = {
  DEFAULT_MAX_CENTS,
  MoneyError,
  assertCents,
  parseDollarsToCents,
  centsToDollarsNumber,
  dollarsNumberToCents,
  formatUsd,
  toInputString,
  sumCents,
  multiplyCents,
  prorateCents,
  moneyView
};
