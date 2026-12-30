'use strict';

// Seeded PRNG, random generators and an INDEPENDENT oracle for class billing.
//
// The oracle deliberately shares no code with classBilling.js: dates are plain
// integer day numbers (proleptic Gregorian, days since 1970-01-01, via the
// civil-date algorithms) so luxon is never involved, and money uses BigInt.
// A disagreement therefore means one of the two implementations is wrong.

// ------------------------------------------------------------------ PRNG ---

// mulberry32: tiny, fast, well-distributed 32-bit generator.
const makeRng = (seed) => {
  let a = (seed >>> 0) || 0x9e3779b9;
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const rng = {
    seed,
    next,
    int: (min, max) => min + Math.floor(next() * (max - min + 1)),
    chance: (p) => next() < p,
    pick: (list) => list[Math.floor(next() * list.length)],
    shuffle: (list) => {
      const copy = [...list];
      for (let i = copy.length - 1; i > 0; i -= 1) {
        const j = Math.floor(next() * (i + 1));
        [copy[i], copy[j]] = [copy[j], copy[i]];
      }
      return copy;
    },
    sample: (list, count) => rng.shuffle(list).slice(0, count)
  };
  return rng;
};

// -------------------------------------------------------- civil calendar ---

const daysFromCivil = (yearIn, month, day) => {
  const y = yearIn - (month <= 2 ? 1 : 0);
  const era = Math.floor(y / 400);
  const yoe = y - era * 400;
  const doy = Math.floor((153 * (month + (month > 2 ? -3 : 9)) + 2) / 5) + day - 1;
  const doe = yoe * 365 + Math.floor(yoe / 4) - Math.floor(yoe / 100) + doy;
  return era * 146097 + doe - 719468;
};

const civilFromDays = (zIn) => {
  const z = zIn + 719468;
  const era = Math.floor(z / 146097);
  const doe = z - era * 146097;
  const yoe = Math.floor((doe - Math.floor(doe / 1460) + Math.floor(doe / 36524) - Math.floor(doe / 146096)) / 365);
  const doy = doe - (365 * yoe + Math.floor(yoe / 4) - Math.floor(yoe / 100));
  const mp = Math.floor((5 * doy + 2) / 153);
  const d = doy - Math.floor((153 * mp + 2) / 5) + 1;
  const m = mp < 10 ? mp + 3 : mp - 9;
  return [yoe + era * 400 + (m <= 2 ? 1 : 0), m, d];
};

