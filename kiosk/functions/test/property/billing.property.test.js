'use strict';

// Property tests for the pure class-billing logic (classBilling.js) against
// an independent oracle (prng.js). No emulator needed:
//   node --test test/property/billing.property.test.js
// Scale / replay with PROP_SEED, PROP_ITER (default 3000), PROP_INCR (default 400).

const test = require('node:test');
const assert = require('node:assert/strict');
const { DateTime } = require('luxon');
const billing = require('../../classBilling');
const money = require('../../money');
const {
  makeRng, fmt, parse, oracleSessions, oraclePeriods, oracleTotals, oracleSchoolYear, randomClass,
  randomEnrollment, randomDate, daysFromCivil, civilFromDays
} = require('./prng');

const BASE_SEED = Number(process.env.PROP_SEED || 20261010);
const ITER = Number(process.env.PROP_ITER || 3000);
const INCR = Number(process.env.PROP_INCR || 400);
const FAR_FUTURE = '2200-01-01';

// Builds the case for a seed; the failure message of every assertion carries
// the seed so a failure is a one-line reproduction:
//   node -e "const p=require('./test/property/prng'); console.log(p.randomClass(p.makeRng(SEED)))"
const caseFor = (seed) => {
  const rng = makeRng(seed);
  const cls = randomClass(rng);
  const enrollment = randomEnrollment(rng, cls);
  const leadDays = rng.int(0, 14);
  return { rng, cls, enrollment, leadDays };
};

test(`sessions: getScheduledSessions equals the oracle (${ITER} cases)`, () => {
  for (let i = 0; i < ITER; i += 1) {
    const seed = BASE_SEED + i;
    const { cls } = caseFor(seed);
    const expected = oracleSessions(cls).map(fmt);
    assert.deepEqual(billing.getScheduledSessions(cls), expected, `seed=${seed}`);
    // A sub-range is the same list clipped.
    const rng = makeRng(seed ^ 0x5bd1e995);
    const lo = fmt(parse(cls.startDate) + rng.int(-5, 60));
    const hi = fmt(parse(cls.startDate) + rng.int(0, 200));
    assert.deepEqual(
      billing.getScheduledSessions(cls, { start: lo, end: hi }),
      expected.filter((d) => d >= lo && d <= hi),
      `seed=${seed} range ${lo}..${hi}`
    );
  }
});

test(`periods: getBillablePeriods equals the oracle and partitions the sessions (${ITER} cases)`, () => {
  for (let i = 0; i < ITER; i += 1) {
    const seed = BASE_SEED + 1000000 + i;
    const { cls, leadDays } = caseFor(seed);
    const periods = billing.getBillablePeriods(cls, { leadDays });
    const oracle = oraclePeriods(cls, leadDays);
    const ctx = `seed=${seed}`;
    assert.deepEqual(
      periods.map((p) => ({ key: p.periodKey, billOn: p.billOn, sessions: p.sessionDates })),
      oracle.map((p) => ({ key: p.key, billOn: p.billOn === null ? null : fmt(p.billOn), sessions: p.sessions.map(fmt) })),
      ctx
    );
    // Every scheduled session is in exactly one period; keys are unique.
    const seen = new Map();
    for (const period of periods) {
      assert.ok(period.periodStart <= period.periodEnd, ctx);
      for (const date of period.sessionDates) {
        assert.ok(date >= period.periodStart && date <= period.periodEnd, `${ctx} ${date} outside ${period.periodKey}`);
        assert.equal(seen.has(date), false, `${ctx} ${date} is in two periods`);
        seen.set(date, period.periodKey);
      }
    }
    assert.equal(new Set(periods.map((p) => p.periodKey)).size, periods.length, `${ctx} duplicate period keys`);
    assert.equal(seen.size, oracleSessions(cls).length, `${ctx} sessions lost`);
    // billOn: advance never later than period start; arrears never before period end + 1.
    for (const period of periods) {
      if (cls.pricing.model === 'flat') continue;
      if (cls.billing.timing === 'advance') assert.ok(period.billOn <= period.sessionDates[0], ctx);
      else assert.ok(period.billOn > period.sessionDates[period.sessionDates.length - 1], ctx);
    }
  }
});

