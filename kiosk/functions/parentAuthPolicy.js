'use strict';

// Parents sign in with an emailed link only. Kept as plain functions so the
// rule can be unit tested without the Identity Platform runtime.

const PASSWORD_NOT_ALLOWED_MESSAGE = 'Kairos parents sign in with an emailed link. Passwords are not used.';

// Auth blocking events carry eventType like "providers/cloud.auth/eventTypes/
// user.beforeSignIn:emailLink"; a password sign-in ends in ":password".
const isEmailLinkSignInEvent = (event) => /:emailLink$/.test(String(event?.eventType || ''));

module.exports = { PASSWORD_NOT_ALLOWED_MESSAGE, isEmailLinkSignInEvent };
