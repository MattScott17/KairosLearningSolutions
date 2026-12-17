'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { isEmailLinkSignInEvent } = require('../../parentAuthPolicy');

test('only email link sign-ins pass the parent sign-in policy', () => {
  assert.equal(isEmailLinkSignInEvent({ eventType: 'providers/cloud.auth/eventTypes/user.beforeSignIn:emailLink' }), true);
  assert.equal(isEmailLinkSignInEvent({ eventType: 'providers/cloud.auth/eventTypes/user.beforeCreate:emailLink' }), true);
  for (const method of ['password', 'google.com', 'phone', 'anonymous', '']) {
    assert.equal(isEmailLinkSignInEvent({ eventType: `providers/cloud.auth/eventTypes/user.beforeSignIn:${method}` }), false, method);
  }
  assert.equal(isEmailLinkSignInEvent({}), false);
  assert.equal(isEmailLinkSignInEvent(null), false);
  assert.equal(isEmailLinkSignInEvent({ eventType: 'x:emailLink:password' }), false);
});