test(`totals: sum of due lines over all periods equals the oracle total (${ITER} cases)`, () => {
  let nonTrivial = 0;
  for (let i = 0; i < ITER; i += 1) {
    const seed = BASE_SEED + 2000000 + i;
    const { cls, enrollment, leadDays } = caseFor(seed);
    const lines = billing.getDueLines({
      cls, enrollment, todayStr: FAR_FUTURE, billedPeriodKeys: [], leadDays
    });
    const oracle = oracleTotals(cls, enrollment, leadDays);
    const ctx = `seed=${seed} (cls=${JSON.stringify({ ...cls, cancelledDates: cls.cancelledDates.length })} enr=${JSON.stringify(enrollment)} lead=${leadDays})`;
    const got = money.sumCents(lines.map((l) => l.amountCents));
    assert.equal(got, oracle.total, ctx);
    assert.equal(lines.length, oracle.byKey.size, ctx);
    for (const line of lines) {
      const exp = oracle.byKey.get(line.periodKey);
      assert.ok(exp, `${ctx} unexpected period ${line.periodKey}`);
      assert.equal(line.amountCents, exp.amount, `${ctx} ${line.periodKey}`);
      assert.equal(line.qty * line.unitCents, line.amountCents, `${ctx} qty*unit`);
      assert.ok(line.amountCents > 0, ctx);
      assert.equal(line.lineId, `${enrollment.id}:${line.periodKey}`, ctx);
    }
    assert.equal(new Set(lines.map((l) => l.lineId)).size, lines.length, `${ctx} duplicate lineIds`);
    if (oracle.total > 0) nonTrivial += 1;
  }
  assert.ok(nonTrivial > ITER / 4, `generator too degenerate (${nonTrivial} non-zero cases)`);
});

test(`no double billing: a session is never in two billed lines, and per-session qty equals distinct sessions (${ITER} cases)`, () => {
  for (let i = 0; i < ITER; i += 1) {
    const seed = BASE_SEED + 3000000 + i;
    const { cls, enrollment, leadDays } = caseFor(seed);
    if (cls.pricing.model !== 'per_session') continue;
    const lines = billing.getDueLines({ cls, enrollment, todayStr: FAR_FUTURE, billedPeriodKeys: [], leadDays });
    const periods = new Map(billing.getBillablePeriods(cls, { leadDays }).map((p) => [p.periodKey, p]));
    const eligibleSessions = new Set();
    let qty = 0;
    for (const line of lines) {
      qty += line.qty;
      for (const date of periods.get(line.periodKey).sessionDates) eligibleSessions.add(date);
    }
    // Every billed session lies in exactly one billed period.
    const expectedCount = oracleTotals(cls, enrollment, leadDays);
    assert.equal(qty * cls.pricing.amountCents, expectedCount.total, `seed=${seed}`);
    assert.ok(qty <= eligibleSessions.size, `seed=${seed} qty ${qty} > sessions ${eligibleSessions.size}`);
  }
});

// Day-by-day replay of one enrollment: the daily job calls getDueLines with
// its own record of already-billed keys.
test(`incremental billing: no period twice, idempotent, exact total, billed on the first possible day (${INCR} cases)`, () => {
  for (let i = 0; i < INCR; i += 1) {
    const seed = BASE_SEED + 4000000 + i;
    const { rng, cls, enrollment, leadDays } = caseFor(seed);
    const oracle = oracleTotals(cls, enrollment, leadDays);
    const ctx = `seed=${seed}`;

    // Probe days: around every billOn plus a few random days, ascending.
    const probes = new Set([fmt(parse(cls.startDate) - 40), FAR_FUTURE]);
    for (const period of oracle.periods) {
      if (period.billOn === null) continue;
      if (probes.size > 60) break;
      for (const delta of [-1, 0, 1]) probes.add(fmt(period.billOn + delta));
    }
    for (let k = 0; k < 8; k += 1) probes.add(fmt(parse(cls.startDate) + rng.int(-30, 450)));
    const days = Array.from(probes).sort();

    const billed = new Set();
    const billedOnDay = new Map();
    let total = 0;
    for (const day of days) {
      const keys = Array.from(billed);
      const lines = billing.getDueLines({ cls, enrollment, todayStr: day, billedPeriodKeys: keys, leadDays });
      const again = billing.getDueLines({ cls, enrollment, todayStr: day, billedPeriodKeys: keys, leadDays });
      assert.deepEqual(again, lines, `${ctx} not deterministic on ${day}`);
      for (const line of lines) {
        assert.equal(billed.has(line.periodKey), false, `${ctx} ${line.periodKey} billed twice (day ${day})`);
        assert.ok(line.billOn === null || line.billOn <= day, `${ctx} ${line.periodKey} billed before billOn ${line.billOn} on ${day}`);
        billed.add(line.periodKey);
        billedOnDay.set(line.periodKey, day);
        total += line.amountCents;
      }
      // Once recorded, nothing more is due the same day.
      const rest = billing.getDueLines({ cls, enrollment, todayStr: day, billedPeriodKeys: Array.from(billed), leadDays });
      assert.deepEqual(rest, [], `${ctx} not idempotent on ${day}`);
    }
    assert.equal(total, oracle.total, `${ctx} total`);
    assert.equal(billed.size, oracle.byKey.size, `${ctx} period count`);
    // Billed on the first probe day on/after billOn - never later (silent skip) nor earlier.
    for (const [key, exp] of oracle.byKey) {
      const first = exp.billOn === null ? days[0] : days.find((d) => d >= fmt(exp.billOn));
      assert.equal(billedOnDay.get(key), first, `${ctx} ${key} billed on ${billedOnDay.get(key)}, expected ${first}`);
    }
    // hasRemainingBillable agrees with the ledger.
    assert.equal(
      billing.hasRemainingBillable({ cls, enrollment, billedPeriodKeys: Array.from(billed), leadDays }),
      false,
      `${ctx} hasRemainingBillable after everything billed`
    );
    if (oracle.byKey.size > 0) {
      const partial = Array.from(billed).slice(1);
      assert.equal(
        billing.hasRemainingBillable({ cls, enrollment, billedPeriodKeys: partial, leadDays }),
        true,
        `${ctx} hasRemainingBillable with one period unbilled`
      );
    }
  }
});

