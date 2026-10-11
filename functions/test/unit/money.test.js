'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const money = require('../../money');

test('parseDollarsToCents accepts the supported input shapes', () => {
  assert.equal(money.parseDollarsToCents('75'), 7500);
  assert.equal(money.parseDollarsToCents('75.5'), 7550);
  assert.equal(money.parseDollarsToCents('75.00'), 7500);
  assert.equal(money.parseDollarsToCents('$75.05'), 7505);
  assert.equal(money.parseDollarsToCents(' 1,250.50 '), 125050);
  assert.equal(money.parseDollarsToCents('0'), 0);
  assert.equal(money.parseDollarsToCents('0.99'), 99);
  assert.equal(money.parseDollarsToCents(75), 7500);
  assert.equal(money.parseDollarsToCents(19.99), 1999);
});

test('parseDollarsToCents rejects malformed or unsafe input instead of clamping', () => {
  for (const bad of ['', '   ', 'abc', '-5', '5.123', '1e3', '75.', '.5', '1,25', '$$5', null, undefined, {}, NaN, -1, Infinity]) {
    assert.throws(() => money.parseDollarsToCents(bad), money.MoneyError, `should reject ${String(bad)}`);
  }
  assert.throws(() => money.parseDollarsToCents('10000.01'), /sanity limit/);
  assert.equal(money.parseDollarsToCents('10000.00'), 1_000_000);
  assert.equal(money.parseDollarsToCents('500', { maxCents: 50_000 }), 50_000);
  assert.throws(() => money.parseDollarsToCents('501', { maxCents: 50_000 }), /sanity limit/);
});

test('parse error messages carry the caller label', () => {
  assert.throws(() => money.parseDollarsToCents('x', { label: 'Registration fee' }), /Registration fee/);
});

test('formatUsd and toInputString', () => {
  assert.equal(money.formatUsd(0), '$0.00');
  assert.equal(money.formatUsd(5), '$0.05');
  assert.equal(money.formatUsd(7500), '$75.00');
  assert.equal(money.formatUsd(125050), '$1,250.50');
  assert.equal(money.formatUsd(1_000_000), '$10,000.00');
  assert.equal(money.formatUsd(-500), '-$5.00');
  assert.equal(money.toInputString(7505), '75.05');
  assert.equal(money.toInputString(0), '0.00');
  assert.throws(() => money.toInputString(-1), money.MoneyError);
  assert.throws(() => money.formatUsd(1.5), money.MoneyError);
});

test('input strings round-trip through the parser', () => {
  for (const cents of [0, 1, 99, 100, 7550, 125050, 1_000_000]) {
    assert.equal(money.parseDollarsToCents(money.toInputString(cents)), cents);
  }
});

test('centsToDollarsNumber produces exact two-decimal numbers', () => {
  assert.equal(money.centsToDollarsNumber(7550), 75.5);
  assert.equal(money.centsToDollarsNumber(7), 0.07);
  assert.equal(JSON.stringify({ a: money.centsToDollarsNumber(1999) }), '{"a":19.99}');
  assert.throws(() => money.centsToDollarsNumber(-1), money.MoneyError);
  assert.throws(() => money.centsToDollarsNumber(0.5), money.MoneyError);
});

test('sumCents and multiplyCents are exact integer arithmetic', () => {
  assert.equal(money.sumCents([]), 0);
  assert.equal(money.sumCents([1999, 1, 0]), 2000);
  assert.equal(money.multiplyCents(4000, 3), 12000);
  assert.equal(money.multiplyCents(4000, 0), 0);
  assert.throws(() => money.sumCents([1, -1]), money.MoneyError);
  assert.throws(() => money.sumCents([1.5]), money.MoneyError);
  assert.throws(() => money.multiplyCents(100, -1), money.MoneyError);
  assert.throws(() => money.multiplyCents(100, 1.5), money.MoneyError);
});

test('prorateCents rounds half up with integer arithmetic', () => {
  assert.equal(money.prorateCents(10000, 4, 4), 10000);
  assert.equal(money.prorateCents(10000, 0, 4), 0);
  assert.equal(money.prorateCents(10000, 1, 4), 2500);
  assert.equal(money.prorateCents(10000, 1, 3), 3333);
  assert.equal(money.prorateCents(10000, 2, 3), 6667);
  // exact half rounds up: 1 cent * 1/2 = 0.5 -> 1
  assert.equal(money.prorateCents(1, 1, 2), 1);
  assert.equal(money.prorateCents(3, 1, 2), 2);
  assert.throws(() => money.prorateCents(100, 5, 4), money.MoneyError);
  assert.throws(() => money.prorateCents(100, 1, 0), money.MoneyError);
  assert.throws(() => money.prorateCents(100, -1, 4), money.MoneyError);
});

test('moneyView returns the cents/display/input triple', () => {
  assert.deepEqual(money.moneyView(7550), { cents: 7550, display: '$75.50', input: '75.50' });
  assert.throws(() => money.moneyView(-1), money.MoneyError);
});

test('dollarsNumberToCents converts QuickBooks amounts exactly and rejects odd values', () => {
  assert.equal(money.dollarsNumberToCents(75.5), 7550);
  assert.equal(money.dollarsNumberToCents(0), 0);
  assert.equal(money.dollarsNumberToCents(1234567.89), 123456789);
  assert.throws(() => money.dollarsNumberToCents(10.005), money.MoneyError);
  assert.throws(() => money.dollarsNumberToCents(-1), money.MoneyError);
  assert.throws(() => money.dollarsNumberToCents('abc'), money.MoneyError);
  assert.throws(() => money.dollarsNumberToCents(undefined), money.MoneyError);
});
