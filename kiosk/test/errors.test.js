// What a person is told when a request fails.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { errorText, getCallableErrorInfo } from '../src/services/callableErrors.js';

const failure = (code, message, details) => Object.assign(new Error(message), { code, details });

test("the server's own sentence is shown as it is", () => {
  assert.equal(errorText(failure('functions/permission-denied', 'Invalid admin PIN.')), 'Invalid admin PIN.');
  assert.equal(errorText(failure('functions/already-exists', 'PIN already exists. Please choose another.')), 'PIN already exists. Please choose another.');
});

test('a bare code word never reaches the screen', () => {
  for (const word of ['internal', 'INTERNAL', 'deadline-exceeded', 'unavailable', 'unknown', 'permission-denied', 'unauthenticated']) {
    const said = errorText(failure(`functions/${word.toLowerCase()}`, word), 'Failed to save.');
    assert.match(said, /\w+ \w+ \w+/);
    assert.ok(!said.includes(word));
  }
});

test('a code we have no sentence for uses the words of the screen', () => {
  assert.equal(errorText(failure('functions/aborted', 'aborted'), 'Failed to save.'), 'Failed to save.');
  assert.equal(errorText(undefined, 'Failed to save.'), 'Failed to save.');
});

test('database and code errors are not shown raw', () => {
  assert.ok(!errorText(failure('permission-denied', 'Missing or insufficient permissions.')).includes('insufficient'));
  assert.equal(errorText(new TypeError('x is not a function'), 'Failed to save.'), 'Failed to save.');
});

test('messages our own screens throw are kept', () => {
  assert.equal(errorText(new Error('First and last name are required')), 'First and last name are required');
});

test('field problems come through', () => {
  assert.deepEqual(getCallableErrorInfo(failure('functions/invalid-argument', 'Fix this.', { fields: { name: 'Needed' } })).fields, { name: 'Needed' });
});

test("the code comes without Firebase's prefix, which screens compare it to", () => {
  assert.equal(getCallableErrorInfo(failure('functions/failed-precondition', 'This link has expired.')).code, 'failed-precondition');
});