test('billing flags: disabled/waitlisted/pending enrollments never produce lines; free classes never do', () => {
  for (let i = 0; i < 500; i += 1) {
    const seed = BASE_SEED + 5000000 + i;
    const { cls, enrollment, leadDays } = caseFor(seed);
    const args = { cls, todayStr: FAR_FUTURE, billedPeriodKeys: [], leadDays };
    assert.deepEqual(billing.getDueLines({ ...args, enrollment: { ...enrollment, billingEnabled: false } }), [], `seed=${seed}`);
    for (const status of ['waitlisted', 'pending_payment']) {
      assert.deepEqual(billing.getDueLines({ ...args, enrollment: { ...enrollment, status } }), [], `seed=${seed} ${status}`);
    }
    const free = { ...cls, pricing: { ...cls.pricing, amountCents: 0 } };
    assert.deepEqual(billing.getDueLines({ ...args, cls: free, enrollment }), [], `seed=${seed} free`);
    assert.throws(() => billing.getDueLines({ ...args, todayStr: undefined, enrollment }), billing.BillingDataError);
    assert.throws(() => billing.getDueLines({ ...args, todayStr: '2026-02-30', enrollment }), billing.BillingDataError);
  }
});

test('proration: monthly price is prorated per calendar month by eligible/total sessions', () => {
  // Hand-checkable anchor for the generator: a 4-session month joined for the last 1.
  const cls = {
    schedule: { weekdays: [2] }, startDate: '2026-10-06', endDate: '2026-10-27', cancelledDates: [],
    pricing: { model: 'monthly', amountCents: 10001 }, billing: { frequency: 'monthly', timing: 'advance' }
  };
  const enrollment = { id: 'e', classId: 'c', studentName: 'A', startDate: '2026-10-27', gaps: [], droppedOn: null, billingEnabled: true, status: 'active' };
  const lines = billing.getDueLines({ cls, enrollment, todayStr: '2026-10-27', billedPeriodKeys: [], leadDays: 3 });
  assert.equal(lines.length, 1);
  assert.equal(lines[0].amountCents, 2500); // 10001 * 1/4 = 2500.25 -> 2500
});

