'use strict';

// Regression tests written from a mutation-testing pass over money.js: each
// assertion below kills a mutant that the pre-existing suite let survive.

const test = require('node:test');
const assert = require('node:assert/strict');
const money = require('../../money');

const MAX = Number.MAX_SAFE_INTEGER;

test('sumCents refuses a total beyond the safe-integer range instead of returning an imprecise number', () => {
  assert.equal(money.sumCents([MAX]), MAX);
  assert.throws(() => money.sumCents([MAX, 1]), money.MoneyError);
  assert.throws(() => money.sumCents([MAX, MAX]), money.MoneyError);
});

test('multiplyCents refuses a product beyond the safe-integer range', () => {
  assert.equal(money.multiplyCents(MAX, 1), MAX);
  assert.throws(() => money.multiplyCents(MAX, 2), money.MoneyError);
  assert.throws(() => money.multiplyCents(2 ** 40, 2 ** 20), money.MoneyError);
});

test('prorateCents refuses an unsafe intermediate product and a zero denominator', () => {
  assert.throws(() => money.prorateCents(MAX, 2, 2), money.MoneyError);
  // numerator 0 passes the numerator <= denominator check, so only the
  // denominator guard can refuse 0/0 (which would otherwise be NaN).
  assert.throws(() => money.prorateCents(100, 0, 0), money.MoneyError);
  assert.equal(money.prorateCents(0, 0, 5), 0);
});