const pad = (n, w = 2) => String(n).padStart(w, '0');
const fmt = (n) => {
  const [y, m, d] = civilFromDays(n);
  return `${pad(y, 4)}-${pad(m)}-${pad(d)}`;
};
const parse = (s) => {
  const [y, m, d] = s.split('-').map(Number);
  return daysFromCivil(y, m, d);
};
const isoWeekday = (n) => (((n % 7) + 7 + 3) % 7) + 1; // 1970-01-01 is a Thursday
const mondayOf = (n) => n - (isoWeekday(n) - 1);
const isLeap = (y) => (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
const daysInMonth = (y, m) => [31, isLeap(y) ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][m - 1];

// ----------------------------------------------------------- the oracle ---

const oracleSessions = (cls) => {
  const cancelled = new Set(cls.cancelledDates || []);
  const days = new Set(cls.schedule.weekdays);
  const out = [];
  for (let n = parse(cls.startDate); n <= parse(cls.endDate); n += 1) {
    if (days.has(isoWeekday(n)) && !cancelled.has(fmt(n))) out.push(n);
  }
  return out;
};

// [{ key, billOn: dayNumber|null, sessions: [dayNumber] }]
const oraclePeriods = (cls, leadDays) => {
  const sessions = oracleSessions(cls);
  const advance = cls.billing.timing === 'advance';
  const model = cls.pricing.model;
  const startN = parse(cls.startDate);
  const endN = parse(cls.endDate);

  if (model === 'flat') {
    if (sessions.length === 0) return [];
    return [{
      key: `once:${cls.startDate}:${cls.endDate}`,
      billOn: advance ? null : endN + 1,
      sessions
    }];
  }
  const frequency = model === 'monthly' ? 'monthly' : cls.billing.frequency;
  if (frequency === 'per_session') {
    return sessions.map((n) => ({
      key: `per_session:${fmt(n)}:${fmt(n)}`,
      billOn: advance ? n - leadDays : n + 1,
      sessions: [n]
    }));
  }
  const buckets = new Map();
  const anchor = mondayOf(startN);
  for (const n of sessions) {
    let first;
    let last;
    if (frequency === 'weekly') {
      first = mondayOf(n);
      last = first + 6;
    } else if (frequency === 'biweekly') {
      first = anchor + Math.floor((mondayOf(n) - anchor) / 14) * 14;
      last = first + 13;
    } else {
      const [y, m] = civilFromDays(n);
      first = daysFromCivil(y, m, 1);
      last = daysFromCivil(y, m, daysInMonth(y, m));
    }
    const key = `${frequency}:${fmt(first)}:${fmt(last)}`;
    if (!buckets.has(key)) buckets.set(key, { key, first, last, sessions: [] });
    buckets.get(key).sessions.push(n);
  }
  return Array.from(buckets.values())
    .sort((a, b) => a.first - b.first)
    .map((b) => ({ key: b.key, billOn: advance ? b.first : b.last + 1, sessions: b.sessions }));
};

// price × n / d, rounded half up, in BigInt.
const bigProrate = (cents, n, d) => Number((2n * BigInt(cents) * BigInt(n) + BigInt(d)) / (2n * BigInt(d)));

// Amount one enrollment owes for one oracle period (0 = nothing).
const oracleAmount = (cls, enr, period) => {
  const price = cls.pricing.amountCents;
  if (price === 0) return 0;
  if (cls.pricing.model === 'flat') return enr.droppedOn ? 0 : price;
  const from = parse(enr.billingFrom && enr.billingFrom > enr.startDate ? enr.billingFrom : enr.startDate);
  const dropped = enr.droppedOn ? parse(enr.droppedOn) : null;
  const gaps = (enr.gaps || []).map((g) => [parse(g.from), parse(g.to)]);
  const eligible = period.sessions.filter((n) => (
    n >= from && (dropped === null || n <= dropped) && !gaps.some(([a, b]) => n >= a && n <= b)
  ));
  if (eligible.length === 0) return 0;
  if (cls.pricing.model === 'per_session') return price * eligible.length;
  // A month is shared over every class a whole calendar month would hold, even
  // the days before the class starts or after it ends.
  const [y, m] = fmt(period.sessions[0]).split('-').map(Number);
  let wholeMonth = 0;
  for (let day = 1; day <= daysInMonth(y, m); day += 1) {
    const n = daysFromCivil(y, m, day);
    if (cls.schedule.weekdays.includes(isoWeekday(n)) && !cls.cancelledDates.includes(fmt(n))) wholeMonth += 1;
  }
  return eligible.length === wholeMonth ? price : bigProrate(price, eligible.length, wholeMonth);
};

// What the enrollment owes in total once every period is due.
const oracleTotals = (cls, enr, leadDays) => {
  const periods = oraclePeriods(cls, leadDays);
  const byKey = new Map();
  let total = 0;
  for (const period of periods) {
    const amount = oracleAmount(cls, enr, period);
    if (amount > 0) {
      byKey.set(period.key, { amount, billOn: period.billOn });
      total += amount;
    }
  }
  return { total, byKey, periods };
};

// Independent school-year key.
const oracleSchoolYear = (dateStr, startMonth) => {
  const [y, m] = dateStr.split('-').map(Number);
  const first = m >= startMonth ? y : y - 1;
  return `${first}-${pad((first + 1) % 100)}`;
};

// ----------------------------------------------------------- generators ---

// Dates that are easy to get wrong.
const TRICKY_ANCHORS = [
  '2023-12-31', '2024-01-01', '2024-02-28', '2024-02-29', '2024-03-01', '2024-03-09', '2024-03-10', '2024-03-31',
  '2024-07-31', '2024-08-01', '2024-10-27', '2024-11-03', '2024-12-31', '2025-01-01', '2025-02-28', '2025-03-08',
  '2025-03-09', '2025-07-31', '2025-08-01', '2025-11-02', '2025-12-31', '2026-01-01', '2026-02-28', '2026-03-07',
  '2026-03-08', '2026-03-29', '2026-07-31', '2026-08-01', '2026-10-25', '2026-10-31', '2026-11-01', '2026-12-31',
  '2027-01-01', '2027-02-28', '2027-03-14', '2027-07-31', '2027-08-01', '2027-11-07', '2028-02-28', '2028-02-29',
  '2028-03-01', '2028-12-31', '2029-12-31', '2030-01-01', '2099-12-31', '2100-02-28', '2100-03-01'
];

const randomDate = (rng) => {
  if (rng.chance(0.45)) return rng.pick(TRICKY_ANCHORS);
  return fmt(daysFromCivil(2023, 1, 1) + rng.int(0, 365 * 8));
};

const randomPrice = (rng) => {
  const r = rng.next();
  if (r < 0.04) return 0;
  if (r < 0.2) return rng.int(1, 9);
  if (r < 0.4) return rng.int(1, 300);
  if (r < 0.9) return rng.int(300, 40000);
  return rng.int(40000, 1_000_000);
};

const randomClass = (rng, overrides = {}) => {
  const startN = parse(randomDate(rng));
  const spanKind = rng.next();
  const span = spanKind < 0.1 ? rng.int(0, 6) : spanKind < 0.5 ? rng.int(7, 100) : rng.int(100, 400);
  const weekdayCount = rng.int(1, rng.chance(0.2) ? 7 : 3);
  const weekdays = rng.sample([1, 2, 3, 4, 5, 6, 7], weekdayCount).sort((a, b) => a - b);
  const model = rng.pick(['flat', 'per_session', 'monthly']);
  const frequency = model === 'flat' ? 'once' : model === 'monthly' ? 'monthly' : rng.pick(['per_session', 'weekly', 'biweekly']);
  const cls = {
    name: 'Prop Class',
    schedule: { weekdays, startTime: '15:30', endTime: '16:30' },
    startDate: fmt(startN),
    endDate: fmt(startN + span),
    cancelledDates: [],
    capacity: null,
    status: 'open',
    registrationFeeTier: null,
    pricing: { model, amountCents: randomPrice(rng) },
    billing: { frequency, timing: rng.pick(['advance', 'arrears']) },
    ...overrides
  };
  if (rng.chance(0.5)) {
    const all = [];
    for (let n = startN; n <= startN + span; n += 1) all.push(fmt(n));
    const sessionish = all.filter((d) => weekdays.includes(isoWeekday(parse(d))));
    const pool = rng.chance(0.85) ? sessionish : all;
    if (pool.length > 0) {
      cls.cancelledDates = rng.sample(pool, rng.int(1, Math.min(pool.length, rng.chance(0.2) ? 40 : 4))).sort();
    }
  }
  return cls;
};

const randomEnrollment = (rng, cls, overrides = {}) => {
  const startN = parse(cls.startDate);
  const endN = parse(cls.endDate);
  const spanN = endN - startN;
  const base = rng.chance(0.5) ? startN : startN + rng.int(-10, spanN + 10);
  const droppedOn = rng.chance(0.4) ? fmt(base + rng.int(0, Math.max(1, spanN))) : null;
  const gaps = [];
  const gapCount = rng.chance(0.3) ? rng.int(1, 3) : 0;
  for (let i = 0; i < gapCount; i += 1) {
    const from = startN + rng.int(0, Math.max(0, spanN));
    gaps.push({ from: fmt(from), to: fmt(from + rng.int(0, 30)) });
  }
  return {
    id: 'enr1',
    classId: 'cls1',
    studentName: 'Ava Lee',
    startDate: fmt(base),
    droppedOn,
    status: droppedOn ? 'dropped' : 'active',
    billingEnabled: true,
    billingFrom: rng.chance(0.2) ? fmt(startN + rng.int(0, Math.max(0, spanN))) : null,
    gaps,
    ...overrides
  };
};

module.exports = {
  makeRng,
  daysFromCivil,
  civilFromDays,
  fmt,
  parse,
  isoWeekday,
  mondayOf,
  isLeap,
  daysInMonth,
  oracleSessions,
  oraclePeriods,
  oracleAmount,
  oracleTotals,
  oracleSchoolYear,
  bigProrate,
  randomDate,
  randomPrice,
  randomClass,
  randomEnrollment,
  TRICKY_ANCHORS
};