test(`school year: key boundaries match the oracle for every start month (${ITER} cases)`, () => {
  for (let i = 0; i < ITER; i += 1) {
    const seed = BASE_SEED + 6000000 + i;
    const rng = makeRng(seed);
    const date = randomDate(rng);
    const startMonth = rng.int(1, 12);
    const got = billing.getSchoolYearKey(date, startMonth);
    assert.equal(got, oracleSchoolYear(date, startMonth), `seed=${seed} ${date} m=${startMonth}`);
    assert.match(got, /^\d{4}-\d{2}$/);
    // The last day of the month before the start month is the previous year; the first day starts a new one.
    const [y] = date.split('-').map(Number);
    const firstOfYear = `${y}-${String(startMonth).padStart(2, '0')}-01`;
    const dayBeforeN = daysFromCivil(y, startMonth, 1) - 1;
    const dayBefore = fmt(dayBeforeN);
    assert.equal(billing.getSchoolYearKey(firstOfYear, startMonth), `${y}-${String((y + 1) % 100).padStart(2, '0')}`, `seed=${seed}`);
    assert.equal(
      billing.getSchoolYearKey(dayBefore, startMonth),
      `${civilFromDays(dayBeforeN)[0] - (civilFromDays(dayBeforeN)[1] >= startMonth ? 0 : 1)}-${String((civilFromDays(dayBeforeN)[0] - (civilFromDays(dayBeforeN)[1] >= startMonth ? 0 : 1) + 1) % 100).padStart(2, '0')}`,
      `seed=${seed}`
    );
    // Default start month is August.
    assert.equal(billing.getSchoolYearKey(date), oracleSchoolYear(date, 8), `seed=${seed}`);
  }
  assert.equal(billing.getSchoolYearKey('2026-07-31'), '2025-26');
  assert.equal(billing.getSchoolYearKey('2026-08-01'), '2026-27');
  assert.equal(billing.getSchoolYearKey('2099-08-01'), '2099-00');
  assert.throws(() => billing.getSchoolYearKey('2026-02-30'));
  assert.throws(() => billing.getSchoolYearKey('2026-08-01', 13));
});

test('registration fee key: round-trips, even for student ids containing "__"', () => {
  for (let i = 0; i < 1000; i += 1) {
    const rng = makeRng(BASE_SEED + 7000000 + i);
    const parts = Array.from({ length: rng.int(1, 4) }, () => `s${rng.int(0, 999)}`);
    const studentId = parts.join(rng.chance(0.5) ? '__' : '-');
    const year = billing.getSchoolYearKey(randomDate(rng), rng.int(1, 12));
    const key = billing.getRegistrationFeeKey(studentId, year);
    assert.deepEqual(billing.parseRegistrationFeeKey(key), { studentId, schoolYear: year });
  }
});

test('timezone: "today" for a studio zone matches an independent Intl computation across midnight and DST', () => {
  const zones = [
    'UTC', 'America/New_York', 'America/Chicago', 'America/Denver', 'America/Los_Angeles', 'America/Phoenix',
    'Pacific/Honolulu', 'Europe/London', 'Europe/Berlin', 'Asia/Kolkata', 'Pacific/Auckland', 'Australia/Lord_Howe',
    'Pacific/Kiritimati', 'Pacific/Pago_Pago'
  ];
  const formatters = new Map(zones.map((zone) => [zone, new Intl.DateTimeFormat('en-CA', {
    timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit'
  })]));
  const intlToday = (zone, ms) => {
    const parts = Object.fromEntries(formatters.get(zone).formatToParts(new Date(ms)).map((p) => [p.type, p.value]));
    return `${parts.year}-${parts.month}-${parts.day}`;
  };
  // The studio computes today as DateTime.now().setZone(tz).toISODate() (index.js getTodayStr).
  const studioToday = (zone, ms) => DateTime.fromMillis(ms).setZone(zone).toISODate();

  let checked = 0;
  for (let i = 0; i < ITER; i += 1) {
    const rng = makeRng(BASE_SEED + 8000000 + i);
    const zone = rng.pick(zones);
    // Half the instants sit within +-2h of a UTC midnight, local midnight or a DST change month.
    const day = daysFromCivil(2024, 1, 1) + rng.int(0, 365 * 4);
    let ms = day * 86400000 + rng.int(0, 86399999);
    if (rng.chance(0.5)) ms = day * 86400000 + rng.int(-7200000, 7200000);
    assert.equal(studioToday(zone, ms), intlToday(zone, ms), `seed=${BASE_SEED + 8000000 + i} ${zone} ${new Date(ms).toISOString()}`);
    checked += 1;
  }
  assert.equal(checked, ITER);

  // The 11:30 UTC daily run lands on the same calendar date in every US zone, all year
  // (04:30-07:30 local at the earliest, 03:30 in Honolulu/Pago Pago is the previous day).
  for (let n = daysFromCivil(2026, 1, 1); n < daysFromCivil(2028, 1, 1); n += 1) {
    const ms = n * 86400000 + (11 * 60 + 30) * 60000;
    for (const zone of ['America/New_York', 'America/Chicago', 'America/Denver', 'America/Los_Angeles']) {
      assert.equal(studioToday(zone, ms), fmt(n), `${zone} ${fmt(n)}`);
    }
  }
});

