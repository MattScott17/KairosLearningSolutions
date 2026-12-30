// Every function someone can call from a browser checks who is asking.
// A new function fails here until it has a check, or is added to PUBLIC below
// with the reason it is safe to leave open.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');

const source = readFileSync(join(__dirname, '../../index.js'), 'utf8');

const PUBLIC = {
  createAccount: 'the sign up screen; limited per address',
  endSession: 'signing out; only works for the device that is signed in',
  getPaymentLinkContext: 'opened from an emailed link; checks its secret token',
  attachPaymentMethodByToken: 'opened from an emailed link; checks its secret token',
  getWaiverSigningContext: 'opened from an emailed link; checks its secret token',
  signWaiverByToken: 'opened from an emailed link; checks its secret token',
  listOpenClasses: 'the public class list',
  submitRegistration: 'the public sign up form; limited per address'
};

const CHECKS = /\b(requireOwner|requireStaff|requireClassOwner|applyOwnerEnrollmentEvent|getAuthorizedParent)\(request\b|\bassertActiveEmployeeSession\(|\bgetUserByPin\(/;

const callables = source.split(/^(?=exports\.\w+ = )/m).slice(1)
  .map((text) => ({ name: text.match(/^exports\.(\w+)/)[1], text }))
  .filter(({ text }) => /^exports\.\w+ = (onCall|classCallable)\(/.test(text))
  // Up to the end of the function, so a helper defined after it doesn't count.
  .map(({ name, text }) => ({ name, body: text.slice(0, text.search(/^\}?\)+;/m)) }));

test('every callable function checks who is asking, or is listed as public', () => {
  assert.ok(callables.length > 90);
  const open = callables.filter(({ body }) => !CHECKS.test(body)).map(({ name }) => name).sort();
  assert.deepEqual(open, Object.keys(PUBLIC).sort());
});

test('applyOwnerEnrollmentEvent, which some of them lean on, checks for an owner', () => {
  const body = source.slice(source.indexOf('const applyOwnerEnrollmentEvent ='));
  assert.match(body.slice(0, body.indexOf('\n};')), /requireClassOwner\(request\)/);
});

test('nothing unpacks the sign-in fields by hand', () => {
  const found = source.split('\n').filter((line) => /\badminPin\b/.test(line) && !/^\s*\/\//.test(line));
  assert.equal(found.length, 2, found.join('\n')); // both inside requireOwner
});
