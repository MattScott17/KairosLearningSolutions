'use strict';

// Property tests for functions/money.js. Seeded and reproducible: set
// PROP_SEED / PROP_ITER to replay or scale. Run with:
//   node --test test/property/money.property.test.js

const test = require('node:test');
const assert = require('node:assert/strict');
const money = require('../../money');
const { makeRng, bigProrate } = require('./prng');

const BASE_SEED = Number(process.env.PROP_SEED || 20261010);
const ITER = Number(process.env.PROP_ITER || 5000);

const withCommas = (n) => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ',');

test(`money: cents -> format/input/view -> parse round-trips (${ITER} seeds from ${BASE_SEED})`, () => {
  for (let i = 0; i < ITER; i += 1) {
    const seed = BASE_SEED + i;
    const rng = makeRng(seed);
    const cents = rng.chance(0.3) ? rng.int(0, 999) : rng.int(0, money.DEFAULT_MAX_CENTS);
    const ctx = `seed=${seed} cents=${cents}`;
    const dollars = Math.floor(cents / 100);
    const rem = String(cents % 100).padStart(2, '0');

    assert.equal(money.formatUsd(cents), `$${withCommas(dollars)}.${rem}`, ctx);
    assert.equal(money.toInputString(cents), `${dollars}.${rem}`, ctx);
    assert.equal(money.parseDollarsToCents(money.formatUsd(cents)), cents, ctx);
    assert.equal(money.parseDollarsToCents(money.toInputString(cents)), cents, ctx);
    assert.equal(money.parseDollarsToCents(money.centsToDollarsNumber(cents)), cents, ctx);
    assert.equal(money.dollarsNumberToCents(money.centsToDollarsNumber(cents)), cents, ctx);
    // JSON is the wire format to/from QuickBooks.
    assert.equal(money.dollarsNumberToCents(JSON.parse(JSON.stringify(cents / 100))), cents, ctx);
    const view = money.moneyView(cents);
    assert.deepEqual(view, { cents, display: money.formatUsd(cents), input: money.toInputString(cents) }, ctx);
    // Whole dollars and one-decimal spellings.
    if (cents % 100 === 0) assert.equal(money.parseDollarsToCents(String(dollars)), cents, ctx);
    if (cents % 10 === 0) assert.equal(money.parseDollarsToCents(`${dollars}.${rem[0]}`), cents, ctx);
  }
});

test('money: the QuickBooks boundary stays exact for realistic invoice totals', () => {
  // Largest realistic invoice: 200 lines x $10,000 = $2,000,000.00.
  const rng = makeRng(BASE_SEED + 777);
  for (let i = 0; i < ITER; i += 1) {
    const cents = rng.int(0, 200_000_000);
    assert.equal(money.dollarsNumberToCents(money.centsToDollarsNumber(cents)), cents, `cents=${cents}`);
  }
});

test('money: sum / multiply / prorate agree with BigInt and never lose or create cents', () => {
  for (let i = 0; i < ITER; i += 1) {
    const seed = BASE_SEED + 100000 + i;
    const rng = makeRng(seed);
    const ctx = `seed=${seed}`;

    const list = Array.from({ length: rng.int(0, 60) }, () => rng.int(0, 1_000_000));
    assert.equal(money.sumCents(list), Number(list.reduce((s, v) => s + BigInt(v), 0n)), ctx);

    const unit = rng.int(0, 1_000_000);
    const qty = rng.int(0, 400);
    assert.equal(money.multiplyCents(unit, qty), Number(BigInt(unit) * BigInt(qty)), ctx);

    const cents = rng.int(0, 1_000_000);
    const den = rng.int(1, 31);
    const num = rng.int(0, den);
    const got = money.prorateCents(cents, num, den);
    assert.equal(got, bigProrate(cents, num, den), `${ctx} prorate(${cents},${num},${den})`);
    // Exact rational value is within half a cent, and never above the whole.
    assert.ok(Math.abs(got * den - cents * num) * 2 <= den, `${ctx} within half a cent`);
    assert.ok(got <= cents, ctx);
    assert.equal(money.prorateCents(cents, den, den), cents, ctx);
    assert.equal(money.prorateCents(cents, 0, den), 0, ctx);
    // Monotonic in the numerator.
    if (num < den) assert.ok(money.prorateCents(cents, num + 1, den) >= got, ctx);
    // Complementary shares differ from the whole by at most one cent
    // (informational: a single enrollment is only ever prorated once).
    const complement = money.prorateCents(cents, den - num, den);
    assert.ok(Math.abs(got + complement - cents) <= 1, `${ctx} complement drift`);
    // Splitting a multiply is exact.
    const a = rng.int(0, qty);
    assert.equal(
      money.multiplyCents(unit, a) + money.multiplyCents(unit, qty - a),
      money.multiplyCents(unit, qty),
      ctx
    );
  }
});