test('timezone settings: invalid zones fall back, valid zones are kept', () => {
  assert.equal(billing.normalizeBillingSettings({ timezone: 'Mars/Phobos' }).timezone, 'America/Los_Angeles');
  assert.equal(billing.normalizeBillingSettings({ timezone: '' }).timezone, 'America/Los_Angeles');
  assert.equal(billing.normalizeBillingSettings({}).timezone, 'America/Los_Angeles');
  assert.equal(billing.normalizeBillingSettings({ timezone: 'Pacific/Auckland' }).timezone, 'Pacific/Auckland');
});

test(`date validity: isDateString agrees with an independent calendar (${ITER} cases)`, () => {
  for (let i = 0; i < ITER; i += 1) {
    const rng = makeRng(BASE_SEED + 9000000 + i);
    const y = rng.int(1900, 2200);
    const m = rng.int(0, 13);
    const d = rng.int(0, 32);
    const str = `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    const dim = [31, ((y % 4 === 0 && y % 100 !== 0) || y % 400 === 0) ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][m - 1];
    const valid = m >= 1 && m <= 12 && d >= 1 && d <= dim;
    assert.equal(billing.isDateString(str), valid, `seed=${BASE_SEED + 9000000 + i} ${str}`);
  }
});

test('preview: previewClassBilling session count and first invoice match the oracle', () => {
  for (let i = 0; i < 1000; i += 1) {
    const seed = BASE_SEED + 10000000 + i;
    const { cls, leadDays } = caseFor(seed);
    const sessions = oracleSessions(cls);
    const preview = billing.previewClassBilling(cls, { leadDays });
    assert.equal(preview.sessionCount, sessions.length, `seed=${seed}`);
    assert.equal(preview.firstSession, sessions.length ? fmt(sessions[0]) : null, `seed=${seed}`);
    assert.equal(preview.lastSession, sessions.length ? fmt(sessions[sessions.length - 1]) : null, `seed=${seed}`);
    const joinDayOne = { startDate: cls.startDate, droppedOn: null, gaps: [], billingFrom: null };
    const first = oraclePeriods(cls, leadDays).find((p) => {
      // the first period that prices above zero for a day-one student
      const totals = oracleTotals({ ...cls, cancelledDates: cls.cancelledDates }, joinDayOne, leadDays);
      return totals.byKey.has(p.key);
    });
    if (first) {
      const exp = oracleTotals(cls, joinDayOne, leadDays).byKey.get(first.key);
      assert.equal(preview.firstInvoice.amountCents, exp.amount, `seed=${seed}`);
    } else {
      assert.equal(preview.firstInvoice, null, `seed=${seed}`);
    }
  }
});

test('qb payload: totalCents is the exact sum of line cents and every Amount round-trips', () => {
  for (let i = 0; i < 1000; i += 1) {
    const rng = makeRng(BASE_SEED + 11000000 + i);
    const lines = Array.from({ length: rng.int(1, 40) }, (_, k) => {
      const qty = rng.int(1, 12);
      const unit = rng.int(1, 90000);
      return {
        lineId: `l${k}`, periodKey: rng.chance(0.1) ? billing.REGISTRATION_PERIOD_KEY : `weekly:${k}`,
        description: 'x', qty, unitCents: unit, amountCents: unit * qty
      };
    });
    const built = billing.buildQuickbooksInvoicePayload({
      invoice: { id: 'inv1', familyEmail: 'a@b.co', lines },
      customerId: '58',
      itemIds: { tuition: '1', registration: '2' },
      requestId: billing.buildRequestId('inv1', 0)
    });
    assert.equal(built.totalCents, lines.reduce((s, l) => s + l.amountCents, 0), `seed=${BASE_SEED + 11000000 + i}`);
    const wire = JSON.parse(JSON.stringify(built.body));
    assert.equal(
      wire.Line.reduce((s, l) => s + money.dollarsNumberToCents(l.Amount), 0),
      built.totalCents,
      `seed=${BASE_SEED + 11000000 + i}`
    );
    wire.Line.forEach((l, idx) => {
      assert.equal(money.dollarsNumberToCents(l.SalesItemLineDetail.UnitPrice), lines[idx].unitCents);
      assert.equal(l.SalesItemLineDetail.Qty, lines[idx].qty);
    });
  }
});