test('money: invalid input is rejected, never clamped or guessed', () => {
  const bad = [
    '', ' ', '-1', '-0.50', '1.234', '1,00', '1,2345', '12,34.00', '1e3', '1E3', '0x10', '.5', '5.', '$', '$$5',
    '5 0', '1..2', 'NaN', 'Infinity', '٣', '1,000,00', '10000.01', '999999999999', '1_000'
  ];
  for (const input of bad) {
    assert.throws(() => money.parseDollarsToCents(input), money.MoneyError, `should reject ${JSON.stringify(input)}`);
  }
  for (const input of [-0.01, 1.005, 0.001, NaN, Infinity, -Infinity, 1e21, null, undefined, true, {}, []]) {
    assert.throws(() => money.parseDollarsToCents(input), money.MoneyError, `should reject ${String(input)}`);
  }
  for (const input of [-1, 1.5, NaN, Infinity, '5', null, 2 ** 60]) {
    assert.throws(() => money.assertCents(input), money.MoneyError, `assertCents ${String(input)}`);
  }
  assert.throws(() => money.prorateCents(100, 3, 2), money.MoneyError);
  assert.throws(() => money.prorateCents(100, 1, 0), money.MoneyError);
  assert.throws(() => money.prorateCents(100, -1, 3), money.MoneyError);
  assert.throws(() => money.multiplyCents(100, 1.5), money.MoneyError);
  assert.throws(() => money.sumCents([1, -1]), money.MoneyError);
});

test('money: random typed strings parse iff they match the documented grammar', () => {
  const grammar = /^\$?\s*(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d{1,2})?$/;
  const alphabet = ['0', '1', '5', '9', ',', '.', '$', ' ', '-', 'e', '1', '2'];
  for (let i = 0; i < ITER * 2; i += 1) {
    const seed = BASE_SEED + 200000 + i;
    const rng = makeRng(seed);
    const length = rng.int(1, 9);
    let input = '';
    for (let k = 0; k < length; k += 1) input += rng.pick(alphabet);
    const expectedOk = grammar.test(input.trim()) && input.trim() !== '';
    let parsed = null;
    try {
      parsed = money.parseDollarsToCents(input, { maxCents: Number.MAX_SAFE_INTEGER });
    } catch (error) {
      assert.ok(error instanceof money.MoneyError, `seed=${seed} unexpected error type for ${JSON.stringify(input)}`);
    }
    assert.equal(parsed !== null, expectedOk, `seed=${seed} input=${JSON.stringify(input)}`);
    if (parsed !== null) {
      const clean = input.trim().replace(/^\$\s*/, '').replace(/,/g, '');
      const [whole, frac = ''] = clean.split('.');
      assert.equal(parsed, Number(whole) * 100 + Number(frac.padEnd(2, '0') || 0), `seed=${seed} ${JSON.stringify(input)}`);
    }
  }
});
