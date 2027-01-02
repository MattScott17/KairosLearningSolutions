const admin = require('firebase-admin');
// firebase-admin v14 removed the namespaced service accessors
// (admin.firestore(), admin.storage(), etc.) — only admin.initializeApp()
// stays on the default export. Use the modular imports instead.
const { getFirestore, FieldValue } = require('firebase-admin/firestore');
const { getStorage } = require('firebase-admin/storage');
const { getAuth: getAdminAuth } = require('firebase-admin/auth');
const { onSchedule } = require('firebase-functions/v2/scheduler');
const { onCall: onFirebaseCall, onRequest, HttpsError } = require('firebase-functions/v2/https');
const { badIdField } = require('./shared/request-ids.mjs');
const { setGlobalOptions } = require('firebase-functions/v2');
const { defineSecret } = require('firebase-functions/params');
const { DateTime } = require('luxon');
const { RRule } = require('rrule');
const crypto = require('crypto');
const classBilling = require('./classBilling');
const classStates = require('./classStates');
const classViews = require('./classViews');
const money = require('./money');
// Rules shared with the screens. See functions/shared.
const { businessZone, isTimeZone } = require('./shared/time-zone.mjs');
const { autoClockOut, entryHours, MAX_TYPED_SHIFT_HOURS } = require('./shared/hours.mjs');
const { AUTOMATIC_WAIVER_STEPS, CARD_PAGE_READY } = require('./shared/features.mjs');
const { payPeriodAt } = require('./shared/pay-period.mjs');
const { timeText, wallDateTimeText } = require('./shared/format.mjs');
const { OPERATING_HOURS, BOOKING_GRACE_MINUTES, BOOKABLE_ROOMS } = require('./shared/rooms.mjs');
const { DEFAULT_TUTOR_SUBJECTS, GRADE_LEVELS, TUTOR_HOURS, WORK_TYPES, isPin, nameProblem } = require('./shared/lists.mjs');
const { WEEKDAYS } = require('./shared/weekdays.mjs');
const { EVENT_TYPE_COLORS, colors } = require('./shared/colors.mjs');
const { mergeEdits, sameValue } = require('./shared/merge-edits.mjs');
const { brandedEmailHtml, escapeHtml } = require('./shared/email-layout.mjs');
const { KIOSK_URL, OFFICE, cleanEmail, isEmail } = require('./shared/contact.mjs');
const websiteContent = require('./websiteContent');
const { createClassStore, StoreError } = require('./classStore');
const { createBillingEngine } = require('./classBillingEngine');
const { createQuickbooksInvoiceClient, QuickbooksError } = require('./quickbooksClient');

admin.initializeApp();
const db = getFirestore();

// Encrypts the QuickBooks access/refresh tokens at rest (see
// encryptQuickbooksToken/decryptQuickbooksToken below) so a Firestore-level
// data exposure alone wouldn't hand over live QuickBooks credentials — a
// second layer behind the secureSettings collection's own
// allow-read/write-if-false rule. Held in Secret Manager, not Firestore,
// so the key never sits next to the data it protects. Bound globally
// (rather than per-function) so every v2 function in this file — current
// and future — gets it injected without individually opting in and
// risking a silent gap.
const QUICKBOOKS_TOKEN_ENCRYPTION_KEY = defineSecret('QUICKBOOKS_TOKEN_ENCRYPTION_KEY');

// Every callable goes through here. Ids name database records, so a broken one
// is refused once, before any function looks it up and crashes.
const onCall = (...args) => {
  const handler = args.pop();
  return onFirebaseCall(...args, (request) => {
    const field = badIdField(request.data);
    if (field) throw new HttpsError('invalid-argument', `${field} is not a valid id.`);
    return handler(request);
  });
};

setGlobalOptions({ secrets: [QUICKBOOKS_TOKEN_ENCRYPTION_KEY] });

const SETTINGS_COLLECTION = 'settings';
const SETTINGS_DOC = 'appSettings';
// The Resend API key lives here, not on the public settings/appSettings doc
// (which is publicly readable for timezone/payPeriodStartDate/ownerEmail) —
// a secret stored there would be readable by anyone with the app's public
// Firebase config. This collection is Cloud-Functions-only.
const SECURE_SETTINGS_COLLECTION = 'secureSettings';
const TIME_ENTRIES_COLLECTION = 'timeEntries';
const SESSIONS_COLLECTION = 'sessions';
const USERS_COLLECTION = 'users';
const PINS_COLLECTION = 'pins';
// Per-account data that must not sit on the publicly-readable users doc
// (currently just the staff member's email address). Cloud-Functions-only;
// served to owners through listAccountEmails.
const USER_PRIVATE_COLLECTION = 'userPrivate';
const ROOM_RESERVATIONS_COLLECTION = 'roomReservations';
const ROOM_BLOCK_RULES_COLLECTION = 'roomBlockRules';
const ROOM_BLOCK_INSTANCES_COLLECTION = 'roomBlockInstances';
const PIN_ATTEMPTS_COLLECTION = 'pinAttempts';
const MAX_PIN_ATTEMPTS = 8;
const PIN_LOCKOUT_BASE_MS = 30000;
const DELETED_TIME_ENTRIES_COLLECTION = 'deletedTimeEntries';
const LEADS_COLLECTION = 'leads';
const STUDENTS_COLLECTION = 'students';
const LEAD_REMINDER_INTERVAL_HOURS = 24;
const LEAD_MAX_REMINDERS = 2;
const TUTOR_AVAILABILITY_COLLECTION = 'tutorAvailability';
const CALENDAR_EVENTS_COLLECTION = 'calendarEvents';
const CALENDAR_EVENT_SERIES_COLLECTION = 'calendarEventSeries';
const CALENDAR_EVENT_WINDOW_DAYS_PAST = 31;
const CALENDAR_EVENT_WINDOW_DAYS_FUTURE = 120;
const CALENDAR_DEFAULT_SESSION_DURATION_HOURS = 1;
const WAIVER_SIGN_TOKEN_TTL_DAYS = 15;
const STUDENTS_WAIVERS_COLLECTION = 'studentWaivers';
const FAMILIES_COLLECTION = 'families';
const PAYMENT_LINK_TOKEN_TTL_DAYS = 15;
const QUICKBOOKS_OAUTH_SCOPE = 'com.intuit.quickbooks.accounting com.intuit.quickbooks.payment';
const QUICKBOOKS_OAUTH_CALLBACK_URL = 'https://us-central1-kairostimetracker.cloudfunctions.net/quickbooksOAuthCallback';
const QUICKBOOKS_AUTH_BASE_URL = 'https://appcenter.intuit.com/connect/oauth2';
const QUICKBOOKS_TOKEN_URL = 'https://oauth.platform.intuit.com/oauth2/v1/tokens/bearer';
const QUICKBOOKS_API_BASE_URL = 'https://quickbooks.api.intuit.com';
const QUICKBOOKS_SANDBOX_API_BASE_URL = 'https://sandbox-quickbooks.api.intuit.com';
// Unset (every existing deployment) means production. A separate dev
// project can set QUICKBOOKS_ENVIRONMENT=sandbox in functions/.env to
// exercise the invoice path against Intuit's sandbox company. A plain
// environment variable, deliberately NOT defineString(): a declared param
// makes `firebase deploy` and the emulator prompt for a value.
const isQuickbooksSandbox = () => process.env.QUICKBOOKS_ENVIRONMENT === 'sandbox';
const getQuickbooksApiBaseUrl = () => (
  isQuickbooksSandbox() ? QUICKBOOKS_SANDBOX_API_BASE_URL : QUICKBOOKS_API_BASE_URL
);
const QUICKBOOKS_TOKEN_REFRESH_BUFFER_SECONDS = 120;
const QUICKBOOKS_CUSTOMER_CLAIM_TTL_SECONDS = 30;
// A family's transient 'attaching' payment claim older than this is from an
// attempt that crashed or timed out before its catch-block rollback could
// run — longer than the attach functions' 120s timeout, so a live attempt
// is never mistaken for a stale one.
const ATTACHING_CLAIM_TTL_MINUTES = 5;
const QUICKBOOKS_TOKEN_ENCRYPTION_ALGORITHM = 'aes-256-gcm';
const QUICKBOOKS_TOKEN_ENCRYPTION_IV_LENGTH = 12;
const QUICKBOOKS_TOKEN_ENCRYPTION_VERSION_PREFIX = 'v1';

// The Secret Manager value can be any operator-chosen passphrase (no fixed
// length requirement) — hashing it to 32 bytes gives aes-256-gcm the exact
// key length it requires regardless of what was actually typed in.
const getQuickbooksTokenEncryptionKey = () => (
  crypto.createHash('sha256').update(QUICKBOOKS_TOKEN_ENCRYPTION_KEY.value()).digest()
);

// Encrypts a QuickBooks access/refresh token before it's ever written to
// Firestore — see the comment on QUICKBOOKS_TOKEN_ENCRYPTION_KEY above for
// why. A fresh random IV per call (required for GCM's security guarantees;
// reusing an IV with the same key breaks confidentiality) plus the auth
// tag are stored alongside the ciphertext since both are needed to decrypt
// and neither is secret on its own.
const encryptQuickbooksToken = (plaintext) => {
  const iv = crypto.randomBytes(QUICKBOOKS_TOKEN_ENCRYPTION_IV_LENGTH);
  const cipher = crypto.createCipheriv(QUICKBOOKS_TOKEN_ENCRYPTION_ALGORITHM, getQuickbooksTokenEncryptionKey(), iv);
  const ciphertext = Buffer.concat([cipher.update(String(plaintext), 'utf8'), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return [
    QUICKBOOKS_TOKEN_ENCRYPTION_VERSION_PREFIX,
    iv.toString('base64'),
    authTag.toString('base64'),
    ciphertext.toString('base64')
  ].join(':');
};

// Inverse of encryptQuickbooksToken. Throws (rather than returning
// something silently wrong) if the stored value isn't in the expected
// versioned format — e.g. a pre-encryption plaintext token left over from
// before this was added — so a caller can't accidentally treat garbage
// bytes as a usable access token.
const decryptQuickbooksToken = (stored) => {
  const parts = String(stored || '').split(':');
  if (parts.length !== 4 || parts[0] !== QUICKBOOKS_TOKEN_ENCRYPTION_VERSION_PREFIX) {
    throw new Error('Stored QuickBooks token is not in the expected encrypted format.');
  }
  const [, ivB64, authTagB64, ciphertextB64] = parts;
  const decipher = crypto.createDecipheriv(
    QUICKBOOKS_TOKEN_ENCRYPTION_ALGORITHM,
    getQuickbooksTokenEncryptionKey(),
    Buffer.from(ivB64, 'base64')
  );
  decipher.setAuthTag(Buffer.from(authTagB64, 'base64'));
  return Buffer.concat([decipher.update(Buffer.from(ciphertextB64, 'base64')), decipher.final()]).toString('utf8');
};
const RATES_COLLECTION = 'rates';
const CUSTOMER_RATES_COLLECTION = 'customerRates';
// Sanity ceiling for an hourly rate, not a real business limit — this
// exists only to catch a fat-fingered rate (e.g. "500" typed into a field
// meant for "50.00", or a stray extra digit) before it silently multiplies
// into a wildly wrong number on a billing report or paycheck. Any
// legitimate rate this app would ever need is far below it.
const MAX_SANE_HOURLY_RATE = 2000;

const BLOCK_INSTANCE_WINDOW_DAYS = 90;
const BOOKABLE_ROOM_IDS = new Set(BOOKABLE_ROOMS.map((room) => room.id));

const getSettingsRef = () => db.collection(SETTINGS_COLLECTION).doc(SETTINGS_DOC);
const getSecureSettingsRef = () => db.collection(SECURE_SETTINGS_COLLECTION).doc(SETTINGS_DOC);
const getSessionRef = (userId) => db.collection(SESSIONS_COLLECTION).doc(userId);

// Marks a user's session active on `deviceId`, inside an existing
// transaction. Called only from loginWithPin/createAccount, i.e. only after
// a PIN has already been verified (or an account just created) — sessions
// writes are Cloud-Functions-only (see firestore.rules) specifically so that
// "activate my session as this device" can never be requested without also
// proving a valid PIN in the same call. Preserves activeEntryId/
// activeEntryStartedAt/sessionVersion exactly as the client-side
// implementation this replaces did.
// Firestore transactions require ALL reads before ANY writes, so a session
// activation that shares a transaction with other writes (createAccount)
// must read the session doc up front, alongside its other reads — this
// helper builds the write payload from an already-fetched snapshot instead
// of reading it itself.
// sessions/{userId} is publicly readable (every signed-in screen subscribes
// to it for forced sign-outs), so the device id that proves "this browser
// holds the session" must never be stored there in plaintext — anyone
// could read it and replay it as {userId, deviceId} to every session-gated
// callable (or plant it in their own localStorage). Only a SHA-256 of it is
// stored; the device id itself is a random UUID that never leaves the
// browser that generated it except inside a callable payload.
const hashDeviceId = (deviceId) => {
  const trimmed = String(deviceId || '').trim();
  return trimmed ? crypto.createHash('sha256').update(trimmed).digest('hex') : null;
};

// Constant-time comparison of a presented device id against a session's
// stored hash.
const sessionMatchesDevice = (sessionData, deviceId) => {
  const presented = hashDeviceId(deviceId);
  const stored = sessionData?.activeDeviceIdHash;
  if (!presented || typeof stored !== 'string' || stored.length !== presented.length) return false;
  return crypto.timingSafeEqual(Buffer.from(presented), Buffer.from(stored));
};

const buildActivatedSessionData = (sessionSnap, deviceId) => {
  const currentVersion = sessionSnap.exists ? (sessionSnap.data().sessionVersion || 0) : 0;
  const activeEntryId = sessionSnap.exists ? (sessionSnap.data().activeEntryId || null) : null;
  const activeEntryStartedAt = sessionSnap.exists ? (sessionSnap.data().activeEntryStartedAt || null) : null;
  const now = new Date().toISOString();

  return {
    sessionVersion: currentVersion + 1,
    status: 'active',
    activeDeviceIdHash: hashDeviceId(deviceId),
    // Scrub the plaintext field older deployments stored here.
    activeDeviceId: FieldValue.delete(),
    signedInAt: now,
    signedOutAt: null,
    lastSeenAt: now,
    forcedReason: null,
    activeEntryId,
    activeEntryStartedAt
  };
};

// For transactions (like loginWithPin's) where the session doc is the ONLY
// read/write involved, so read-then-write in one call is safe.
const activateSessionInTransaction = async (transaction, userId, deviceId) => {
  const sessionRef = getSessionRef(userId);
  const [sessionSnap, userSnap] = await Promise.all([
    transaction.get(sessionRef), transaction.get(db.collection(USERS_COLLECTION).doc(userId))
  ]);
  // Turned off between typing the PIN and getting in.
  if (!userSnap.exists || !userSnap.data().isActive) {
    throw new HttpsError('permission-denied', 'This account is turned off.');
  }
  transaction.set(sessionRef, buildActivatedSessionData(sessionSnap, deviceId), { merge: true });
};
// Saves only what this person changed. If somebody else changed the same box
// since the form was opened, nothing is saved and the person is told. An old
// screen that doesn't send `seen` saves the way it always did.
const keepBothEdits = (current, seen, sent, names, next = 'Check the new version, then save again.') => {
  const { values, conflicts } = mergeEdits(current, seen && typeof seen === 'object' ? seen : null, sent);
  if (conflicts.length) {
    throw new HttpsError('aborted', `Somebody else just changed the ${conflicts.map((key) => names[key] || key).join(' and the ')}, so your change was not saved. ${next}`);
  }
  return values;
};

// The room hours an event really holds. An hour it let go of may have been
// booked by somebody else since, under the same id.
const readRoomHolds = async (transaction, eventId, reservationIds) => {
  const snaps = await Promise.all((Array.isArray(reservationIds) ? reservationIds : []).map((id) => (
    transaction.get(db.collection(ROOM_RESERVATIONS_COLLECTION).doc(id))
  )));
  return snaps.filter((snap) => snap.exists && snap.data().calendarEventId === eventId).map((snap) => snap.ref);
};

const getReservationRef = (roomId, date, startHour) => (
  db.collection(ROOM_RESERVATIONS_COLLECTION).doc(`${roomId}_${date}_${startHour}`)
);
const getBlockInstanceRef = (roomId, date, startHour) => (
  db.collection(ROOM_BLOCK_INSTANCES_COLLECTION).doc(`${roomId}_${date}_${startHour}`)
);

const chunkArray = (items, size) => {
  const chunks = [];
  for (let index = 0; index < items.length; index += size) {
    chunks.push(items.slice(index, index + size));
  }
  return chunks;
};

const getAppTimezone = async () => {
  const settingsSnap = await getSettingsRef().get();
  return businessZone(settingsSnap.exists ? settingsSnap.data() : null);
};

const assertValidHour = (hour) => {
  if (!Number.isInteger(hour) || hour < OPERATING_HOURS.start || hour >= OPERATING_HOURS.end) {
    throw new HttpsError('invalid-argument', 'Invalid room booking hour.');
  }
};

const assertValidRoom = (roomId) => {
  if (!BOOKABLE_ROOM_IDS.has(roomId)) {
    throw new HttpsError('invalid-argument', 'That room cannot be booked.');
  }
};

const assertValidDate = (dateStr, timezone) => {
  const date = DateTime.fromISO(dateStr, { zone: timezone });
  if (!date.isValid) {
    throw new HttpsError('invalid-argument', 'Invalid booking date.');
  }
  return date.startOf('day');
};

const assertValidRuleInput = (data, timezone) => {
  assertValidRoom(data.roomId);
  if (!data.title || !String(data.title).trim()) {
    throw new HttpsError('invalid-argument', 'Please provide a title for the room block.');
  }

  if (!['once', 'daily', 'weekdays', 'weekends', 'weekly', 'custom'].includes(data.recurrenceType)) {
    throw new HttpsError('invalid-argument', 'Invalid recurrence type.');
  }

  assertValidHour(data.startHour);
  if (!Number.isInteger(data.endHour) || data.endHour <= data.startHour || data.endHour > OPERATING_HOURS.end) {
    throw new HttpsError('invalid-argument', 'Invalid room block time range.');
  }

  const startDate = assertValidDate(data.startDate, timezone);
  const endDate = data.endDate ? assertValidDate(data.endDate, timezone) : null;
  if (endDate && endDate < startDate) {
    throw new HttpsError('invalid-argument', 'Block end date cannot be before the start date.');
  }

  if (data.recurrenceType === 'custom') {
    const days = Array.isArray(data.recurrenceDays) ? data.recurrenceDays : [];
    const allValid = days.every((day) => Number.isInteger(day) && day >= 0 && day <= 6);
    if (!days.length || !allValid) {
      throw new HttpsError('invalid-argument', 'Choose at least one custom repeat day.');
    }
  }

  return { startDate, endDate };
};

const sanitizeRateLimitKey = (key) => String(key || 'unknown').replace(/[^a-zA-Z0-9.:_-]/g, '_').slice(0, 200);

// A bare "too many attempts, wait" tells a legitimately-locked-out employee
// nothing about whether that's a few seconds or several minutes — they're
// left guessing whether to sit tight or go find an admin, and likely to
// just keep retrying (which does nothing but does nothing to help them
// either). Naming the actual remaining wait lets them make that call.
const formatWaitDuration = (msRemaining) => {
  const totalSeconds = Math.max(1, Math.ceil(msRemaining / 1000));
  if (totalSeconds < 60) {
    return `${totalSeconds} second${totalSeconds === 1 ? '' : 's'}`;
  }
  const minutes = Math.ceil(totalSeconds / 60);
  return `${minutes} minute${minutes === 1 ? '' : 's'}`;
};

// Per-(IP, PIN) lockout is the primary defense: it stops repeated guesses at
// one PIN without blocking a different employee entering their own correct
// PIN from behind the same NAT/IP (a shared kiosk network). A looser
// per-IP "sweep" throttle catches brute-force scanning across many PINs.
const SWEEP_THRESHOLD = 20;
const SWEEP_WINDOW_MS = 2 * 60 * 1000;
const SWEEP_LOCKOUT_MS = 15000;
const MAX_PIN_LOCKOUT_MS = 5 * 60 * 1000;

const getPinAttemptRef = (baseKey, pin) => db.collection(PIN_ATTEMPTS_COLLECTION).doc(sanitizeRateLimitKey(`${baseKey}:pin:${pin}`));
const getSweepAttemptRef = (baseKey) => db.collection(PIN_ATTEMPTS_COLLECTION).doc(sanitizeRateLimitKey(`${baseKey}:sweep`));

// Check-and-reserve in ONE transaction: the attempt is counted as a failure
// up front (per-PIN and sweep), and recordPinAttemptResult(..., true)
// refunds it. Counting only after the lookup (the old shape) meant every
// request that STARTED before the first failure was written passed the
// check — a parallel burst of all 10,000 PINs sailed straight past both
// limits. Reserving first serializes the burst on the sweep doc, so at most
// SWEEP_THRESHOLD attempts per window get through however they're sent.
const assertPinAttemptsAllowed = async (baseKey, pin) => {
  const pinRef = getPinAttemptRef(baseKey, pin);
  const sweepRef = getSweepAttemptRef(baseKey);

  await db.runTransaction(async (transaction) => {
    const [pinSnap, sweepSnap] = await Promise.all([transaction.get(pinRef), transaction.get(sweepRef)]);
    const now = Date.now();
    const pinState = pinSnap.exists ? pinSnap.data() : { count: 0, lockedUntil: 0 };
    const sweepState = sweepSnap.exists ? sweepSnap.data() : { count: 0, windowStart: 0, lockedUntil: 0 };

    for (const state of [pinState, sweepState]) {
      if (state.lockedUntil && state.lockedUntil > now) {
        throw new HttpsError('resource-exhausted', `Too many attempts. Please wait ${formatWaitDuration(state.lockedUntil - now)} before trying again.`);
      }
    }

    const pinCount = (pinState.count || 0) + 1;
    const pinLockedUntil = pinCount >= MAX_PIN_ATTEMPTS
      ? now + Math.min(MAX_PIN_LOCKOUT_MS, PIN_LOCKOUT_BASE_MS * Math.pow(2, pinCount - MAX_PIN_ATTEMPTS))
      : 0;
    transaction.set(pinRef, { count: pinCount, lockedUntil: pinLockedUntil, updatedAt: now });

    const windowStart = sweepState.windowStart && now - sweepState.windowStart < SWEEP_WINDOW_MS
      ? sweepState.windowStart
      : now;
    const sweepCount = (windowStart === sweepState.windowStart ? sweepState.count || 0 : 0) + 1;
    const sweepLockedUntil = sweepCount >= SWEEP_THRESHOLD ? now + SWEEP_LOCKOUT_MS : 0;
    transaction.set(sweepRef, { count: sweepCount, windowStart, lockedUntil: sweepLockedUntil, updatedAt: now });
  });
};

// Settles an attempt reserved by assertPinAttemptsAllowed. A failure needs
// no write — the reservation already counted it. A success resets the
// per-PIN counter and refunds the sweep slot the reservation took.
const recordPinAttemptResult = async (baseKey, pin, succeeded) => {
  if (!succeeded) return;

  const pinRef = getPinAttemptRef(baseKey, pin);
  const sweepRef = getSweepAttemptRef(baseKey);
  await db.runTransaction(async (transaction) => {
    const sweepSnap = await transaction.get(sweepRef);
    transaction.set(pinRef, { count: 0, lockedUntil: 0, updatedAt: Date.now() });
    if (!sweepSnap.exists) return;
    const sweepState = sweepSnap.data();
    const count = Math.max(0, (sweepState.count || 0) - 1);
    transaction.set(sweepRef, {
      ...sweepState,
      count,
      // A lock this attempt's own reservation tripped isn't earned once the
      // attempt turns out to have succeeded.
      lockedUntil: count < SWEEP_THRESHOLD ? 0 : (sweepState.lockedUntil || 0),
      updatedAt: Date.now()
    });
  });
};

const CREATE_ACCOUNT_WINDOW_MS = 10 * 60 * 1000;
const CREATE_ACCOUNT_MAX_PER_WINDOW = 5;
const CREATE_ACCOUNT_LOCKOUT_MS = 10 * 60 * 1000;

// createAccount has no PIN/token to guess, so assertPinAttemptsAllowed/
// recordPinAttemptResult above (which only throttle FAILED attempts) don't
// help: it's reachable over the network by anyone with the app's public
// config (intentional physical-kiosk walk-up self-registration, called
// straight from Login.jsx with no PIN), and a run of *successful* calls
// (each with a unique name) is itself the abuse case here — spam accounts,
// not a guessed secret. This is a plain sliding-window cap on total calls
// per IP regardless of outcome, same check-before/record-after shape as
// the PIN-attempt helpers.
const assertCreateAccountRateLimitAllowed = async (rateLimitKey) => {
  if (!rateLimitKey) return;
  const snap = await db.collection(PIN_ATTEMPTS_COLLECTION).doc(sanitizeRateLimitKey(`${rateLimitKey}:create_account`)).get();
  const state = snap.exists ? snap.data() : { lockedUntil: 0 };
  if (state.lockedUntil && state.lockedUntil > Date.now()) {
    throw new HttpsError('resource-exhausted', `Too many accounts created from this network recently. Please wait ${formatWaitDuration(state.lockedUntil - Date.now())} and try again.`);
  }
};

const recordCreateAccountAttempt = async (rateLimitKey) => {
  if (!rateLimitKey) return;
  const ref = db.collection(PIN_ATTEMPTS_COLLECTION).doc(sanitizeRateLimitKey(`${rateLimitKey}:create_account`));
  await db.runTransaction(async (transaction) => {
    const snap = await transaction.get(ref);
    const state = snap.exists ? snap.data() : { count: 0, windowStart: 0, lockedUntil: 0 };

    const windowStart = state.windowStart && Date.now() - state.windowStart < CREATE_ACCOUNT_WINDOW_MS
      ? state.windowStart
      : Date.now();
    const count = (windowStart === state.windowStart ? state.count || 0 : 0) + 1;
    // >= , not >: the lock only takes effect on the NEXT call (this one
    // already passed the assertCreateAccountRateLimitAllowed check above,
    // using state as of BEFORE this increment) — with `>`, the count has
    // to reach MAX_PER_WINDOW + 1 before locking, which lets one extra
    // call through beyond the documented "N calls per window" cap.
    // Confirmed live: with `>` this let a 6th call succeed against a
    // MAX_PER_WINDOW of 5. Matches SWEEP_THRESHOLD's own `>=` above.
    const lockedUntil = count >= CREATE_ACCOUNT_MAX_PER_WINDOW ? Date.now() + CREATE_ACCOUNT_LOCKOUT_MS : 0;

    transaction.set(ref, { count, windowStart, lockedUntil, updatedAt: Date.now() });
  });
};

// PINs are looked up via the pins/{pin} -> {userId} reverse index rather than
// a `where('pin', ...)` query against the users collection. The users
// collection is publicly readable (employee names/roles are shown across the
// app), so the PIN itself must never live there — the pins collection is
// Cloud-Functions-only (denied to clients in firestore.rules), keeping PINs
// out of reach even though usernames/roles stay visible.
//
// `recordSuccess: false` lets a caller that has its own follow-up write (e.g.
// loginWithPin's session activation) run the success bookkeeping concurrently
// with it instead of serially before it; the caller then owns calling
// recordPinAttemptResult(rateLimitKey, pin, true).
const getUserByPin = async (pin, { requireOwner = false, rateLimitKey = null, recordSuccess = true } = {}) => {
  const trimmedPin = String(pin || '').trim();
  if (!trimmedPin) {
    throw new HttpsError('invalid-argument', 'PIN is required.');
  }

  // Anything else can't be somebody's PIN, or even name a record to look up.
  if (!isPin(trimmedPin)) {
    throw new HttpsError('permission-denied', requireOwner ? 'Invalid admin PIN.' : 'Invalid PIN or inactive account.');
  }

  // The lockout check and the pin lookup are independent reads — run them
  // together. A locked-out caller still gets the lockout error (the lookup
  // result is simply discarded).
  const [, pinSnap] = await Promise.all([
    rateLimitKey ? assertPinAttemptsAllowed(rateLimitKey, trimmedPin) : null,
    db.collection(PINS_COLLECTION).doc(trimmedPin).get()
  ]);
  const userId = pinSnap.exists ? pinSnap.data().userId : null;
  const userSnap = userId ? await db.collection(USERS_COLLECTION).doc(userId).get() : null;
  const userData = userSnap && userSnap.exists ? userSnap.data() : null;

  const isValid = Boolean(
    userData &&
    userData.isActive &&
    (!requireOwner || userData.role === 'owner')
  );

  if (!isValid) {
    if (rateLimitKey) await recordPinAttemptResult(rateLimitKey, trimmedPin, false);
    throw new HttpsError('permission-denied', requireOwner ? 'Invalid admin PIN.' : 'Invalid PIN or inactive account.');
  }

  if (rateLimitKey && recordSuccess) await recordPinAttemptResult(rateLimitKey, trimmedPin, true);

  return {
    id: userSnap.id,
    ...userData
  };
};

const getRateLimitKeyFromRequest = (request) => (
  request?.rawRequest?.ip || request?.rawRequest?.headers?.['x-forwarded-for'] || 'unknown'
);

// The signed-in person behind a request, looked up on the server, or null.
// Everything a function stamps ("created by") comes from this, never from a
// name or id the screen sent.
const getActiveSessionUser = async ({ userId, deviceId, ownerOnly = false } = {}) => {
  const trimmedUserId = String(userId || '').trim();
  const trimmedDeviceId = String(deviceId || '').trim();
  if (!trimmedUserId || !trimmedDeviceId) return null;

  const [userSnap, sessionSnap] = await Promise.all([
    db.collection(USERS_COLLECTION).doc(trimmedUserId).get(),
    getSessionRef(trimmedUserId).get()
  ]);
  if (!userSnap.exists || !sessionSnap.exists) return null;

  const userData = userSnap.data();
  const sessionData = sessionSnap.data();
  if (
    !userData?.isActive ||
    (ownerOnly && userData.role !== 'owner') ||
    sessionData?.status !== 'active' ||
    !sessionMatchesDevice(sessionData, trimmedDeviceId)
  ) {
    return null;
  }

  return { id: userSnap.id, ...userData };
};

// The two doors into every staff function: an active session, or a PIN.
// Call one of these first. test/unit/access.test.js lists the few functions
// that are open to the public and fails when a new one has no check.
const requireOwner = async (request) => {
  const { adminPin, ownerUserId, deviceId } = request.data || {};
  return await getActiveSessionUser({ userId: ownerUserId, deviceId, ownerOnly: true })
    || getUserByPin(adminPin, { requireOwner: true, rateLimitKey: getRateLimitKeyFromRequest(request) });
};

const requireStaff = async (request) => {
  const { pin, ownerUserId, deviceId } = request.data || {};
  return await getActiveSessionUser({ userId: ownerUserId, deviceId })
    || getUserByPin(pin, { rateLimitKey: getRateLimitKeyFromRequest(request) });
};

const getRuleDateWindow = (rule, timezone) => {
  const now = DateTime.now().setZone(timezone).startOf('day');
  const ruleStart = DateTime.fromISO(rule.startDate, { zone: timezone }).startOf('day');
  const ruleEnd = rule.endDate
    ? DateTime.fromISO(rule.endDate, { zone: timezone }).startOf('day')
    : now.plus({ days: BLOCK_INSTANCE_WINDOW_DAYS - 1 });

  const windowStart = ruleStart > now ? ruleStart : now;
  const windowLimit = now.plus({ days: BLOCK_INSTANCE_WINDOW_DAYS - 1 });
  const windowEnd = ruleEnd < windowLimit ? ruleEnd : windowLimit;

  return { windowStart, windowEnd };
};

const matchesRuleOnDate = (rule, dateTime, timezone) => {
  const weekday = Number(dateTime.toFormat('c')) % 7;
  switch (rule.recurrenceType) {
    case 'once':
      return dateTime.toFormat('yyyy-MM-dd') === rule.startDate;
    case 'daily':
      return true;
    case 'weekdays':
      return weekday >= 1 && weekday <= 5;
    case 'weekends':
      return weekday === 0 || weekday === 6;
    case 'weekly': {
      const startDay = Number(DateTime.fromISO(rule.startDate, { zone: timezone }).toFormat('c')) % 7;
      return weekday === startDay;
    }
    case 'custom':
      return (rule.recurrenceDays || []).includes(weekday);
    default:
      return false;
  }
};

const buildBlockInstancesForRule = (rule, timezone) => {
  const { windowStart, windowEnd } = getRuleDateWindow(rule, timezone);
  if (windowEnd < windowStart) return [];

  const instances = [];
  let cursor = windowStart;
  while (cursor <= windowEnd) {
    if (matchesRuleOnDate(rule, cursor, timezone)) {
      const date = cursor.toFormat('yyyy-MM-dd');
      for (let hour = rule.startHour; hour < rule.endHour; hour += 1) {
        instances.push({
          id: `${rule.roomId}_${date}_${hour}`,
          roomId: rule.roomId,
          date,
          startHour: hour,
          endHour: hour + 1,
          title: rule.title,
          ruleId: rule.id
        });
      }
    }
    cursor = cursor.plus({ days: 1 });
  }

  return instances;
};

const ensureInstancesAreAvailable = async (instances) => {
  // Run all existence checks in parallel (chunked to avoid hitting Firestore read limits)
  const chunks = chunkArray(instances, 200);
  for (const chunk of chunks) {
    const results = await Promise.all(
      chunk.flatMap((instance) => [
        getBlockInstanceRef(instance.roomId, instance.date, instance.startHour).get(),
        getReservationRef(instance.roomId, instance.date, instance.startHour).get()
      ])
    );

    for (let i = 0; i < results.length; i += 2) {
      const existingBlock = results[i];
      const existingReservation = results[i + 1];
      if (existingBlock.exists) {
        throw new HttpsError('already-exists', 'One or more room block hours conflict with an existing block.');
      }
      if (existingReservation.exists) {
        throw new HttpsError('failed-precondition', 'One or more room block hours already have a tutor booking.');
      }
    }
  }
};

const writeInstancesInBatches = async (instances, transform) => {
  const chunks = chunkArray(instances, 400);
  for (const chunk of chunks) {
    const batch = db.batch();
    chunk.forEach((instance) => {
      transform(batch, instance);
    });
    await batch.commit();
  }
};

// Like writeInstancesInBatches, but re-checks each instance's reservation
// doc inside the same transaction as its write. ensureInstancesAreAvailable
// above is a plain (non-transactional) pre-check — it's a fast, friendly
// fail for the common case of an already-booked slot, but leaves a gap
// between that check and the eventual batch write where a same-instant
// reserveRoomSlot call could land unnoticed, producing a live reservation
// and an admin block instance for the same slot with no warning. This closes
// that gap per-chunk (each instance's own transaction, not one giant
// transaction across a whole rule's instances, which could exceed Firestore's
// per-transaction write limit for a long-running 90-day rule).
//
// It also re-checks that no other block took the hours (two owners at once),
// and that the block itself wasn't deleted meanwhile: its hours would stay
// taken with nothing left to remove them by.
const writeInstancesWithConflictCheck = async (ruleId, instances, transform) => {
  const chunks = chunkArray(instances, 200);
  for (const chunk of chunks) {
    await db.runTransaction(async (transaction) => {
      const ruleSnap = await transaction.get(db.collection(ROOM_BLOCK_RULES_COLLECTION).doc(ruleId));
      if (!ruleSnap.exists || ruleSnap.data().active !== true) {
        throw new HttpsError('not-found', 'Room block rule not found.');
      }
      const blockSnaps = await Promise.all(chunk.map((instance) => (
        transaction.get(getBlockInstanceRef(instance.roomId, instance.date, instance.startHour))
      )));
      if (blockSnaps.some((snap) => snap.exists && snap.data().ruleId !== ruleId)) {
        throw new HttpsError('already-exists', 'One or more room block hours conflict with an existing block.');
      }
      const reservationRefs = chunk.map((instance) => (
        getReservationRef(instance.roomId, instance.date, instance.startHour)
      ));
      const reservationSnaps = await Promise.all(reservationRefs.map((ref) => transaction.get(ref)));

      const conflict = reservationSnaps.find((snap) => snap.exists);
      if (conflict) {
        throw new HttpsError('failed-precondition', 'One or more room block hours already have a tutor booking.');
      }

      chunk.forEach((instance) => transform(transaction, instance));
    });
  }
};

exports.reserveRoomSlot = onCall(async (request) => {
  const { roomId, date, startHour, pin } = request.data || {};
  const timezone = await getAppTimezone();
  const bookingDate = assertValidDate(date, timezone);
  assertValidRoom(roomId);
  assertValidHour(startHour);

  // Canonicalize to yyyy-MM-dd (matching buildBlockInstancesForRule's format)
  // and use that everywhere below — a Luxon-parseable but non-canonical
  // client-supplied date string (e.g. a full ISO timestamp) would otherwise
  // build a reservation doc ID / block-instance lookup key that silently
  // doesn't match the canonical block-instance doc for the same day.
  const canonicalDate = bookingDate.toFormat('yyyy-MM-dd');

  const slotStart = bookingDate.set({ hour: startHour, minute: 0, second: 0, millisecond: 0 });
  const bookingCutoff = slotStart.plus({ minutes: BOOKING_GRACE_MINUTES });
  const now = DateTime.now().setZone(timezone);
  if (bookingCutoff <= now) {
    throw new HttpsError('failed-precondition', 'That room can only be booked during its first 30 minutes.');
  }

  const user = await getUserByPin(pin, { rateLimitKey: getRateLimitKeyFromRequest(request) });
  const reservationRef = getReservationRef(roomId, canonicalDate, startHour);
  const blockRef = getBlockInstanceRef(roomId, canonicalDate, startHour);

  let booking = null;
  await db.runTransaction(async (transaction) => {
    const [reservationSnap, blockSnap] = await Promise.all([
      transaction.get(reservationRef),
      transaction.get(blockRef)
    ]);

    if (reservationSnap.exists) {
      throw new HttpsError('already-exists', 'This slot was just booked.');
    }

    if (blockSnap.exists) {
      throw new HttpsError('failed-precondition', 'This room is blocked for that hour.');
    }

    const duplicateEmployeeQuery = db.collection(ROOM_RESERVATIONS_COLLECTION)
      .where('employeeId', '==', user.id)
      .where('date', '==', canonicalDate)
      .where('startHour', '==', startHour)
      .limit(1);

    const duplicateEmployeeSnap = await transaction.get(duplicateEmployeeQuery);
    if (!duplicateEmployeeSnap.empty) {
      throw new HttpsError('failed-precondition', 'You already have a room booked for that hour.');
    }

    const createdAt = DateTime.utc().toISO();
    booking = {
      roomId,
      date: canonicalDate,
      startHour,
      endHour: startHour + 1,
      employeeId: user.id,
      employeeName: user.name,
      createdAt
    };

    transaction.set(reservationRef, booking);
  });

  return {
    bookingId: reservationRef.id,
    booking
  };
});

exports.cancelRoomReservation = onCall(async (request) => {
  const { bookingId, pin, ownerUserId, deviceId } = request.data || {};
  if (!bookingId) {
    throw new HttpsError('invalid-argument', 'Booking ID is required.');
  }

  // Owner session, then any-active-staff session, then PIN — an owner or a
  // logged-in staff member canceling their own reservation from the
  // Schedule page never needs to re-enter a PIN; PIN stays as the fallback
  // for the walk-up BookingPINModal flow, which never had a session at all.
  const sessionOwner = await getActiveSessionUser({ userId: ownerUserId, deviceId, ownerOnly: true });
  const sessionStaff = sessionOwner || await getActiveSessionUser({ userId: ownerUserId, deviceId });
  const user = sessionStaff || await getUserByPin(pin, { rateLimitKey: getRateLimitKeyFromRequest(request) });
  const reservationRef = db.collection(ROOM_RESERVATIONS_COLLECTION).doc(bookingId);

  await db.runTransaction(async (transaction) => {
    const reservationSnap = await transaction.get(reservationRef);
    if (!reservationSnap.exists) {
      throw new HttpsError('not-found', 'Booking not found.');
    }

    const booking = reservationSnap.data();
    if (booking.employeeId !== user.id && user.role !== 'owner') {
      throw new HttpsError('permission-denied', 'This is not your booking.');
    }

    // The event lets go of the room in the same step, so it can never point at
    // an hour somebody else books next. Several hours of one event are canceled
    // at the same time, so its list is read in here too.
    const eventRef = booking.calendarEventId ? getCalendarEventRef(booking.calendarEventId) : null;
    const eventSnap = eventRef ? await transaction.get(eventRef) : null;
    transaction.delete(reservationRef);
    if (!eventSnap?.exists) return;
    const remainingIds = (eventSnap.data().roomReservationIds || []).filter((id) => id !== bookingId);
    transaction.update(eventRef, {
      roomReservationIds: remainingIds.length ? remainingIds : null,
      roomId: remainingIds.length ? eventSnap.data().roomId : null,
      updatedAt: DateTime.utc().toISO()
    });
  });

  return { bookingId };
});

// Any active staff member (session or PIN, via requireStaff) can
// reserve a room for any calendar event — a session, a tour, or a
// freeform event. Writes into the exact same roomReservations
// collection/ID scheme as the walk-up reserveRoomSlot above, so every
// existing room-status UI (FloorPlan.jsx, AdminRoomsTab.jsx, Login.jsx)
// picks up the hold with zero changes. Deliberately does NOT reuse
// reserveRoomSlot's 30-minute booking-cutoff (a walk-up-only rule that
// doesn't apply to an event scheduled in advance) but DOES carry forward
// its duplicate-employee-per-hour check, and adds its own "the slot
// hasn't already ended" sanity check plus an explicit OPERATING_HOURS
// pre-check (friendlier than letting assertValidHour's generic error
// surface from deep inside the call).
exports.reserveEventRoomSlot = onCall(async (request) => {
  const { eventId, roomId, date, startHour, endHour } = request.data || {};

  const trimmedEventId = String(eventId || '').trim();
  if (!trimmedEventId) {
    throw new HttpsError('invalid-argument', 'eventId is required.');
  }
  assertValidRoom(roomId);
  // Bounds-check startHour/endHour BEFORE building the `hours` array below —
  // an out-of-range endHour (e.g. a malicious or buggy caller passing an
  // enormous value) must never reach the array-building loop, which would
  // otherwise allocate an unbounded array before ever rejecting the input.
  if (
    !Number.isInteger(startHour) || !Number.isInteger(endHour) || endHour <= startHour ||
    startHour < OPERATING_HOURS.start || endHour > OPERATING_HOURS.end
  ) {
    throw new HttpsError('failed-precondition', 'This time is outside the room-booking window (7am-9pm).');
  }

  const timezone = await getAppTimezone();
  const bookingDate = assertValidDate(date, timezone);
  const canonicalDate = bookingDate.toFormat('yyyy-MM-dd');
  const hours = [];
  for (let hour = startHour; hour < endHour; hour += 1) hours.push(hour);

  const now = DateTime.now().setZone(timezone);
  const slotEnd = bookingDate.set({ hour: endHour, minute: 0, second: 0, millisecond: 0 });
  if (slotEnd <= now) {
    throw new HttpsError('failed-precondition', 'This time has already passed.');
  }

  const user = await requireStaff(request);

  const eventRef = getCalendarEventRef(trimmedEventId);
  const eventSnap = await eventRef.get();
  if (!eventSnap.exists) {
    throw new HttpsError('not-found', 'Calendar event not found.');
  }

  const reservationRefs = hours.map((hour) => getReservationRef(roomId, canonicalDate, hour));
  const blockRefs = hours.map((hour) => getBlockInstanceRef(roomId, canonicalDate, hour));

  const reservationIds = await db.runTransaction(async (transaction) => {
    const [reservationSnaps, blockSnaps, currentEventSnap] = await Promise.all([
      Promise.all(reservationRefs.map((ref) => transaction.get(ref))),
      Promise.all(blockRefs.map((ref) => transaction.get(ref))),
      transaction.get(eventRef)
    ]);

    // Read the event inside the transaction: two staff (or a double-submit)
    // reserving for the same event would otherwise both succeed on
    // different rooms, and the second event update would overwrite the
    // first's ids — orphaning those reservations, which nothing would ever
    // release.
    if (!currentEventSnap.exists) {
      throw new HttpsError('not-found', 'Calendar event not found.');
    }
    if (currentEventSnap.data().isCanceled) {
      throw new HttpsError('failed-precondition', 'This event was deleted.');
    }
    if ((currentEventSnap.data().roomReservationIds || []).length > 0) {
      throw new HttpsError('failed-precondition', 'This event already has a room. Remove it first to pick a different one.');
    }

    if (reservationSnaps.some((snap) => snap.exists)) {
      throw new HttpsError('already-exists', 'One or more of these hours are already booked.');
    }
    if (blockSnaps.some((snap) => snap.exists)) {
      throw new HttpsError('failed-precondition', 'This room is blocked for one or more of these hours.');
    }

    // Same duplicate-employee-per-hour guard reserveRoomSlot uses, carried
    // forward deliberately (see Architecture Decisions in the spec).
    const duplicateSnaps = await Promise.all(hours.map((hour) => (
      transaction.get(
        db.collection(ROOM_RESERVATIONS_COLLECTION)
          .where('employeeId', '==', user.id)
          .where('date', '==', canonicalDate)
          .where('startHour', '==', hour)
          .limit(1)
      )
    )));
    if (duplicateSnaps.some((snap) => !snap.empty)) {
      throw new HttpsError('failed-precondition', 'You already have a room booked for one of these hours.');
    }

    const createdAt = DateTime.utc().toISO();
    const ids = [];
    hours.forEach((hour, index) => {
      transaction.set(reservationRefs[index], {
        roomId,
        date: canonicalDate,
        startHour: hour,
        endHour: hour + 1,
        employeeId: user.id,
        employeeName: user.name,
        calendarEventId: trimmedEventId,
        createdAt
      });
      ids.push(reservationRefs[index].id);
    });
    transaction.update(eventRef, { roomId, roomReservationIds: ids, updatedAt: createdAt });
    return ids;
  });

  return { roomId, roomReservationIds: reservationIds };
});

exports.createRoomBlockRule = onCall(async (request) => {
  const {
    roomId,
    title,
    startHour,
    endHour,
    recurrenceType,
    recurrenceDays = [],
    startDate,
    endDate = null
  } = request.data || {};

  const timezone = await getAppTimezone();
  assertValidRuleInput({
    roomId,
    title,
    startHour,
    endHour,
    recurrenceType,
    recurrenceDays,
    startDate,
    endDate
  }, timezone);

  const adminUser = await requireOwner(request);
  const ruleRef = db.collection(ROOM_BLOCK_RULES_COLLECTION).doc();
  const createdAt = DateTime.utc().toISO();
  const rule = {
    id: ruleRef.id,
    roomId,
    title: String(title).trim(),
    startHour,
    endHour,
    recurrenceType,
    recurrenceDays: recurrenceType === 'custom' ? recurrenceDays : [],
    startDate,
    endDate,
    active: true,
    createdBy: adminUser.id,
    createdAt
  };

  const instances = buildBlockInstancesForRule(rule, timezone);
  await ensureInstancesAreAvailable(instances);

  await ruleRef.set({
    roomId: rule.roomId,
    title: rule.title,
    startHour: rule.startHour,
    endHour: rule.endHour,
    recurrenceType: rule.recurrenceType,
    recurrenceDays: rule.recurrenceDays,
    startDate: rule.startDate,
    endDate: rule.endDate,
    active: rule.active,
    createdBy: rule.createdBy,
    createdAt: rule.createdAt
  });

  try {
    await writeInstancesWithConflictCheck(ruleRef.id, instances, (writer, instance) => {
      writer.set(getBlockInstanceRef(instance.roomId, instance.date, instance.startHour), {
        roomId: instance.roomId,
        date: instance.date,
        startHour: instance.startHour,
        endHour: instance.endHour,
        title: instance.title,
        ruleId: instance.ruleId,
        createdAt
      });
    });
  } catch (error) {
    // A booking can land between the pre-check and the chunked writes. The
    // admin is told the block failed, so don't leave an active rule (which
    // syncRoomBlockInstancesDaily would keep materializing) or the chunks
    // already written behind — undo both before rethrowing.
    try {
      const writtenSnapshot = await db.collection(ROOM_BLOCK_INSTANCES_COLLECTION)
        .where('ruleId', '==', ruleRef.id)
        .get();
      await writeInstancesInBatches(writtenSnapshot.docs.map((docSnap) => docSnap.ref), (batch, ref) => {
        batch.delete(ref);
      });
      await ruleRef.delete();
    } catch (cleanupError) {
      console.error(`Failed to roll back room block rule ${ruleRef.id} after an instance write failure:`, cleanupError);
    }
    throw error;
  }

  return {
    ruleId: ruleRef.id,
    createdInstances: instances.length
  };
});

exports.deleteRoomBlockRule = onCall(async (request) => {
  const { ruleId } = request.data || {};
  if (!ruleId) {
    throw new HttpsError('invalid-argument', 'Rule ID is required.');
  }

  await requireOwner(request);

  const ruleRef = db.collection(ROOM_BLOCK_RULES_COLLECTION).doc(ruleId);
  const ruleSnap = await ruleRef.get();
  if (!ruleSnap.exists) {
    throw new HttpsError('not-found', 'Room block rule not found.');
  }

  // Off first, so the nightly job can't add hours behind this.
  await ruleRef.update({ active: false });

  const instancesSnapshot = await db.collection(ROOM_BLOCK_INSTANCES_COLLECTION)
    .where('ruleId', '==', ruleId)
    .get();

  const instanceDocs = instancesSnapshot.docs.map((docSnap) => docSnap.ref);
  await writeInstancesInBatches(instanceDocs, (batch, ref) => {
    batch.delete(ref);
  });
  await ruleRef.delete();

  return {
    ruleId,
    deletedInstances: instanceDocs.length
  };
});

// Shared branded shell for every transactional email this file sends —
// wraps caller-supplied inner content (already escaped by the caller via
// escapeHtml(), same as before this helper existed) with the Kairos logo,
// brand-green header accent, an optional CTA button, and (variant: 'full'
// only) a footer with business contact info. Table-based layout with only
// inline styles, no <style> block — many email clients (Outlook in
// particular) strip <head> styles or don't support flexbox/grid, so this
// intentionally does not follow the app's own React/CSS conventions.
//
// variant: 'full' (default) — family-facing emails, includes the footer.
// variant: 'lighter' — staff/tutor-facing notifications, logo header only,
// no footer (these are internal, not a first impression, and per product
// decision don't need the business contact block repeated on every one).
//
// No unsubscribe/preferences link, ever — these are transactional emails
// triggered by a specific action (a booking, a signature, a reminder), not
// a marketing list; unlike the reference campaign email this was modeled
// on, CAN-SPAM's unsubscribe requirement doesn't apply here.

// Internal helper — NOT exported/callable. Holds the actual Resend-calling
// logic so it can be reused by both the client-triggered sendReportEmail
// callable (below, which stays owner-gated via requireOwner) and
// server-initiated call sites that have no user session at all (the lead
// waiver/reminder emails, sent from callables that are already
// owner-gated by other means, and from the scheduled reminder function
// which runs with no session by design). Do not call this from inside a
// db.runTransaction callback — transactions are retried on write
// contention, which would re-send the email on every retry.
// last_event values that mean the message will never be delivered — worth
// surfacing as a real failure rather than a silent "sent". Resend also
// reports transient/in-progress states (queued, sent, delivery_delayed)
// that aren't failures, just not resolved yet.
const RESEND_FAILURE_EVENTS = new Set(['bounced', 'complained', 'failed']);

// Polls Resend's retrieve-email endpoint for up to a few seconds to learn
// the real delivery outcome instead of only trusting that the send POST
// was accepted. This is a bounded, best-effort check — a webhook (Resend
// pushing delivery events to us) would be the zero-latency way to do this,
// but this codebase has no webhook receiver today, so a short poll on the
// send path is the pragmatic option for callers that need an immediate
// answer. Never called for background/sweep sends — see call sites.
const verifyResendDelivery = async (messageId, resendApiKey) => {
  const delaysMs = [1500, 2500];
  for (const delayMs of delaysMs) {
    await new Promise((resolve) => setTimeout(resolve, delayMs));
    let statusResponse;
    try {
      statusResponse = await fetch(`https://api.resend.com/emails/${messageId}`, {
        headers: { Authorization: `Bearer ${resendApiKey}` }
      });
    } catch (error) {
      // A network hiccup on the read side doesn't mean the send failed —
      // the POST already succeeded. Give up on verification, not the send.
      console.error(`Resend delivery-status check failed for ${messageId}:`, error.message || error);
      return 'unknown';
    }
    if (!statusResponse.ok) {
      console.error(`Resend delivery-status check returned HTTP ${statusResponse.status} for ${messageId}`);
      return 'unknown';
    }
    const statusResult = await statusResponse.json().catch(() => null);
    const lastEvent = statusResult?.last_event;
    if (RESEND_FAILURE_EVENTS.has(lastEvent)) {
      throw new HttpsError('internal', `Email was sent but not delivered by Resend (${lastEvent}).`);
    }
    if (lastEvent === 'delivered') {
      return 'delivered';
    }
    // Still queued/sent/delivery_delayed — try again after the next delay.
  }
  return 'unknown';
};

const sendEmailViaResend = async ({ toEmail, subject, htmlBody, pdfBase64, pdfFilename, attachments, fromEmail, verifyDelivery = false }) => {
  if (!toEmail || !subject || !htmlBody) {
    throw new HttpsError('invalid-argument', 'toEmail, subject, and htmlBody are required.');
  }
  if (!isEmail(String(toEmail))) {
    throw new HttpsError('invalid-argument', 'toEmail does not look like a valid email address.');
  }

  // `attachments` (an array of { filename, content }) is the general form,
  // added for callers that need more than one file per email (e.g. the
  // e-signature flow, which sends both signed PDFs in a single message).
  // `pdfBase64`/`pdfFilename` (a single file) is the original, still-used-
  // as-is shape for existing single-attachment callers — normalized into
  // the same array here rather than duplicating the size-check/attach logic
  // for two shapes.
  const resolvedAttachments = attachments || (pdfBase64 && pdfFilename ? [{ filename: pdfFilename, content: pdfBase64 }] : []);

  // Base64 is ~4/3 the size of the decoded bytes; 7,000,000 chars per file
  // is comfortably under both Resend's attachment limit and the callable
  // payload limit, and fails fast with a clear message instead of an
  // opaque platform-level rejection partway through the request.
  const oversizedAttachment = resolvedAttachments.find((a) => a.content && a.content.length > 7_000_000);
  if (oversizedAttachment) {
    throw new HttpsError('invalid-argument', 'An attachment is too large to send.');
  }

  const secureSettingsSnap = await getSecureSettingsRef().get();
  const resendApiKey = secureSettingsSnap.exists ? secureSettingsSnap.data().resendApiKey : null;
  if (!resendApiKey) {
    throw new HttpsError('failed-precondition', 'Resend API key is not configured in Settings.');
  }

  const body = {
    // The display name ("Kairos Learning Solutions") is just an email
    // header and isn't tied to domain verification, so it's safe to brand
    // now — but the address itself has to stay onboarding@resend.dev
    // (Resend's shared sandbox domain) until a real kairoslearningsolutions.com
    // sending domain is verified in Resend; sending from an unverified
    // domain gets rejected outright.
    from: fromEmail || 'Kairos Learning Solutions <onboarding@resend.dev>',
    to: [toEmail],
    subject,
    html: htmlBody
  };

  if (resolvedAttachments.length) {
    body.attachments = resolvedAttachments;
  }

  let response;
  try {
    response = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${resendApiKey}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify(body)
    });
  } catch (error) {
    // A thrown fetch (DNS failure, connection reset, no response at all)
    // would otherwise surface to the client as an opaque generic INTERNAL
    // error with no way to tell "Resend is unreachable" from any other
    // failure mode.
    throw new HttpsError('unavailable', `Could not reach Resend: ${error.message || 'network error'}.`);
  }

  const result = await response.json().catch(() => null);

  if (!response.ok) {
    const detail = result?.message || `HTTP ${response.status}`;
    throw new HttpsError('internal', `Failed to send email via Resend (${detail}).`);
  }

  if (!verifyDelivery || !result?.id) {
    return result || {};
  }

  const deliveryStatus = await verifyResendDelivery(result.id, resendApiKey);
  return { ...result, deliveryStatus };
};

// The Resend API does not support CORS, so it can never be called directly
// from a browser (every request is blocked before it reaches Resend). This
// callable sends the email server-to-server instead, and also keeps the
// Resend API key out of the client entirely.
exports.sendReportEmail = onCall(async (request) => {
  const { toEmail, subject, htmlBody, pdfBase64, pdfFilename, fromEmail } = request.data || {};

  await requireOwner(request);

  return sendEmailViaResend({ toEmail, subject, htmlBody, pdfBase64, pdfFilename, fromEmail, verifyDelivery: true });
});

const syncRoomBlockInstancesInternal = async () => {
  const timezone = await getAppTimezone();
  const rulesSnapshot = await db.collection(ROOM_BLOCK_RULES_COLLECTION)
    .where('active', '==', true)
    .get();

  let createdCount = 0;
  for (const ruleDoc of rulesSnapshot.docs) {
    // One block that can't be filled in must not stop the others.
    try {
      const rule = { id: ruleDoc.id, ...ruleDoc.data() };
      const instances = buildBlockInstancesForRule(rule, timezone);
      const missingInstances = [];

      const chunks = chunkArray(instances, 200);
      for (const chunk of chunks) {
        const results = await Promise.all(
          chunk.flatMap((instance) => [
            getBlockInstanceRef(instance.roomId, instance.date, instance.startHour).get(),
            getReservationRef(instance.roomId, instance.date, instance.startHour).get()
          ])
        );
        for (let i = 0; i < results.length; i += 2) {
          if (!results[i].exists && !results[i + 1].exists) {
            missingInstances.push(chunk[i / 2]);
          }
        }
      }

      if (!missingInstances.length) continue;

      await writeInstancesWithConflictCheck(rule.id, missingInstances, (writer, instance) => {
        writer.set(getBlockInstanceRef(instance.roomId, instance.date, instance.startHour), {
          roomId: instance.roomId,
          date: instance.date,
          startHour: instance.startHour,
          endHour: instance.endHour,
          title: instance.title,
          ruleId: instance.ruleId,
          createdAt: DateTime.utc().toISO()
        });
      });
      createdCount += missingInstances.length;
    } catch (error) {
      console.error(`Room block sync failed for ${ruleDoc.id}:`, error);
    }
  }

  return createdCount;
};

exports.syncRoomBlockInstancesDaily = onSchedule(
  { schedule: '0 5 * * *', timeZone: 'UTC' },
  async () => {
    const created = await syncRoomBlockInstancesInternal();
    console.log(`Room block sync created ${created} future block instances.`);
  }
);

// The fields written when an open entry has passed its automatic end, or null
// when it is already closed or still has time left.
const buildAutoCloseData = (entry, timezone, nowUtc) => {
  if (!entry.clockIn || entry.clockOut) return null;
  const end = autoClockOut(entry.clockIn, timezone);
  if (!end || nowUtc.toMillis() < end.at.getTime()) return null;
  const endISO = end.at.toISOString();
  return buildClosedEntryData(entry, endISO, null, {
    isAutoClockOut: true,
    autoClockOutReason: end.reason,
    autoClockOutDeadline: endISO,
    clockOutReason: end.reason,
    closedBy: 'system'
  });
};

exports.autoClockOutTimeEntries = onSchedule(
  { schedule: 'every 5 minutes', timeZone: 'UTC' },
  async () => {
    const timezone = await getAppTimezone();

    const nowUtc = DateTime.utc();
    const querySnap = await db
      .collection(TIME_ENTRIES_COLLECTION)
      .where('clockOut', '==', null)
      .get();

    if (querySnap.empty) {
      console.log('Auto clock-out: no active entries found.');
      return;
    }

    let updates = 0;
    const due = querySnap.docs.filter((entryDoc) => buildAutoCloseData(entryDoc.data(), timezone, nowUtc));

    for (const { ref, id } of due) {
      try {
        await db.runTransaction(async (transaction) => {
          // Worked out again from the saved entry: the owner may have edited
          // it, or the person clocked out, since the query above.
          const latestEntrySnap = await transaction.get(ref);
          const entry = latestEntrySnap.exists ? latestEntrySnap.data() : null;
          const updateData = entry && buildAutoCloseData(entry, timezone, nowUtc);
          if (!updateData) return;

          let sessionSnap = null;
          if (entry.employeeId) {
            sessionSnap = await transaction.get(getSessionRef(entry.employeeId));
          }

          transaction.update(ref, updateData);

          if (sessionSnap?.exists && sessionSnap.data().activeEntryId === id) {
            const currentVersion = sessionSnap.data().sessionVersion || 0;
            transaction.set(sessionSnap.ref, {
              sessionVersion: currentVersion + 1,
              activeEntryId: null,
              activeEntryStartedAt: null,
              lastClockActionAt: updateData.clockOut
            }, { merge: true });
          }

          updates += 1;
        });
      } catch (err) {
        // Don't let one entry's transaction failure (e.g. transient
        // contention) block every other employee's auto-clock-out in this
        // tick — self-heals on the next scheduled run since the condition
        // re-evaluates, but only if the loop keeps going.
        console.error(`Auto clock-out: failed to close entry ${id}:`, err);
      }
    }

    if (updates > 0) {
      console.log(`Auto clock-out: updated ${updates} entries.`);
    } else {
      console.log('Auto clock-out: no entries needed updates.');
    }
  }
);

// Firestore rules deny direct client deletes on timeEntries ("Prevent
// accidental deletion"), so this is the only way a time entry is ever
// actually removed. It requires owner authorization (PIN or active owner
// session, same as other admin-only actions) and a reason, and it archives
// the entry to `deletedTimeEntries` before deleting it, so a permanent
// delete still leaves an audit trail of who removed what and why.
exports.deleteTimeEntry = onCall(async (request) => {
  const { entryId, reason } = request.data || {};

  if (!entryId) {
    throw new HttpsError('invalid-argument', 'Entry ID is required.');
  }
  if (!reason || !String(reason).trim()) {
    throw new HttpsError('invalid-argument', 'A reason is required to delete a time entry.');
  }

  const adminUser = await requireOwner(request);

  const entryRef = db.collection(TIME_ENTRIES_COLLECTION).doc(entryId);
  const archiveRef = db.collection(DELETED_TIME_ENTRIES_COLLECTION).doc(entryId);
  const now = DateTime.utc().toISO();

  await db.runTransaction(async (transaction) => {
    // Read here, so the archived copy has an edit saved a moment ago.
    const entrySnap = await transaction.get(entryRef);
    if (!entrySnap.exists) {
      throw new HttpsError('not-found', 'Time entry not found.');
    }
    const sessionRef = getSessionRef(entrySnap.data().employeeId);
    const sessionSnap = await transaction.get(sessionRef);
    if (sessionSnap.data()?.activeEntryId === entryId) {
      transaction.set(sessionRef, { activeEntryId: null, activeEntryStartedAt: null }, { merge: true });
    }
    transaction.set(archiveRef, {
      entry: entrySnap.data(),
      deletedBy: adminUser.name || adminUser.id,
      deletedByUserId: adminUser.id,
      reason: String(reason).trim(),
      deletedAt: now
    });
    transaction.delete(entryRef);
  });

  return { entryId };
});

// Puts a deleted entry back as it was, with a line in its history saying so.
exports.restoreTimeEntry = onCall(async (request) => {
  const { entryId } = request.data || {};
  if (!entryId) {
    throw new HttpsError('invalid-argument', 'Entry ID is required.');
  }
  const adminUser = await requireOwner(request);

  const entryRef = db.collection(TIME_ENTRIES_COLLECTION).doc(entryId);
  const archiveRef = db.collection(DELETED_TIME_ENTRIES_COLLECTION).doc(entryId);
  await db.runTransaction(async (transaction) => {
    const [archiveSnap, entrySnap] = await Promise.all([transaction.get(archiveRef), transaction.get(entryRef)]);
    if (!archiveSnap.exists || entrySnap.exists) {
      throw new HttpsError('not-found', 'That entry is not in the deleted list any more.');
    }
    const { entry, reason, deletedAt } = archiveSnap.data();
    // Deleting a running shift clocked the person out. It comes back ended at
    // that moment and flagged, for an owner to check.
    const closed = entry.clockOut ? {} : buildClosedEntryData(entry, deletedAt, null, {
      isAutoClockOut: true,
      autoClockOutReason: 'deleted',
      autoClockOutDeadline: deletedAt,
      clockOutReason: 'deleted',
      closedBy: adminUser.id
    });
    const restored = { ...entry, ...closed };
    await assertNoOverlappingEntry(transaction, entry.employeeId, Date.parse(restored.clockIn), Date.parse(restored.clockOut));
    transaction.set(entryRef, {
      ...restored,
      edits: [...(entry.edits || []), {
        timestamp: DateTime.utc().toISO(),
        editedBy: adminUser.name || adminUser.id,
        comment: `Put back after it was deleted (${reason})`,
        changes: {},
        previous: {}
      }]
    });
    transaction.delete(archiveRef);
  });

  return { entryId };
});

// Every way an open entry gets closed goes through here.
const buildClosedEntryData = (entry, clockOutISO, sessionNotes, extraFields) => {
  const updateData = {
    clockOut: clockOutISO,
    ...entryHours(entry.clockIn, clockOutISO, entry.type),
    ...extraFields
  };

  if (sessionNotes != null && sessionNotes.trim() !== '') {
    updateData.notes = sessionNotes.trim();
  }

  return updateData;
};

// Employee sign-in must already be verified before this trusts a session as
// "this device is genuinely employeeId" — that's exactly what the sessions
// security fix (status/activeDeviceId are Cloud-Functions-only) makes safe
// to check here.
//
// Inside a transaction, pass it in: reading the session outside one waits on a
// second tap's lock, and that tap waits on this one.
const assertActiveEmployeeSession = async (employeeId, deviceId, transaction = null) => {
  const sessionRef = getSessionRef(employeeId);
  const sessionSnap = await (transaction ? transaction.get(sessionRef) : sessionRef.get());
  const sessionData = sessionSnap.exists ? sessionSnap.data() : null;
  const trimmedDeviceId = String(deviceId || '').trim();

  if (
    !sessionData ||
    sessionData.status !== 'active' ||
    !trimmedDeviceId ||
    !sessionMatchesDevice(sessionData, trimmedDeviceId)
  ) {
    throw new HttpsError('permission-denied', 'Not authorized to clock in/out as this employee.');
  }
  return sessionSnap;
};

const VALID_ENTRY_TYPES = new Set(WORK_TYPES.map((work) => work.type));

const assertEntryType = (type, studentId) => {
  if (!VALID_ENTRY_TYPES.has(type)) {
    throw new HttpsError('invalid-argument', 'Invalid entry type.');
  }
  // Hours with no student are left off every family's bill.
  if (type === 'tutoring' && !studentId) {
    throw new HttpsError('invalid-argument', 'Tutoring needs a student.');
  }
};

exports.clockIn = onCall(async (request) => {
  const {
    employeeId, employeeName, type, studentId, studentName, notes, deviceId
  } = request.data || {};

  if (!employeeId || !employeeName) {
    throw new HttpsError('invalid-argument', 'employeeId and employeeName are required.');
  }
  assertEntryType(type, studentId);

  const [, settingsSnap] = await Promise.all([
    assertActiveEmployeeSession(employeeId, deviceId),
    getSettingsRef().get()
  ]);
  const settingsData = settingsSnap.exists ? settingsSnap.data() : {};
  const entryRef = db.collection(TIME_ENTRIES_COLLECTION).doc();
  const sessionRef = getSessionRef(employeeId);
  const nowISO = DateTime.utc().toISO();

  const entry = {
    employeeId,
    employeeName,
    type,
    studentId: studentId || null,
    studentName: studentName || null,
    notes: notes || '',
    clockIn: nowISO,
    clockOut: null,
    totalHours: 0,
    billedHours: null,
    payPeriodId: payPeriodAt(nowISO, settingsData).id,
    isAutoClockOut: false,
    autoClockOutReason: null,
    autoClockOutDeadline: null,
    clockOutReason: null,
    closedBy: null,
    edits: [],
    createdAt: nowISO
  };

  await db.runTransaction(async (transaction) => {
    const sessionSnap = await transaction.get(sessionRef);
    const sessionData = sessionSnap.exists ? sessionSnap.data() : {};
    const activeEntryId = sessionData.activeEntryId || null;

    if (activeEntryId) {
      const activeEntryRef = db.collection(TIME_ENTRIES_COLLECTION).doc(activeEntryId);
      const activeEntrySnap = await transaction.get(activeEntryRef);
      if (activeEntrySnap.exists && !activeEntrySnap.data().clockOut) {
        throw new HttpsError('failed-precondition', 'You are already clocked in. Please clock out first.');
      }
    }

    // A manual entry can cover the present (typed ahead, or a wrong end time).
    // Clocking in on top of it would pay the same time twice.
    const recentSnap = await transaction.get(db.collection(TIME_ENTRIES_COLLECTION)
      .where('employeeId', '==', employeeId)
      .where('clockIn', '>=', DateTime.fromISO(nowISO).toUTC().minus({ days: 2 }).toISO())
      .orderBy('clockIn', 'desc'));
    const nowMs = Date.parse(nowISO);
    const covering = recentSnap.docs.map((doc) => doc.data()).find((data) => (
      data.clockOut && Date.parse(data.clockIn) <= nowMs
        // The spare minute allows for servers whose clocks differ slightly,
        // so clocking out and straight back in never trips this.
        && Date.parse(data.clockOut) > nowMs + 60000
    ));
    if (covering) {
      const until = timeText(covering.clockOut, settingsData);
      throw new HttpsError('already-exists', `Your timesheet already has hours until ${until}. Ask an owner to fix that entry, or clock in after it ends.`);
    }

    // A clock out that landed while this was waiting its turn ends a moment
    // after `nowISO`. Start from there, so the two shifts never overlap.
    entry.clockIn = recentSnap.docs.map((doc) => doc.data())
      .filter((data) => data.clockOut && Date.parse(data.clockIn) <= nowMs && Date.parse(data.clockOut) > nowMs)
      .reduce((latest, { clockOut }) => (Date.parse(clockOut) > Date.parse(latest) ? clockOut : latest), nowISO);

    transaction.set(entryRef, entry);
    transaction.set(sessionRef, {
      activeEntryId: entryRef.id,
      activeEntryStartedAt: entry.clockIn,
      lastClockActionAt: nowISO
    }, { merge: true });
  });

  return { id: entryRef.id, ...entry };
});

exports.clockOut = onCall(async (request) => {
  const { entryId, deviceId, sessionNotes } = request.data || {};
  if (!entryId) {
    throw new HttpsError('invalid-argument', 'entryId is required.');
  }

  const entryRef = db.collection(TIME_ENTRIES_COLLECTION).doc(entryId);

  let closedEntry = null;
  await db.runTransaction(async (transaction) => {
    const entryDoc = await transaction.get(entryRef);
    if (!entryDoc.exists) {
      throw new HttpsError('not-found', 'Time entry not found.');
    }

    const entry = entryDoc.data();
    const sessionSnap = await assertActiveEmployeeSession(entry.employeeId, deviceId, transaction);

    if (entry.clockOut) {
      // The shift ended while they were typing (the automatic clock out, an
      // owner, another device). Their notes still belong to it.
      const late = String(sessionNotes || '').trim();
      const notes = String(entry.notes || '');
      if (late && !notes.includes(late)) {
        entry.notes = notes ? `${notes}\n${late}` : late;
        transaction.update(entryRef, { notes: entry.notes });
      }
      closedEntry = { id: entryId, ...entry };
      return;
    }

    const nowISO = DateTime.utc().toISO();
    const updateData = buildClosedEntryData(entry, nowISO, sessionNotes, {
      isAutoClockOut: false,
      autoClockOutReason: null,
      autoClockOutDeadline: null,
      clockOutReason: 'manual_clock_out',
      closedBy: 'user'
    });

    transaction.update(entryRef, updateData);

    if (sessionSnap.data().activeEntryId === entryId) {
      transaction.set(sessionSnap.ref, {
        activeEntryId: null,
        activeEntryStartedAt: null,
        lastClockActionAt: nowISO
      }, { merge: true });
    }

    closedEntry = { id: entryId, ...entry, ...updateData };
  });

  return closedEntry;
});

// Employee-triggered "close my own entry right at its auto-clock-out
// deadline" — mirrors autoClockOutTimeEntries' logic exactly (same
// buildAutoCloseData helper) so the app can
// show an immediate notice instead of waiting for the next 5-minute cron
// tick. Verifies the caller's own session like clockIn/clockOut do; a
// deadline that hasn't actually passed yet is a no-op, not an error.
exports.checkAndAutoClockOut = onCall(async (request) => {
  const { entryId, deviceId } = request.data || {};
  if (!entryId) {
    throw new HttpsError('invalid-argument', 'entryId is required.');
  }

  const entryRef = db.collection(TIME_ENTRIES_COLLECTION).doc(entryId);
  const timezone = await getAppTimezone();
  let closedEntry = null;

  await db.runTransaction(async (transaction) => {
    const entryDoc = await transaction.get(entryRef);
    if (!entryDoc.exists) return;

    const entry = entryDoc.data();
    if (entry.clockOut) return;

    const sessionSnap = await assertActiveEmployeeSession(entry.employeeId, deviceId, transaction);

    const updateData = buildAutoCloseData(entry, timezone, DateTime.utc());
    if (!updateData) return;

    transaction.update(entryRef, updateData);

    if (sessionSnap.data().activeEntryId === entryId) {
      transaction.set(sessionSnap.ref, {
        activeEntryId: null,
        activeEntryStartedAt: null,
        lastClockActionAt: updateData.clockOut
      }, { merge: true });
    }

    closedEntry = { id: entryId, ...entry, ...updateData };
  });

  return closedEntry;
});

// The hours an owner typed in, once they make sense.
const typedEntryHours = (clockIn, clockOut, type) => {
  const startMs = Date.parse(clockIn);
  const endMs = Date.parse(clockOut);
  if (Number.isNaN(startMs) || Number.isNaN(endMs)) {
    throw new HttpsError('invalid-argument', 'Invalid clock in or clock out time.');
  }
  if (endMs <= startMs) {
    throw new HttpsError('invalid-argument', 'Clock out time must be after clock in time.');
  }
  // Hours typed for later today would be paid again when the person clocks in
  // before them and works through. The end may be a little ahead.
  if (startMs > Date.now() + 60000) {
    throw new HttpsError('invalid-argument', 'That shift hasn\'t started yet. Add it once it has.');
  }
  if (endMs - startMs > MAX_TYPED_SHIFT_HOURS * 3600000) {
    throw new HttpsError('invalid-argument', `One entry can't be longer than ${MAX_TYPED_SHIFT_HOURS} hours. Check the dates.`);
  }
  const hours = entryHours(clockIn, clockOut, type);
  if (hours.totalHours <= 0) {
    throw new HttpsError('invalid-argument', 'Duration is too short (rounds to 0 hours).');
  }
  return hours;
};

// Manual entry creation and edits both let an admin type in arbitrary clock
// in/out times with no cross-check against that employee's other entries —
// a fat-fingered time window can silently double-pay a chunk of overlapping
// time. This looks up that employee's entries and rejects a save whose
// [start, end) window overlaps any existing entry (an entry still clocked
// in, with no clockOut, is treated as open-ended).
const assertNoOverlappingEntry = async (transaction, employeeId, startMs, endMs, excludeEntryId = null) => {
  const existingSnap = await transaction.get(
    db.collection(TIME_ENTRIES_COLLECTION).where('employeeId', '==', employeeId)
  );

  const overlap = existingSnap.docs.find((doc) => {
    if (doc.id === excludeEntryId) return false;
    const data = doc.data();
    const existingStart = new Date(data.clockIn).getTime();
    const existingEnd = data.clockOut ? new Date(data.clockOut).getTime() : Infinity;
    return existingStart < endMs && existingEnd > startMs;
  });

  if (overlap) {
    throw new HttpsError('already-exists', 'This overlaps an existing time entry for this employee.');
  }
};

exports.createManualEntry = onCall(async (request) => {
  const {
    employeeId,
    employeeName,
    type,
    studentId,
    studentName,
    notes,
    clockIn,
    clockOut,
    createdBy
  } = request.data || {};

  const adminUser = await requireOwner(request);

  if (!employeeId || !employeeName) {
    throw new HttpsError('invalid-argument', 'employeeId and employeeName are required.');
  }
  assertEntryType(type, studentId);

  const hours = typedEntryHours(clockIn, clockOut, type);
  const clockInDate = new Date(clockIn);
  const clockOutDate = new Date(clockOut);

  const settingsSnap = await getSettingsRef().get();

  const nowISO = DateTime.utc().toISO();
  const entry = {
    employeeId,
    employeeName,
    type,
    studentId: studentId || null,
    studentName: studentName || null,
    notes: notes || '',
    clockIn: clockInDate.toISOString(),
    clockOut: clockOutDate.toISOString(),
    ...hours,
    payPeriodId: payPeriodAt(clockInDate, settingsSnap.data()).id,
    isAutoClockOut: false,
    autoClockOutReason: null,
    autoClockOutDeadline: null,
    clockOutReason: 'manual_entry',
    closedBy: 'admin',
    isManualEntry: true,
    manualEntryCreatedBy: createdBy || adminUser.name || adminUser.id,
    edits: [],
    createdAt: nowISO
  };

  // Checked and saved together, so the same entry saved twice at once is kept once.
  const docRef = db.collection(TIME_ENTRIES_COLLECTION).doc();
  await db.runTransaction(async (transaction) => {
    await assertNoOverlappingEntry(transaction, employeeId, clockInDate.getTime(), clockOutDate.getTime());
    transaction.set(docRef, entry);
  });
  return { id: docRef.id, ...entry };
});

const EDITABLE_ENTRY_FIELDS = new Set(['clockIn', 'clockOut', 'type', 'studentId', 'studentName', 'notes']);

// Checks what an edit asks for, and writes its times like every other saved
// time: they are sorted and filtered as text.
const cleanEntryUpdates = (sent) => {
  const updates = { ...sent };
  // Sent when someone confirms an automatic clock out. Every edit turns it off.
  delete updates.isAutoClockOut;
  const unknown = Object.keys(updates).find((field) => !EDITABLE_ENTRY_FIELDS.has(field));
  if (unknown) throw new HttpsError('invalid-argument', `"${unknown}" can't be changed on a time entry.`);
  for (const field of ['clockIn', 'clockOut']) {
    if (!updates[field]) continue;
    const ms = Date.parse(updates[field]);
    if (Number.isNaN(ms)) throw new HttpsError('invalid-argument', 'Invalid clock in or clock out time.');
    updates[field] = new Date(ms).toISOString();
  }
  return updates;
};

exports.editTimeEntry = onCall(async (request) => {
  const { entryId, comment, editedBy } = request.data || {};

  const adminUser = await requireOwner(request);

  if (!entryId) {
    throw new HttpsError('invalid-argument', 'entryId is required.');
  }
  if (!comment || !String(comment).trim()) {
    throw new HttpsError('invalid-argument', 'Comment is required for edits.');
  }
  const updates = cleanEntryUpdates(request.data.updates);

  const entryRef = db.collection(TIME_ENTRIES_COLLECTION).doc(entryId);
  const settingsSnap = await getSettingsRef().get();
  const timesChanged = Boolean(updates.clockIn || updates.clockOut);

  // Everything is read and worked out inside the transaction. The person may
  // clock out, or a second owner may edit, while this one is saving: hours
  // worked out from an older read would be wrong, and the other edit would
  // vanish from the audit trail.
  let finalEntry = null;
  await db.runTransaction(async (transaction) => {
    const freshSnap = await transaction.get(entryRef);
    if (!freshSnap.exists) {
      throw new HttpsError('not-found', 'Time entry not found.');
    }
    const freshEntry = freshSnap.data();
    const clockIn = updates.clockIn || freshEntry.clockIn;
    const clockOut = updates.clockOut || freshEntry.clockOut;
    const type = updates.type || freshEntry.type;
    const derived = { totalHours: freshEntry.totalHours };
    if (updates.type) assertEntryType(type, updates.studentId || freshEntry.studentId);

    if (timesChanged || updates.type) {
      const startMs = Date.parse(clockIn);
      // An entry still open runs until now.
      const endMs = clockOut ? Date.parse(clockOut) : Date.now();
      if (clockOut) {
        Object.assign(derived, typedEntryHours(clockIn, clockOut, type));
      } else if (endMs <= startMs) {
        throw new HttpsError('invalid-argument', 'Clock in time can\'t be in the future.');
      }
      if (timesChanged) {
        await assertNoOverlappingEntry(transaction, freshEntry.employeeId, startMs, endMs, entryId);
      }
      if (updates.clockIn) {
        derived.payPeriodId = payPeriodAt(clockIn, settingsSnap.data()).id;
      }
    }

    // Typing an end time for a shift still running clocks that person out.
    if (!freshEntry.clockOut && clockOut) {
      const sessionRef = getSessionRef(freshEntry.employeeId);
      if ((await transaction.get(sessionRef)).data()?.activeEntryId === entryId) {
        transaction.set(sessionRef, { activeEntryId: null, activeEntryStartedAt: null }, { merge: true });
      }
    }

    const previousValues = {};
    for (const key of Object.keys(updates)) {
      if (freshEntry[key] !== undefined) {
        previousValues[key] = freshEntry[key];
      }
    }
    if (timesChanged || updates.type) {
      previousValues.totalHours = freshEntry.totalHours;
      if (freshEntry.billedHours !== undefined) previousValues.billedHours = freshEntry.billedHours;
    }

    const edit = {
      timestamp: DateTime.utc().toISO(),
      editedBy: editedBy || adminUser.name || adminUser.id,
      comment: String(comment).trim(),
      changes: updates,
      previous: previousValues
    };

    const updateData = {
      ...updates,
      ...derived,
      isAutoClockOut: false,
      autoClockOutReason: null,
      autoClockOutDeadline: null,
      clockOutReason: clockOut ? 'admin_edit' : freshEntry.clockOutReason || null,
      closedBy: clockOut ? 'admin' : freshEntry.closedBy || null,
      edits: [...(freshEntry.edits || []), edit]
    };
    transaction.update(entryRef, updateData);
    finalEntry = { id: entryId, ...freshEntry, ...updateData };
  });

  return finalEntry;
});

const getUserRefFn = (userId) => db.collection(USERS_COLLECTION).doc(userId);
const getUserPrivateRef = (userId) => db.collection(USER_PRIVATE_COLLECTION).doc(userId);
const getPinRefFn = (pin) => db.collection(PINS_COLLECTION).doc(pin);
const createDocIdFromName = (name) => name.trim().toLowerCase().replace(/\s+/g, '_');

// An account keeps its id when it is renamed, so a new person's name can lead
// to somebody else's id. They get the next free one.
const findAccountId = async (name) => {
  const base = createDocIdFromName(name);
  for (let number = 1; number <= 20; number += 1) {
    const id = number === 1 ? base : `${base}_${number}`;
    const snap = await db.collection(USERS_COLLECTION).doc(id).get();
    if (!snap.exists || createDocIdFromName(String(snap.data().name || '')) === base) return id;
  }
  return base;
};

// Employee sign-in. Runs server-side (Admin SDK) so it can look PINs up via
// the Cloud-Functions-only pins/{pin} index and apply the same rate-limiting
// used for the admin PIN elsewhere in this file — previously this ran as a
// client-side Firestore query, which had no server-side lockout at all.
exports.loginWithPin = onCall(async (request) => {
  const { pin, deviceId } = request.data || {};
  const rateLimitKey = getRateLimitKeyFromRequest(request);
  const user = await getUserByPin(pin, { rateLimitKey, recordSuccess: false });

  await Promise.all([
    rateLimitKey ? recordPinAttemptResult(rateLimitKey, String(pin).trim(), true) : null,
    db.runTransaction((transaction) => activateSessionInTransaction(transaction, user.id, deviceId))
  ]);

  return {
    id: user.id,
    name: user.name,
    role: user.role,
    isActive: user.isActive,
    isTutor: !!user.isTutor
  };
});

// Admin-panel PIN gate (distinct from requireOwner, which authorizes a
// specific mutation) — just confirms the PIN belongs to an active owner.
exports.verifyAdminPin = onCall(async (request) => {
  const { pin } = request.data || {};
  await getUserByPin(pin, { requireOwner: true, rateLimitKey: getRateLimitKeyFromRequest(request) });
  return { valid: true };
});

const PIN_UNAVAILABLE_MESSAGE = 'That PIN can\'t be used. Please choose a different PIN.';

exports.createAccount = onCall(async (request) => {
  const { name, pin, deviceId, email } = request.data || {};

  const rateLimitKey = getRateLimitKeyFromRequest(request);
  await assertCreateAccountRateLimitAllowed(rateLimitKey);
  await recordCreateAccountAttempt(rateLimitKey);

  const trimmedName = String(name || '').trim();
  const problem = nameProblem(trimmedName);
  if (problem) throw new HttpsError('invalid-argument', problem);

  const trimmedPin = String(pin || '').trim();
  if (!isPin(trimmedPin)) {
    throw new HttpsError('invalid-argument', 'PIN must be exactly 4 digits.');
  }

  // Optional — most kiosk employee accounts never need one, but a tutor
  // account needs one on file to receive booking/cancellation emails.
  const trimmedEmail = String(email || '').trim();
  if (trimmedEmail && !isEmail(trimmedEmail)) {
    throw new HttpsError('invalid-argument', 'email does not look like a valid email address.');
  }

  // Taken-PIN probes are throttled by the same per-IP PIN lockout as login.
  await assertPinAttemptsAllowed(rateLimitKey, trimmedPin);

  const docId = await findAccountId(trimmedName);
  const userRef = getUserRefFn(docId);
  const pinRef = getPinRefFn(trimmedPin);
  const sessionRef = getSessionRef(docId);
  const existingPinForUserQuery = db.collection(PINS_COLLECTION).where('userId', '==', docId);

  // Older accounts (the original owners) predate the name-slug doc-id
  // scheme and live under unrelated random ids, so the userRef.exists()
  // check below can't see them. Without this, typing an exact existing
  // display name (e.g. an owner's) creates a second, unrelated active
  // account with the same name instead of being rejected.
  await assertNameIsFree(trimmedName, docId);

  return db.runTransaction(async (transaction) => {
    // All reads (including the session doc, for activation below) must
    // happen before any writes in this transaction.
    const [pinSnap, userSnap, existingPinForUserSnap, sessionSnap] = await Promise.all([
      transaction.get(pinRef),
      transaction.get(userRef),
      transaction.get(existingPinForUserQuery),
      transaction.get(sessionRef)
    ]);

    // Any existing doc — active OR deactivated — blocks self-registration.
    // Re-registering a deactivated name used to overwrite the doc with
    // isActive:true, undoing the owner's deactivation with no owner
    // involvement (and resetting role/isTutor, and letting a stranger claim
    // a former employee's history). Reactivation is owner-only
    // (reactivateAccount).
    if (userSnap.exists) {
      throw new HttpsError('already-exists', 'An account with this name already exists. Ask an owner to reactivate it.');
    }

    if (pinSnap.exists) {
      throw new HttpsError('already-exists', PIN_UNAVAILABLE_MESSAGE);
    }

    // If this name is re-registering (e.g. a previously deactivated account
    // re-signing-up with a new PIN), release whatever PIN it held before so
    // it isn't left permanently reserved and unusable by anyone.
    existingPinForUserSnap.docs.forEach((docSnap) => {
      if (docSnap.id !== trimmedPin) {
        transaction.delete(docSnap.ref);
      }
    });

    const now = new Date().toISOString();
    transaction.set(pinRef, { userId: docId, createdAt: now });
    transaction.set(userRef, {
      name: trimmedName,
      role: 'employee',
      isActive: true,
      createdAt: now
    });
    transaction.set(getUserPrivateRef(docId), { email: trimmedEmail || null });
    transaction.set(sessionRef, buildActivatedSessionData(sessionSnap, deviceId), { merge: true });

    return { id: docId, name: trimmedName, role: 'employee', isActive: true, email: trimmedEmail || null };
  }).then(async (created) => {
    // Settle the attempt assertPinAttemptsAllowed reserved above.
    await recordPinAttemptResult(rateLimitKey, trimmedPin, true);
    return created;
  }).catch(async (error) => {
    // A taken PIN is a "this PIN belongs to someone" answer, i.e. the same
    // oracle loginWithPin is — so it counts as a failed PIN attempt against
    // this caller's per-IP lockout exactly like a wrong login PIN does.
    if (error instanceof HttpsError && error.message === PIN_UNAVAILABLE_MESSAGE) {
      await recordPinAttemptResult(rateLimitKey, trimmedPin, false);
    }
    throw error;
  });
});

exports.deactivateAccount = onCall(async (request) => {
  const { userId } = request.data || {};
  const owner = await requireOwner(request);

  const targetId = String(userId || '').trim();
  if (!targetId) {
    throw new HttpsError('invalid-argument', 'userId is required.');
  }
  if (targetId === owner.id) {
    throw new HttpsError('failed-precondition', 'You cannot deactivate your own account.');
  }

  const userRef = getUserRefFn(targetId);
  const targetSnap = await userRef.get();
  if (!targetSnap.exists) {
    throw new HttpsError('not-found', 'User not found.');
  }

  const sessionRef = getSessionRef(targetId);
  const timezone = await getAppTimezone();
  const nowUtc = DateTime.utc();
  const now = nowUtc.toISO();

  await db.runTransaction(async (transaction) => {
    // The owners are read in here so two owners turning each other off at the
    // same moment can't both succeed and leave nobody in charge.
    const [userSnap, ownersSnap, openEntriesSnap] = await Promise.all([
      transaction.get(userRef),
      transaction.get(db.collection(USERS_COLLECTION).where('role', '==', 'owner').where('isActive', '==', true)),
      transaction.get(db.collection(TIME_ENTRIES_COLLECTION).where('employeeId', '==', targetId).where('clockOut', '==', null))
    ]);
    if (!userSnap.exists) {
      throw new HttpsError('not-found', 'User not found.');
    }
    if (userSnap.data().role === 'owner' && userSnap.data().isActive && ownersSnap.docs.every((docSnap) => docSnap.id === targetId)) {
      throw new HttpsError('failed-precondition', 'Cannot deactivate the last active owner account.');
    }

    // They can't clock out once they're signed out, so an open shift ends now
    // (or at its automatic end, if that already passed), marked for checking.
    openEntriesSnap.docs.forEach((entrySnap) => {
      const entry = entrySnap.data();
      const closed = buildAutoCloseData(entry, timezone, nowUtc) || (entry.clockIn && buildClosedEntryData(entry, now, null, {
        isAutoClockOut: true,
        autoClockOutReason: 'account_off',
        autoClockOutDeadline: now,
        clockOutReason: 'account_off',
        closedBy: owner.id
      }));
      if (closed) transaction.update(entrySnap.ref, closed);
    });

    transaction.update(userRef, { isActive: false });
    transaction.set(sessionRef, {
      status: 'signed_out',
      activeDeviceIdHash: null,
      activeDeviceId: FieldValue.delete(),
      signedOutAt: now,
      lastSeenAt: now,
      activeEntryId: null,
      activeEntryStartedAt: null,
      forcedReason: 'account_inactive'
    }, { merge: true });
  });

  return { success: true };
});

// Two active people can't share a name: the kiosk and payroll show names only.
const assertNameIsFree = async (name, exceptId = null) => {
  const wanted = String(name || '').trim().toLowerCase();
  const activeUsersSnap = await db.collection(USERS_COLLECTION).where('isActive', '==', true).get();
  if (activeUsersSnap.docs.some((doc) => doc.id !== exceptId && doc.data().name?.trim().toLowerCase() === wanted)) {
    throw new HttpsError('already-exists', 'A user with this name already exists.');
  }
};

exports.reactivateAccount = onCall(async (request) => {
  const { userId } = request.data || {};
  await requireOwner(request);

  const targetId = String(userId || '').trim();
  if (!targetId) {
    throw new HttpsError('invalid-argument', 'userId is required.');
  }

  const userRef = getUserRefFn(targetId);
  const targetSnap = await userRef.get();
  if (!targetSnap.exists) {
    throw new HttpsError('not-found', 'User not found.');
  }

  await assertNameIsFree(targetSnap.data().name, targetId);
  await userRef.update({ isActive: true });
  return { success: true };
});

// Owner-only. Marks/unmarks an employee as a tutor. isTutor is no more
// sensitive than the existing public role/isActive fields on this doc, so
// it's written with a plain .update() (never .set()) to avoid disturbing
// any other field, same as reactivateAccount above.
exports.setTutorStatus = onCall(async (request) => {
  const { userId, isTutor } = request.data || {};
  await requireOwner(request);

  const targetId = String(userId || '').trim();
  if (!targetId) {
    throw new HttpsError('invalid-argument', 'userId is required.');
  }

  const userRef = getUserRefFn(targetId);
  const targetSnap = await userRef.get();
  if (!targetSnap.exists) {
    throw new HttpsError('not-found', 'User not found.');
  }

  await userRef.update({ isTutor: !!isTutor });
  return { success: true };
});

// Owner-only. No account collects an email at signup except optionally —
// this lets an owner add/edit one afterward (e.g. for an already-existing
// tutor), most importantly so booking/cancellation emails have somewhere
// to go.
exports.updateAccountEmail = onCall(async (request) => {
  const { userId, email } = request.data || {};
  await requireOwner(request);

  const targetId = String(userId || '').trim();
  if (!targetId) {
    throw new HttpsError('invalid-argument', 'userId is required.');
  }

  const trimmedEmail = String(email || '').trim();
  if (trimmedEmail && !isEmail(trimmedEmail)) {
    throw new HttpsError('invalid-argument', 'email does not look like a valid email address.');
  }

  const userRef = getUserRefFn(targetId);
  const targetSnap = await userRef.get();
  if (!targetSnap.exists) {
    throw new HttpsError('not-found', 'User not found.');
  }

  const batch = db.batch();
  batch.set(getUserPrivateRef(targetId), { email: trimmedEmail || null }, { merge: true });
  // Drop any legacy copy from the public users doc.
  batch.update(userRef, { email: FieldValue.delete() });
  await batch.commit();
  return { success: true };
});

// Owner-only. Staff email addresses live in the Cloud-Functions-only
// userPrivate collection (the users collection is publicly readable), so
// the admin Accounts list and the intake tutor picker get them from here.
// Also migrates any legacy email still on a public users doc.
exports.listAccountEmails = onCall(async (request) => {
  await requireOwner(request);

  const [usersSnap, privateSnap] = await Promise.all([
    db.collection(USERS_COLLECTION).get(),
    db.collection(USER_PRIVATE_COLLECTION).get()
  ]);

  const emails = {};
  privateSnap.docs.forEach((docSnap) => {
    emails[docSnap.id] = docSnap.data().email || null;
  });

  const legacy = usersSnap.docs.filter((docSnap) => docSnap.data().email !== undefined);
  for (const chunk of chunkArray(legacy, 200)) {
    const batch = db.batch();
    chunk.forEach((docSnap) => {
      if (!(docSnap.id in emails)) {
        emails[docSnap.id] = docSnap.data().email || null;
        batch.set(getUserPrivateRef(docSnap.id), { email: emails[docSnap.id] }, { merge: true });
      }
      batch.update(docSnap.ref, { email: FieldValue.delete() });
    });
    await batch.commit();
  }

  return { emails };
});

// Owner-only. Corrects a typo'd name entered at account creation. Mirrors
// renameStudent's reasoning (studentsService.js): only the display name is
// updated — the doc's id (derived from the original name at creation)
// intentionally stays put, since historical time-entry records reference
// the account by id, not by name. Unlike students, the users collection is
// Cloud-Functions-only for writes (firestore.rules), so this has to be a
// callable, and it reuses createAccount's case-insensitive collision check
// against other active accounts.
exports.updateAccountName = onCall(async (request) => {
  const { accountId, name } = request.data || {};
  await requireOwner(request);

  const targetId = String(accountId || '').trim();
  if (!targetId) {
    throw new HttpsError('invalid-argument', 'accountId is required.');
  }

  const trimmedName = String(name || '').trim();
  const problem = nameProblem(trimmedName);
  if (problem) throw new HttpsError('invalid-argument', problem);

  const userRef = getUserRefFn(targetId);
  const targetSnap = await userRef.get();
  if (!targetSnap.exists) {
    throw new HttpsError('not-found', 'User not found.');
  }

  await assertNameIsFree(trimmedName, targetId);

  await userRef.update({ name: trimmedName });
  return { name: trimmedName };
});

// Self-or-owner. tutorAvailability is Cloud-Functions-only for writes
// (firestore.rules) because it carries a per-document "only this employee
// or an owner may write" identity requirement that an open Firestore rule
// can't enforce — any browser could otherwise overwrite or spoof any
// tutor's schedule with no identity check. assertActiveEmployeeSession is
// the same self-identity check clockIn/clockOut/editTimeEntry already rely
// on; requireOwner covers an owner editing on a tutor's behalf.

const isValidWeeklyAvailability = (weeklyAvailability) => {
  if (!weeklyAvailability || typeof weeklyAvailability !== 'object') return false;
  return WEEKDAYS.every(({ key: day }) => {
    const hours = weeklyAvailability[day];
    return Array.isArray(hours) && hours.every((h) => (
      TUTOR_HOURS.includes(h)
    ));
  });
};

const isValidSubjects = (subjects, allowedSubjects) => {
  if (!Array.isArray(subjects)) return false;
  return subjects.every((entry) => (
    entry &&
    allowedSubjects.includes(entry.subject) &&
    GRADE_LEVELS.includes(entry.gradeMin) &&
    GRADE_LEVELS.includes(entry.gradeMax) &&
    GRADE_LEVELS.indexOf(entry.gradeMin) <= GRADE_LEVELS.indexOf(entry.gradeMax)
  ));
};

exports.updateTutorAvailability = onCall(async (request) => {
  const { employeeId, weeklyAvailability, subjects, deviceId } = request.data || {};

  const targetId = String(employeeId || '').trim();
  if (!targetId) {
    throw new HttpsError('invalid-argument', 'employeeId is required.');
  }

  try {
    await assertActiveEmployeeSession(targetId, deviceId);
  } catch (err) {
    // Only fall through to the owner-auth path when assertActiveEmployeeSession
    // rejected identity (its one and only failure mode, always thrown as
    // permission-denied) — an unrelated error (e.g. a transient Firestore
    // read failure) should surface as itself, not get masked behind a
    // confusing "Invalid admin PIN" from requireOwner.
    if (!(err instanceof HttpsError) || err.code !== 'permission-denied') {
      throw err;
    }
    await requireOwner(request);
  }

  // assertActiveEmployeeSession only proves identity, not that this employee
  // was ever marked a tutor — without this check, any signed-in employee
  // could self-write a tutorAvailability doc by calling this function
  // directly, bypassing the isTutor-gated UI entirely.
  // These reads target unrelated docs (users/{targetId}, settings) and
  // none depends on another, so fetch them together.
  const tutorAvailabilityRef = db.collection(TUTOR_AVAILABILITY_COLLECTION).doc(targetId);
  const [targetSnap, settingsSnap, savedSnap] = await Promise.all([
    getUserRefFn(targetId).get(),
    getSettingsRef().get(),
    tutorAvailabilityRef.get()
  ]);
  if (!targetSnap.exists || !targetSnap.data().isTutor) {
    throw new HttpsError('failed-precondition', 'This employee is not marked as a tutor.');
  }

  if (!isValidWeeklyAvailability(weeklyAvailability)) {
    throw new HttpsError('invalid-argument', 'weeklyAvailability is invalid.');
  }

  const allowedSubjects = (settingsSnap.exists && settingsSnap.data().tutorSubjects) || DEFAULT_TUTOR_SUBJECTS;
  // A subject the tutor already had stays valid after an owner takes it off the
  // list, or they could never save their hours again.
  const savedSubjects = ((savedSnap.exists && savedSnap.data().subjects) || []).map((entry) => entry.subject);
  if (!isValidSubjects(subjects, [...allowedSubjects, ...savedSubjects])) {
    throw new HttpsError('invalid-argument', 'subjects is invalid.');
  }

  await tutorAvailabilityRef.set({
    employeeId: targetId,
    weeklyAvailability,
    subjects,
    updatedAt: new Date().toISOString()
  }, { merge: true });

  return { success: true };
});

// Owner-only. Lets an owner assign a fresh PIN to any active account —
// e.g. an employee forgot their PIN, or (as happened once) a migration
// left an account's PIN mapping broken. Releases whatever PIN the account
// held before, same as re-registering during createAccount.
exports.resetUserPin = onCall(async (request) => {
  const { userId, newPin } = request.data || {};
  await requireOwner(request);

  const targetId = String(userId || '').trim();
  const trimmedPin = String(newPin || '').trim();
  if (!targetId) {
    throw new HttpsError('invalid-argument', 'userId is required.');
  }
  if (!isPin(trimmedPin)) {
    throw new HttpsError('invalid-argument', 'PIN must be exactly 4 digits.');
  }

  const userRef = getUserRefFn(targetId);
  const newPinRef = getPinRefFn(trimmedPin);
  const existingPinForUserQuery = db.collection(PINS_COLLECTION).where('userId', '==', targetId);

  return db.runTransaction(async (transaction) => {
    const [userSnap, newPinSnap, existingPinForUserSnap] = await Promise.all([
      transaction.get(userRef),
      transaction.get(newPinRef),
      transaction.get(existingPinForUserQuery)
    ]);

    if (!userSnap.exists) {
      throw new HttpsError('not-found', 'User not found.');
    }
    if (newPinSnap.exists && newPinSnap.data().userId !== targetId) {
      throw new HttpsError('already-exists', 'That PIN is already in use by someone else.');
    }

    existingPinForUserSnap.docs.forEach((docSnap) => {
      if (docSnap.id !== trimmedPin) {
        transaction.delete(docSnap.ref);
      }
    });

    transaction.set(newPinRef, { userId: targetId, createdAt: new Date().toISOString() }, { merge: true });
    return { success: true };
  });
});

// Voluntary sign-out. Unauthenticated by design (matches the client-side
// behavior this replaces — a device walking away from its own session
// doesn't need to re-prove a PIN), but since sessions/{userId} writes are
// now Cloud-Functions-only, this is the only way `status`/`activeDeviceId`
// can be changed at all — closing off the direct-Firestore-write path that
// previously let anyone set status:'active' + an attacker-chosen
// activeDeviceId on any account and be accepted as that user with no PIN
// (see firestore.rules comment on the sessions collection).
// Only the device that currently holds the session may end it: without the
// device check anyone could loop endSession({ userId: ownerId }) and keep an
// owner or employee kicked back to the PIN screen, choosing whatever notice
// they see. A call from a device that doesn't hold the session is a no-op
// (it has nothing of its own to sign out), not an error.
const END_SESSION_REASONS = new Set(['manual_sign_out', 'kiosk_auto_sign_out']);

exports.endSession = onCall(async (request) => {
  const { userId, deviceId, reason } = request.data || {};
  const targetId = String(userId || '').trim();
  if (!targetId) {
    throw new HttpsError('invalid-argument', 'userId is required.');
  }

  const sessionRef = getSessionRef(targetId);
  const now = new Date().toISOString();

  await db.runTransaction(async (transaction) => {
    const sessionSnap = await transaction.get(sessionRef);
    if (!sessionSnap.exists || !sessionMatchesDevice(sessionSnap.data(), deviceId)) {
      return;
    }
    const currentVersion = sessionSnap.exists ? (sessionSnap.data().sessionVersion || 0) : 0;
    const activeEntryId = sessionSnap.exists ? (sessionSnap.data().activeEntryId || null) : null;
    const activeEntryStartedAt = sessionSnap.exists ? (sessionSnap.data().activeEntryStartedAt || null) : null;

    transaction.set(sessionRef, {
      sessionVersion: currentVersion + 1,
      status: 'signed_out',
      activeDeviceIdHash: null,
      activeDeviceId: FieldValue.delete(),
      signedOutAt: now,
      lastSeenAt: now,
      forcedReason: END_SESSION_REASONS.has(reason) ? reason : 'manual_sign_out',
      activeEntryId,
      activeEntryStartedAt
    }, { merge: true });
  });

  return { success: true };
});

// Owner-only. settings/appSettings is client-read-only (firestore.rules):
// Cloud Functions trust its fields — where signed waivers and lead PII are
// emailed (leadNotifyEmail/ownerEmail), how payPeriodId is computed
// (payPeriodStartDate/payPeriodLengthDays/timezone), the tutor subject
// allowlist — so an open client write let anyone redirect that data or
// corrupt payroll grouping. Only the whitelisted, validated keys below are
// accepted; the has* credential flags are never client-settable.
const SETTINGS_EDITABLE_VALIDATORS = {
  ownerEmail: (v) => typeof v === 'string' && (v.trim() === '' || isEmail(v.trim())),
  leadNotifyEmail: (v) => typeof v === 'string' && (v.trim() === '' || isEmail(v.trim())),
  leadPhoneScript: (v) => typeof v === 'string' && v.length <= 20000,
  payPeriodStartDate: (v) => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && DateTime.fromISO(v).isValid,
  payPeriodLengthDays: (v) => Number.isInteger(v) && v >= 1 && v <= 366,
  timezone: isTimeZone,
  tutorSubjects: (v) => Array.isArray(v) && v.length <= 200
    && v.every((subject) => typeof subject === 'string' && subject.trim() && subject.length <= 100),
  // Class invoicing (see the "Classes" section at the bottom of this file).
  // registrationFeeTiers arrives as [{id, label, amount: '75.00'}] and is
  // stored as integer cents (see parseRegistrationFeeTiers).
  registrationFeeTiers: (v) => parseRegistrationFeeTiers(v) !== null,
  defaultRegistrationFeeTier: (v) => typeof v === 'string' && /^[a-z0-9_-]{1,30}$/.test(v),
  schoolYearStartMonth: (v) => Number.isInteger(v) && v >= 1 && v <= 12,
  invoiceLeadDays: (v) => Number.isInteger(v) && v >= 0 && v <= 14,
  classBillingEnabled: (v) => typeof v === 'boolean'
};

// [{id, label, amount}] → [{id, label, amountCents}], or null when the shape
// or any amount is invalid. Amounts go through money.js (no clamping).
const parseRegistrationFeeTiers = (value) => {
  if (!Array.isArray(value) || value.length < 1 || value.length > 6) return null;
  const seen = new Set();
  const tiers = [];
  for (const tier of value) {
    if (!tier || typeof tier.id !== 'string' || !/^[a-z0-9_-]{1,30}$/.test(tier.id) || seen.has(tier.id)) return null;
    if (typeof tier.label !== 'string' || !tier.label.trim() || tier.label.length > 60) return null;
    let amountCents;
    try {
      amountCents = money.parseDollarsToCents(tier.amount, { label: 'Registration fee' });
    } catch {
      return null;
    }
    seen.add(tier.id);
    tiers.push({ id: tier.id, label: tier.label.trim(), amountCents });
  }
  return tiers;
};

const SETTING_NAMES = {
  ownerEmail: 'owner email',
  leadNotifyEmail: 'lead notification email',
  leadPhoneScript: 'phone script',
  payPeriodStartDate: 'pay period start date',
  payPeriodLengthDays: 'pay period length',
  timezone: 'time zone',
  tutorSubjects: 'subjects',
  registrationFeeTiers: 'fee levels',
  defaultRegistrationFeeTier: 'default fee level',
  schoolYearStartMonth: 'school year start month',
  invoiceLeadDays: 'days before each class'
};

// As it is stored, so what a form saw can be compared with what is saved.
const storedSetting = (key, value) => {
  if (key === 'registrationFeeTiers') return parseRegistrationFeeTiers(value);
  return typeof value === 'string' && key !== 'leadPhoneScript' ? value.trim() : value;
};

exports.updateSettings = onCall(async (request) => {
  const { settings, seen } = request.data || {};
  const owner = await requireOwner(request);

  if (!settings || typeof settings !== 'object' || Array.isArray(settings)) {
    throw new HttpsError('invalid-argument', 'settings is required.');
  }

  let update = {};
  for (const [key, value] of Object.entries(settings)) {
    const validate = SETTINGS_EDITABLE_VALIDATORS[key];
    if (!validate) {
      throw new HttpsError('invalid-argument', `${key} cannot be changed here.`);
    }
    if (!validate(value)) {
      throw new HttpsError('invalid-argument', key === 'registrationFeeTiers'
        ? 'Check the fee levels: each needs a name and an amount in dollars and cents (for example 75 or 75.00).'
        : `Invalid value for ${key}.`);
    }
    update[key] = storedSetting(key, value);
  }
  if (Object.keys(update).length === 0) {
    throw new HttpsError('invalid-argument', 'No settings to update.');
  }

  const before = (await getSettingsRef().get()).data() || {};
  const seenSettings = seen && typeof seen === 'object'
    ? Object.fromEntries(Object.entries(seen).map(([key, value]) => [key, storedSetting(key, value)]))
    : null;
  update = keepBothEdits(before, seenSettings, update, SETTING_NAMES);

  const touchesClassBilling = ['registrationFeeTiers', 'defaultRegistrationFeeTier', 'classBillingEnabled']
    .some((key) => key in update);
  if (touchesClassBilling) {
    const existingSnap = await getSettingsRef().get();
    const existing = existingSnap.exists ? existingSnap.data() : {};
    const merged = classBilling.normalizeBillingSettings({ ...existing, ...update });
    // The default must be a real, explicitly chosen level — not whatever the
    // normalizer would silently fall back to when the old one is removed.
    const wantedDefault = update.defaultRegistrationFeeTier || existing.defaultRegistrationFeeTier;
    if (wantedDefault && !merged.registrationFeeTiers.some((tier) => tier.id === wantedDefault)) {
      throw new HttpsError('invalid-argument', 'Choose a default registration fee level from the fee levels you saved.');
    }
    if (update.classBillingEnabled === true && existing.hasQuickbooksConnection !== true) {
      throw new HttpsError('failed-precondition', 'Connect QuickBooks before turning on invoicing.');
    }
    if (update.classBillingEnabled === true && !merged.tiersConfigured) {
      throw new HttpsError('failed-precondition', 'Save your registration fee levels before turning on invoicing.');
    }
    if ('registrationFeeTiers' in update) {
      // A fee level that a live class still points at cannot be removed:
      // its students would be stuck waiting for a fee that can't be priced.
      const keptIds = new Set(update.registrationFeeTiers.map((tier) => tier.id));
      const inUse = (await classStore.listClasses()).find((cls) => (
        cls.registrationFeeTier && !keptIds.has(cls.registrationFeeTier)
      ));
      if (inUse) {
        throw new HttpsError('failed-precondition', `The fee level used by "${inUse.name}" can't be removed. Change that class first.`);
      }
    }
  }
  if ('schoolYearStartMonth' in update) {
    const existingSnap = await getSettingsRef().get();
    // Compare against the EFFECTIVE month (the default when never saved).
    const current = classBilling.normalizeBillingSettings(existingSnap.exists ? existingSnap.data() : {}).schoolYearStartMonth;
    if (current !== update.schoolYearStartMonth && (await classStore.hasSchoolYearData())) {
      throw new HttpsError('failed-precondition', 'The school year start month can\'t change once registration fees exist, or families could be charged twice.');
    }
  }

  // Everything above was worked out from `before`. If one of these settings
  // moved since, start over rather than undo it.
  await db.runTransaction(async (transaction) => {
    const now = (await transaction.get(getSettingsRef())).data() || {};
    const moved = Object.keys(update).filter((key) => !sameValue(now[key], before[key]));
    const kept = seenSettings
      ? keepBothEdits(now, before, Object.fromEntries(moved.map((key) => [key, update[key]])), SETTING_NAMES)
      : {};
    transaction.set(getSettingsRef(), { ...update, ...kept }, { merge: true });
  });
  if ('classBillingEnabled' in update) {
    await classStore.appendAuditEvent({
      actor: `owner:${owner.id}`,
      type: update.classBillingEnabled ? 'billing_enabled' : 'billing_disabled'
    });
  }
  return { success: true };
});

// Owner-only. Saves what the public website shows from the kiosk (Admin >
// Website): business hours for now. The doc is settings/website, publicly
// readable like the rest of settings, and the marketing site reads it
// straight from Firestore. Everything is validated in websiteContent.js;
// the client never writes it directly.
exports.updateWebsiteContent = onCall(async (request) => {
  const { content, seen } = request.data || {};
  const owner = await requireOwner(request);
  let update;
  try {
    update = websiteContent.validateWebsiteUpdate(content);
  } catch (error) {
    if (error instanceof websiteContent.WebsiteContentError) {
      throw new HttpsError('invalid-argument', error.message, { fields: error.fields });
    }
    throw error;
  }
  const ref = db.collection(SETTINGS_COLLECTION).doc(websiteContent.WEBSITE_DOC);
  await db.runTransaction(async (transaction) => {
    const saved = (await transaction.get(ref)).data() || {};
    transaction.set(ref, {
      ...keepBothEdits(saved, websiteContent.storedSections(seen), update, { calendar: 'school calendar', summer: 'summer programs' }, 'Leave the Website tab and come back to see the new version.'),
      updatedAt: FieldValue.serverTimestamp(),
      updatedBy: owner.id
    }, { merge: true });
  });
  return { success: true };
});

// Owner-only. Writes the Resend API key to the Cloud-Functions-only
// secureSettings collection and sets a plain boolean flag on the public
// settings doc so the admin UI can show "configured" state without ever
// reading the secret back over an open document.
exports.updateResendApiKey = onCall(async (request) => {
  const { apiKey } = request.data || {};
  await requireOwner(request);

  const trimmedKey = String(apiKey || '').trim();
  if (!trimmedKey) {
    throw new HttpsError('invalid-argument', 'API key is required.');
  }

  await getSecureSettingsRef().set({ resendApiKey: trimmedKey }, { merge: true });
  await getSettingsRef().set({ hasResendApiKey: true }, { merge: true });

  return { success: true };
});

// Owner-only. Same secureSettings/settings split as updateResendApiKey
// above. A Mailchimp API key always ends in "-<datacenter>" (e.g.
// "...-us12") — the datacenter segment is required to build the correct
// API base URL (https://<dc>.api.mailchimp.com/3.0/) and is derived from
// the key itself here rather than asked for separately, since it's not
// meaningful on its own without the key.
exports.updateMailchimpApiKey = onCall(async (request) => {
  const { apiKey, audienceId } = request.data || {};
  await requireOwner(request);

  const trimmedKey = String(apiKey || '').trim();
  const dcMatch = trimmedKey.match(/-([a-z]+\d+)$/);
  if (!trimmedKey || !dcMatch) {
    throw new HttpsError('invalid-argument', 'That doesn\'t look like a valid Mailchimp API key (expected it to end in "-<datacenter>", e.g. "-us12").');
  }
  // Not secret on its own (it's not usable without the API key), but kept
  // alongside it in secureSettings since every future sync call will need
  // both read together.
  const trimmedAudienceId = String(audienceId || '').trim();

  await getSecureSettingsRef().set({
    mailchimpApiKey: trimmedKey,
    mailchimpDatacenter: dcMatch[1],
    ...(trimmedAudienceId ? { mailchimpAudienceId: trimmedAudienceId } : {})
  }, { merge: true });
  await getSettingsRef().set({ hasMailchimpApiKey: true }, { merge: true });

  return { success: true };
});

// Shared by updateEmployeeRate and updateCustomerRate below — parses a
// client-supplied rate into a bounded, finite non-negative number. Throws
// rather than clamping-and-continuing so a mistyped rate (e.g. accidentally
// leaving in a stray character, or transposing digits into something huge)
// surfaces as a rejected save the admin notices immediately, instead of a
// silently "corrected" number that doesn't match what they typed.
const parseBoundedRate = (rawRate, label) => {
  // Number('') and Number(null) are 0, which would save a blank box as $0.
  const blank = rawRate === null || rawRate === undefined || String(rawRate).trim() === '';
  const rate = blank ? NaN : Number(rawRate);
  if (!Number.isFinite(rate) || rate < 0) {
    throw new HttpsError('invalid-argument', `${label} must be a non-negative number.`);
  }
  if (rate > MAX_SANE_HOURLY_RATE) {
    throw new HttpsError('invalid-argument', `${label} of $${rate} is higher than the ${MAX_SANE_HOURLY_RATE}/hr sanity limit — double-check it wasn't a typo.`);
  }
  if (Math.round(rate * 100) / 100 !== rate) {
    throw new HttpsError('invalid-argument', `${label} can't have part cents. Use dollars and cents, like 22.50.`);
  }
  return rate;
};

// Owner-only. Employee pay rates directly determine payroll — previously
// writable straight from the client with no server-side authorization at
// all (firestore.rules had `rates/{rateId}` open to `allow write: if
// true`, and this app has no Firebase Auth, so that meant literally
// anyone with the app's public web config could set any employee's pay
// rate to anything). Moved server-side the same way every other
// financial/authorization-sensitive write in this app already is.
exports.updateEmployeeRate = onCall(async (request) => {
  const { employeeId, tutoringRate, teachingRate, adminRate, ownerUserId, seen } = request.data || {};
  await requireOwner(request);

  const trimmedEmployeeId = String(employeeId || '').trim();
  if (!trimmedEmployeeId) {
    throw new HttpsError('invalid-argument', 'employeeId is required.');
  }

  const sent = {
    tutoringRate: parseBoundedRate(tutoringRate, 'Tutoring rate'),
    teachingRate: parseBoundedRate(teachingRate, 'Teaching rate'),
    adminRate: parseBoundedRate(adminRate, 'Admin rate')
  };
  const ref = db.collection(RATES_COLLECTION).doc(trimmedEmployeeId);
  return db.runTransaction(async (transaction) => {
    const rateData = {
      employeeId: trimmedEmployeeId,
      ...keepBothEdits((await transaction.get(ref)).data(), seen, sent, { tutoringRate: 'tutoring rate', teachingRate: 'teaching rate', adminRate: 'admin rate' }),
      updatedAt: new Date().toISOString(),
      updatedBy: ownerUserId || null
    };
    transaction.set(ref, rateData, { merge: true });
    return rateData;
  });
});

// Owner-only. Customer billing rates feed directly into the customer
// billing report (amounts shown to staff, emailed to families, exported as
// PDF/CSV) — same "open to anyone" gap as employee rates above
// (`customerRates/{rateId}` was `allow write: if true` with no Cloud
// Function in front of it), now closed the same way.
exports.updateCustomerRate = onCall(async (request) => {
  const { studentId, studentName, rate, parentEmail, ownerUserId, seen } = request.data || {};
  await requireOwner(request);

  const trimmedStudentId = String(studentId || '').trim();
  if (!trimmedStudentId) {
    throw new HttpsError('invalid-argument', 'studentId is required.');
  }
  const trimmedParentEmail = String(parentEmail || '').trim();
  if (trimmedParentEmail && !isEmail(trimmedParentEmail)) {
    throw new HttpsError('invalid-argument', 'parentEmail does not look like a valid email address.');
  }

  const sent = {
    // Blank means no rate yet, so the bill keeps saying so. $0 means free.
    rate: String(rate ?? '').trim() === '' ? null : parseBoundedRate(rate, 'Rate'),
    parentEmail: trimmedParentEmail
  };
  const ref = db.collection(CUSTOMER_RATES_COLLECTION).doc(trimmedStudentId);
  return db.runTransaction(async (transaction) => {
    const rateData = {
      studentId: trimmedStudentId,
      studentName: String(studentName || '').trim(),
      ...keepBothEdits((await transaction.get(ref)).data(), seen, sent, { rate: 'rate', parentEmail: 'parent email' }),
      updatedAt: new Date().toISOString(),
      updatedBy: ownerUserId || null
    };
    transaction.set(ref, rateData);
    return rateData;
  });
});

// Owner-only. Same secureSettings/settings split as updateResendApiKey and
// updateMailchimpApiKey above. This only stores the app's own OAuth client
// credentials (from the Intuit Developer dashboard) — it does NOT connect
// the app to a QuickBooks company. That's a separate, not-yet-built OAuth
// authorization-code flow (redirect the owner to Intuit's consent screen,
// handle the callback, exchange the code for an access/refresh token pair
// scoped to one specific company/realm) that these credentials are a
// prerequisite for, not a substitute for.
exports.updateQuickbooksCredentials = onCall(async (request) => {
  const { clientId, clientSecret } = request.data || {};
  await requireOwner(request);

  const trimmedClientId = String(clientId || '').trim();
  const trimmedClientSecret = String(clientSecret || '').trim();
  if (!trimmedClientId || !trimmedClientSecret) {
    throw new HttpsError('invalid-argument', 'Client ID and Client Secret are both required.');
  }

  await getSecureSettingsRef().set({
    quickbooksClientId: trimmedClientId,
    quickbooksClientSecret: trimmedClientSecret
  }, { merge: true });
  await getSettingsRef().set({ hasQuickbooksCredentials: true }, { merge: true });

  return { success: true };
});

// Owner-only. Builds the Intuit consent-screen URL and generates a
// short-lived CSRF `state` value, stored in secureSettings and validated
// by quickbooksOAuthCallback below before any token exchange — closes the
// replay/forged-callback window an authorization-code flow would
// otherwise have.
exports.getQuickbooksAuthUrl = onCall(async (request) => {
  await requireOwner(request);

  const secureSnap = await getSecureSettingsRef().get();
  const secureData = secureSnap.exists ? secureSnap.data() : {};
  if (!secureData.quickbooksClientId) {
    throw new HttpsError('failed-precondition', 'QuickBooks Client ID/Secret haven\'t been configured yet.');
  }

  const state = crypto.randomUUID();
  await getSecureSettingsRef().set({ quickbooksOAuthState: state }, { merge: true });

  const params = new URLSearchParams({
    client_id: secureData.quickbooksClientId,
    scope: QUICKBOOKS_OAUTH_SCOPE,
    redirect_uri: QUICKBOOKS_OAUTH_CALLBACK_URL,
    response_type: 'code',
    state
  });

  return { url: `${QUICKBOOKS_AUTH_BASE_URL}?${params.toString()}` };
});

// PUBLIC — Intuit redirects the owner's browser here via a GET request
// after they approve (or deny) the consent screen; there is no way for a
// callable function to receive that, so this must be an onRequest HTTP
// function, not onCall. The `state` param is the only thing standing in
// for auth here — validated against the value getQuickbooksAuthUrl stored,
// then immediately cleared so it can't be replayed. Never throws back to
// the browser as a raw error; always redirects to the app with a
// success/failure indicator, since this is a top-level browser navigation,
// not an API call a frontend can catch.
exports.quickbooksOAuthCallback = onRequest(async (req, res) => {
  const { code, realmId, state } = req.query;

  try {
    // Check-and-invalidate the CSRF state atomically, so two
    // near-simultaneous requests carrying the same captured state (e.g. a
    // replayed callback URL) can't both pass the check before either write
    // lands — only the transaction that actually clears the stored state
    // wins.
    const secureData = await db.runTransaction(async (transaction) => {
      const secureSnap = await transaction.get(getSecureSettingsRef());
      const freshData = secureSnap.exists ? secureSnap.data() : {};
      if (!state || !freshData.quickbooksOAuthState || state !== freshData.quickbooksOAuthState) {
        return null;
      }
      transaction.set(getSecureSettingsRef(), { quickbooksOAuthState: null }, { merge: true });
      return freshData;
    });
    if (!secureData) {
      res.redirect(`${KIOSK_URL}/?quickbooksConnected=false&reason=invalid_state`);
      return;
    }

    if (!code || !realmId) {
      res.redirect(`${KIOSK_URL}/?quickbooksConnected=false&reason=missing_code`);
      return;
    }

    const basicAuth = Buffer.from(`${secureData.quickbooksClientId}:${secureData.quickbooksClientSecret}`).toString('base64');
    const tokenResponse = await fetch(QUICKBOOKS_TOKEN_URL, {
      method: 'POST',
      headers: {
        Authorization: `Basic ${basicAuth}`,
        'Content-Type': 'application/x-www-form-urlencoded',
        Accept: 'application/json'
      },
      body: new URLSearchParams({
        grant_type: 'authorization_code',
        code: String(code),
        redirect_uri: QUICKBOOKS_OAUTH_CALLBACK_URL
      })
    });

    if (!tokenResponse.ok) {
      const errorBody = await tokenResponse.text();
      console.error('QuickBooks token exchange failed:', errorBody);
      res.redirect(`${KIOSK_URL}/?quickbooksConnected=false&reason=token_exchange_failed`);
      return;
    }

    const tokenData = await tokenResponse.json();
    const expiresAt = DateTime.utc().plus({ seconds: tokenData.expires_in }).toISO();

    await getSecureSettingsRef().set({
      quickbooksAccessToken: encryptQuickbooksToken(tokenData.access_token),
      quickbooksRefreshToken: encryptQuickbooksToken(tokenData.refresh_token),
      quickbooksRealmId: String(realmId),
      quickbooksTokenExpiresAt: expiresAt
    }, { merge: true });
    await getSettingsRef().set({ hasQuickbooksConnection: true }, { merge: true });

    res.redirect(`${KIOSK_URL}/?quickbooksConnected=true`);
  } catch (error) {
    console.error('QuickBooks OAuth callback failed:', error);
    res.redirect(`${KIOSK_URL}/?quickbooksConnected=false&reason=internal_error`);
  }
});

// Internal helper — every function that talks to QuickBooks routes
// through this rather than reading secureSettings' access token directly.
// Fast path: if the stored token isn't near expiry, return it as-is with
// no network call. Otherwise, refresh via Intuit's token endpoint and
// persist the new pair — but only inside a transaction that re-checks the
// stored refresh token still matches what was read before the network
// call, the same pre-read-then-compare-and-swap pattern sendWaiverEmail
// uses for its resend race. Intuit rotates the refresh token on every use,
// so two near-simultaneous callers both refreshing with the same
// (about-to-be-invalidated) token would otherwise leave one caller's
// result silently clobbered — this closes that without needing a
// distributed lock: the loser just uses the winner's already-valid result.
const getValidQuickbooksAccessToken = async () => {
  const secureSnap = await getSecureSettingsRef().get();
  const secureData = secureSnap.exists ? secureSnap.data() : {};
  if (!secureData.quickbooksAccessToken || !secureData.quickbooksRefreshToken || !secureData.quickbooksRealmId) {
    throw new HttpsError('failed-precondition', 'QuickBooks is not connected yet.');
  }

  const expiresAt = secureData.quickbooksTokenExpiresAt ? DateTime.fromISO(secureData.quickbooksTokenExpiresAt) : null;
  const stillValid = expiresAt && expiresAt.minus({ seconds: QUICKBOOKS_TOKEN_REFRESH_BUFFER_SECONDS }) > DateTime.utc();
  if (stillValid) {
    return { accessToken: decryptQuickbooksToken(secureData.quickbooksAccessToken), realmId: secureData.quickbooksRealmId };
  }

  // Compared against the still-encrypted Firestore value below (a
  // ciphertext, not the token itself) to detect whether another caller
  // already won the refresh race — only the plaintext needs decrypting,
  // to actually send in the refresh_token grant request.
  const previousEncryptedRefreshToken = secureData.quickbooksRefreshToken;
  const previousRefreshToken = decryptQuickbooksToken(previousEncryptedRefreshToken);
  const basicAuth = Buffer.from(`${secureData.quickbooksClientId}:${secureData.quickbooksClientSecret}`).toString('base64');
  const refreshResponse = await fetch(QUICKBOOKS_TOKEN_URL, {
    method: 'POST',
    headers: {
      Authorization: `Basic ${basicAuth}`,
      'Content-Type': 'application/x-www-form-urlencoded',
      Accept: 'application/json'
    },
    body: new URLSearchParams({
      grant_type: 'refresh_token',
      refresh_token: previousRefreshToken
    })
  });

  if (!refreshResponse.ok) {
    const errorBody = await refreshResponse.text();
    // A refused refresh token (revoked, expired, disconnected in QuickBooks)
    // will never work again: say reconnect, not "try later".
    // Unless it was refused because another function used it a moment ago:
    // then the new one is already saved, so use that.
    if (refreshResponse.status === 400 || refreshResponse.status === 401) {
      for (let tries = 0; tries < 5; tries += 1) {
        const latest = (await getSecureSettingsRef().get()).data() || {};
        if (latest.quickbooksAccessToken && latest.quickbooksRefreshToken !== previousEncryptedRefreshToken) {
          return { accessToken: decryptQuickbooksToken(latest.quickbooksAccessToken), realmId: latest.quickbooksRealmId };
        }
        // The other function may still be saving it.
        await new Promise((resolve) => setTimeout(resolve, 400));
      }
      throw new HttpsError('failed-precondition', 'QuickBooks needs to be reconnected in Settings.');
    }
    throw new HttpsError('internal', `Failed to refresh QuickBooks access token: ${errorBody}`);
  }
  const refreshData = await refreshResponse.json();
  const newExpiresAt = DateTime.utc().plus({ seconds: refreshData.expires_in }).toISO();
  const encryptedNewAccessToken = encryptQuickbooksToken(refreshData.access_token);
  const encryptedNewRefreshToken = encryptQuickbooksToken(refreshData.refresh_token);

  return db.runTransaction(async (transaction) => {
    const freshSnap = await transaction.get(getSecureSettingsRef());
    const freshData = freshSnap.exists ? freshSnap.data() : {};
    if (freshData.quickbooksRefreshToken !== previousEncryptedRefreshToken) {
      // Another caller already refreshed first — their result is already
      // stored and valid; use it instead of persisting ours.
      return { accessToken: decryptQuickbooksToken(freshData.quickbooksAccessToken), realmId: freshData.quickbooksRealmId };
    }
    transaction.set(getSecureSettingsRef(), {
      quickbooksAccessToken: encryptedNewAccessToken,
      quickbooksRefreshToken: encryptedNewRefreshToken,
      quickbooksTokenExpiresAt: newExpiresAt
    }, { merge: true });
    return { accessToken: refreshData.access_token, realmId: freshData.quickbooksRealmId };
  });
};

// A family (one adult, potentially multiple children) is identified by
// its contact email, trimmed + lowercased — the same durable identity
// signal this app already uses elsewhere (e.g. Mailchimp sync). Valid as
// a Firestore document ID since email addresses can't contain "/". Two
// genuinely different families sharing a contact email (a typo, a shared
// work email) would incorrectly merge under this model — an accepted,
// low-likelihood risk consistent with how this app already trusts contact
// email as an identity signal elsewhere.
const getFamilyRef = (email) => db.collection(FAMILIES_COLLECTION).doc(cleanEmail(email));

const getParentLoginRef = (email) => db.collection(PARENT_LOGINS_COLLECTION).doc(cleanEmail(email));

// A family can have more than one parent, each with their own email. Whichever
// one is used, this gives the family's main email, so a second parent never
// becomes a second family with their own bill. An extra parent only counts
// while the family still lists them.
const getMainFamilyEmail = async (typed) => {
  const email = cleanEmail(typed);
  if (!email) return '';
  const loginSnap = await getParentLoginRef(email).get();
  const main = loginSnap.exists ? cleanEmail(loginSnap.data().familyEmail) : '';
  if (!main) return email;
  const familySnap = await getFamilyRef(main).get();
  return familySnap.exists && (familySnap.data().extraParentEmails || []).includes(email) ? main : email;
};

// Finds an existing customer (active or not) with this display name whose
// primary email matches — used to recover from a customer we created but
// never recorded. Throws when QuickBooks can't say: "not found" here makes a
// second customer.
const findQuickbooksCustomerByNameAndEmail = async (accessToken, realmId, displayName, email) => {
  const literal = String(displayName).replace(/\\/g, '\\\\').replace(/'/g, "\\'");
  const statement = `select * from Customer where DisplayName = '${literal}' and Active in (true,false)`;
  const response = await fetch(
    `${getQuickbooksApiBaseUrl()}/v3/company/${realmId}/query?minorversion=75&query=${encodeURIComponent(statement)}`,
    { headers: { Authorization: `Bearer ${accessToken}`, Accept: 'application/json' }, signal: AbortSignal.timeout(20000) }
  );
  if (!response.ok) {
    const error = new Error(`QuickBooks customer lookup failed (${response.status})`);
    error.status = response.status;
    throw error;
  }
  const data = await response.json();
  const customers = (data.QueryResponse && data.QueryResponse.Customer) || [];
  const wanted = cleanEmail(email);
  const match = customers.find((customer) => (
    customer.PrimaryEmailAddr && cleanEmail(customer.PrimaryEmailAddr.Address) === wanted
  ));
  return match ? match.Id : null;
};

const createQuickbooksCustomer = async (accessToken, realmId, displayName, contactEmail, contactPhone) => {
  const response = await fetch(`${getQuickbooksApiBaseUrl()}/v3/company/${realmId}/customer?minorversion=75`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
      Accept: 'application/json'
    },
    body: JSON.stringify({
      DisplayName: displayName,
      PrimaryEmailAddr: contactEmail ? { Address: contactEmail } : undefined,
      PrimaryPhone: contactPhone ? { FreeFormNumber: contactPhone } : undefined
    }),
    signal: AbortSignal.timeout(20000)
  });

  if (!response.ok) {
    const errorBody = await response.text();
    const isDuplicateName = errorBody.includes('Duplicate Name Exists');
    const error = new Error(`QuickBooks customer creation failed: ${errorBody}`);
    error.isDuplicateName = isDuplicateName;
    error.status = response.status;
    throw error;
  }

  const data = await response.json();
  return data.Customer.Id;
};

// Best-effort caller (from the booking paths) never sees a partially-built
// family doc: this claims intent via a Firestore transaction BEFORE the
// external QuickBooks API call, not just after. findOrCreateStudentForLead
// can dedupe two different leads onto the same family via a shared
// contact email, so two near-simultaneous bookings for that family could
// otherwise both see "no quickbooksCustomerId yet" and both create a
// QuickBooks customer, orphaning a duplicate — the same claim-then-act
// reasoning this app already applies to the waiver double-submit race,
// bounding this to a rare, self-healing worst case (one duplicate
// customer, requiring manual cleanup in QuickBooks) instead of leaving it
// unhandled.
// The family's payment status with a stale 'attaching' claim (see
// ATTACHING_CLAIM_TTL_MINUTES) resolved back to the status it replaced —
// otherwise a crash mid-attach would leave 'attaching' forever, and every
// path that refuses while attaching (attach by link/phone, resend link, the
// automatic ask) would block the family permanently. A legacy claim with no
// attachingClaimedAt is treated as stale.
const getEffectivePaymentStatus = (data) => {
  const status = data?.paymentMethodStatus || null;
  if (status !== 'attaching') return status;
  const claimedAt = data.attachingClaimedAt ? DateTime.fromISO(data.attachingClaimedAt) : null;
  const isFresh = Boolean(claimedAt?.isValid)
    && DateTime.utc().diff(claimedAt, 'minutes').minutes < ATTACHING_CLAIM_TTL_MINUTES;
  return isFresh ? 'attaching' : (data.attachingPreviousStatus || null);
};

const buildAttachingClaim = (previousStatus) => ({
  paymentMethodStatus: 'attaching',
  attachingClaimedAt: DateTime.utc().toISO(),
  attachingPreviousStatus: previousStatus || null
});

const ensureQuickbooksCustomerForFamily = async (email, contactName, contactPhone) => {
  const familyRef = getFamilyRef(email);

  const claim = await db.runTransaction(async (transaction) => {
    const snap = await transaction.get(familyRef);
    const data = snap.exists ? snap.data() : {};
    if (data.quickbooksCustomerId) {
      return { done: true, customerId: data.quickbooksCustomerId };
    }
    const claimedAt = data.customerCreationClaimedAt ? DateTime.fromISO(data.customerCreationClaimedAt) : null;
    const claimAgeSeconds = claimedAt ? DateTime.utc().diff(claimedAt, 'seconds').seconds : null;
    const claimIsFresh = claimAgeSeconds !== null && claimAgeSeconds < QUICKBOOKS_CUSTOMER_CLAIM_TTL_SECONDS;
    if (claimIsFresh) {
      return { done: false, inFlight: true, claimAgeSeconds };
    }
    transaction.set(familyRef, { customerCreationClaimedAt: DateTime.utc().toISO() }, { merge: true });
    return { done: false, inFlight: false };
  });

  if (claim.done) return claim.customerId;

  if (claim.inFlight) {
    // Another call is already creating the customer — poll for the REST of
    // its claim TTL window, not just a fixed few seconds, before giving up
    // and creating a duplicate. QuickBooks customer creation can
    // legitimately take longer than a couple of seconds under load; a
    // short fixed poll would make the claim's 30s TTL mostly decorative,
    // since a second caller would almost always give up and create a
    // duplicate well before that TTL actually expired.
    // Capped well below the claim's own 30s TTL: this poll runs inside a
    // caller (attachPaymentMethodByToken, attachPaymentMethodForLead, or
    // resendPaymentMethodLink) that still has real QuickBooks API calls to
    // make afterward, all under Cloud Functions' default 60s timeout — a
    // poll that used the FULL remaining TTL could eat half that budget by
    // itself. Falling through to create a (rare, self-healing) duplicate
    // customer sooner is a better trade than risking the whole request
    // timing out.
    const pollIntervalMs = 500;
    const maxPollMs = 15000;
    const remainingMs = Math.min(maxPollMs, Math.max(0, (QUICKBOOKS_CUSTOMER_CLAIM_TTL_SECONDS - claim.claimAgeSeconds) * 1000));
    const maxAttempts = Math.ceil(remainingMs / pollIntervalMs);
    for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
      await new Promise((resolve) => setTimeout(resolve, pollIntervalMs));
      const snap = await familyRef.get();
      const data = snap.exists ? snap.data() : {};
      if (data.quickbooksCustomerId) return data.quickbooksCustomerId;
      // The claimant's own attempt already failed and cleared the claim
      // (see the catch block below) — no need to keep waiting out the
      // rest of its original TTL window.
      if (!data.customerCreationClaimedAt) break;
    }
    // The other call never finished within its claim window (crashed,
    // timed out) — fall through and create one ourselves rather than
    // blocking indefinitely.
  }

  // QuickBooks' Customer DisplayName has a documented 500-char max; without
  // a cap here, an overlong name (bad paste, data-entry mistake) would
  // otherwise reach createQuickbooksCustomer and fail with a raw error
  // that surfaces to the caller as an opaque "internal" failure. Capped
  // well under 500 to leave room for the " (email)" suffix the duplicate-
  // name retry below appends.
  // QuickBooks rejects ":" (its sub-customer separator), tabs and newlines in
  // a display name; the address and phone have their own length limits.
  const cleanName = String(contactName || '')
    .replace(/[:\t\r\n]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const trimmedName = (cleanName || 'Unnamed Contact').slice(0, 400);
  const safeEmail = String(email || '').slice(0, 100);
  const safePhone = String(contactPhone || '').slice(0, 21);
  let customerId;
  try {
    const { accessToken, realmId } = await getValidQuickbooksAccessToken();
    const find = (name) => findQuickbooksCustomerByNameAndEmail(accessToken, realmId, name, safeEmail);
    // Each name is written down before it is sent. An earlier try may have
    // reached QuickBooks with only the answer lost, perhaps under a name the
    // family has since changed, so those are looked up first.
    const create = async (name) => {
      await familyRef.set({ customerNamesTried: FieldValue.arrayUnion(name) }, { merge: true });
      return createQuickbooksCustomer(accessToken, realmId, name, safeEmail, safePhone);
    };
    for (const name of (await familyRef.get()).data()?.customerNamesTried || []) {
      customerId = await find(name);
      if (customerId) break;
    }
    if (!customerId) {
      try {
        customerId = await create(trimmedName);
      } catch (error) {
        if (!error.isDuplicateName) throw error;
        // Reuse a customer with this name AND this email. Otherwise two
        // different families genuinely share a name, so add the email to it.
        customerId = await find(trimmedName) || await create(`${trimmedName} (${email})`.slice(0, 500));
      }
    }
  } catch (error) {
    // Any failure (QuickBooks not connected included) gives up the claim, or
    // the next try would sit waiting for a customer nobody is creating.
    await familyRef.set({ customerCreationClaimedAt: null }, { merge: true });
    throw error;
  }

  await familyRef.set({ quickbooksCustomerId: customerId, customerCreationClaimedAt: null, customerNamesTried: FieldValue.delete() }, { merge: true });
  return customerId;
};

const QUICKBOOKS_PAYMENTS_API_BASE_URL = 'https://api.intuit.com';
const QUICKBOOKS_SANDBOX_PAYMENTS_API_BASE_URL = 'https://sandbox.api.intuit.com';
const getQuickbooksPaymentsApiBaseUrl = () => (
  isQuickbooksSandbox() ? QUICKBOOKS_SANDBOX_PAYMENTS_API_BASE_URL : QUICKBOOKS_PAYMENTS_API_BASE_URL
);

// Attaches an already-tokenized card or bank account (from Intuit's Web
// Payments SDK, run client-side on either the public payment page or the
// staff phone-entry page) to a QuickBooks customer as a payment method on
// file. `intuitToken` is a short-lived, single-use token Intuit's own SDK
// produced — never a raw card number, CVV, or bank routing/account number;
// this function (and every caller of it) must never receive or handle
// those directly, only this token.
//
// BEST-EFFORT REPLACE, NOT PURELY ADDITIVE: before POSTing the new card/
// bank account, this now tries to list and delete whatever cards/bank
// accounts already exist on the customer, so "updating" a payment method
// (attachPaymentMethodForLead/resendPaymentMethodLink both allow re-running
// this on a family that already has one on file, as a deliberate "update"
// action) doesn't leave a stale duplicate behind in QuickBooks.
//
// This cleanup step is DELIBERATELY NON-BLOCKING: it's wrapped so that any
// failure (wrong endpoint shape, an unexpected response format, a
// permissions issue) is caught and logged, never thrown — the new
// attach still proceeds. That's not laziness, it's because the GET/DELETE
// endpoint paths and response shapes below are, like the rest of this
// integration, a best-effort reconstruction of QuickBooks Payments'
// documented REST surface (list: GET .../cards or .../bank-accounts
// returning an array; delete: DELETE .../cards/{id} or
// .../bank-accounts/{id}) that could NOT be independently confirmed while
// building this (Intuit's docs render as a JS-heavy page not fully
// fetchable outside a browser). VERIFY BEFORE GOING LIVE, same as
// quickbooksPaymentSdk.js's SDK_SCRIPT_URL warning: open the QuickBooks
// Payments API reference for your connected account and confirm
// listQuickbooksPaymentMethods/deleteQuickbooksPaymentMethod below match
// the real list/delete shape. Until verified, treat this as "usually
// cleans up the old one, but don't rely on it" — worst case (a failed
// delete) is the same as before this change: two payment methods on file,
// not a broken attach.
const listQuickbooksPaymentMethods = async (customerId, type, accessToken) => {
  const endpointPath = type === 'ach' ? 'bank-accounts' : 'cards';
  const response = await fetch(`${getQuickbooksPaymentsApiBaseUrl()}/quickbooks/v4/customers/${customerId}/${endpointPath}`, {
    method: 'GET',
    headers: { Authorization: `Bearer ${accessToken}`, Accept: 'application/json' }
  });
  if (!response.ok) {
    throw new Error(`Failed to list existing ${endpointPath}: ${await response.text()}`);
  }
  const body = await response.json();
  // Response shape unconfirmed (see comment above) — accept either a bare
  // array or an { [endpointPath]: [...] }-style wrapper, whichever this
  // account's API actually returns.
  return Array.isArray(body) ? body : (body?.[endpointPath] || []);
};

const deleteQuickbooksPaymentMethod = async (customerId, type, methodId, accessToken) => {
  const endpointPath = type === 'ach' ? 'bank-accounts' : 'cards';
  const response = await fetch(`${getQuickbooksPaymentsApiBaseUrl()}/quickbooks/v4/customers/${customerId}/${endpointPath}/${methodId}`, {
    method: 'DELETE',
    headers: { Authorization: `Bearer ${accessToken}`, Accept: 'application/json' }
  });
  if (!response.ok) {
    throw new Error(`Failed to delete existing ${endpointPath}/${methodId}: ${await response.text()}`);
  }
};

// Attaches an already-tokenized card or bank account (from Intuit's Web
// Payments SDK, run client-side on either the public payment page or the
// staff phone-entry page) to a QuickBooks customer as a payment method on
// file. `intuitToken` is a short-lived, single-use token Intuit's own SDK
// produced — never a raw card number, CVV, or bank routing/account number;
// this function (and every caller of it) must never receive or handle
// those directly, only this token.
const attachPaymentMethodToQuickbooksCustomer = async (customerId, intuitToken, type) => {
  const { accessToken } = await getValidQuickbooksAccessToken();
  const endpointPath = type === 'ach' ? 'bank-accounts' : 'cards';

  // What is on file now, to clear away once the new one is saved. Best-effort:
  // see the long comment above for why this never blocks the attach.
  const existing = await listQuickbooksPaymentMethods(customerId, type, accessToken).catch((listError) => {
    console.error(`Non-blocking: failed to list existing QuickBooks ${endpointPath} for customer ${customerId}, skipping cleanup:`, listError);
    return [];
  });

  const response = await fetch(`${getQuickbooksPaymentsApiBaseUrl()}/quickbooks/v4/customers/${customerId}/${endpointPath}`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
      Accept: 'application/json',
      'Request-Id': crypto.randomUUID()
    },
    body: JSON.stringify({ token: intuitToken })
  });

  if (!response.ok) {
    const errorBody = await response.text();
    throw new Error(`Failed to attach payment method to QuickBooks customer: ${errorBody}`);
  }

  const attached = await response.json();
  // Only after the new one is saved: a declined card must not cost the family
  // the working one they had.
  for (const { id } of existing) {
    if (!id || id === attached?.id) continue;
    await deleteQuickbooksPaymentMethod(customerId, type, id, accessToken).catch((deleteError) => {
      console.error(`Non-blocking: failed to delete stale QuickBooks ${endpointPath} ${id} for customer ${customerId}:`, deleteError);
    });
  }

  return attached;
};

const getFamilyByPaymentLinkToken = async (token) => {
  const snap = await db.collection(FAMILIES_COLLECTION).where('paymentLinkToken', '==', token).limit(1).get();
  return snap.empty ? null : snap.docs[0];
};

// PUBLIC — same token-is-the-authorization model as getWaiverSigningContext.
// Rate-limited by IP the same way, since this is one of this app's few
// unauthenticated endpoints.
exports.getPaymentLinkContext = onCall(async (request) => {
  const { token } = request.data || {};
  const trimmedToken = String(token || '').trim();

  const rateLimitKey = getRateLimitKeyFromRequest(request);
  await assertPinAttemptsAllowed(rateLimitKey, 'payment_link_context');

  if (!trimmedToken || trimmedToken.length > 100) {
    await recordPinAttemptResult(rateLimitKey, 'payment_link_context', false);
    return { status: 'not_found' };
  }

  const familyDoc = await getFamilyByPaymentLinkToken(trimmedToken);
  if (!familyDoc) {
    await recordPinAttemptResult(rateLimitKey, 'payment_link_context', false);
    return { status: 'not_found' };
  }
  await recordPinAttemptResult(rateLimitKey, 'payment_link_context', true);

  const family = familyDoc.data();
  if (family.paymentMethodStatus === 'completed') {
    return { status: 'already_completed' };
  }
  if (!family.paymentLinkTokenExpiresAt || DateTime.fromISO(family.paymentLinkTokenExpiresAt) <= DateTime.utc()) {
    return { status: 'expired' };
  }

  return {
    status: 'ok',
    contactName: family.contactName || '',
    contactEmail: familyDoc.id
  };
});

// PUBLIC — same token-is-the-authorization model as signWaiverByToken,
// including the claim-then-act transition (via a transient 'attaching'
// status) to close the double-submit race, and the same IP-based rate
// limiting/field-length bounds.
// timeoutSeconds bumped above the 60s default: this can wait out an
// in-flight QuickBooks-customer-creation claim (up to 15s, see
// ensureQuickbooksCustomerForFamily) AND make two real QuickBooks API
// calls (customer creation, payment method attach) in the same request —
// the default budget is too tight for that worst case.
exports.attachPaymentMethodByToken = onCall({ timeoutSeconds: 120 }, async (request) => {
  const { token, intuitToken, paymentType } = request.data || {};

  const trimmedToken = String(token || '').trim();
  const trimmedIntuitToken = String(intuitToken || '').trim();
  const trimmedPaymentType = String(paymentType || '').trim();
  if (
    !trimmedToken || !trimmedIntuitToken ||
    (trimmedPaymentType !== 'card' && trimmedPaymentType !== 'ach')
  ) {
    throw new HttpsError('invalid-argument', 'A valid token, payment token, and payment type are required.');
  }
  if (trimmedToken.length > 100 || trimmedIntuitToken.length > 500) {
    throw new HttpsError('invalid-argument', 'One or more fields is too long.');
  }

  const rateLimitKey = getRateLimitKeyFromRequest(request);
  await assertPinAttemptsAllowed(rateLimitKey, 'payment_attach');

  const familyDoc = await getFamilyByPaymentLinkToken(trimmedToken);
  if (!familyDoc) {
    await recordPinAttemptResult(rateLimitKey, 'payment_attach', false);
    throw new HttpsError('not-found', 'This payment link is no longer valid.');
  }
  const family = familyDoc.data();
  const email = familyDoc.id;
  const familyRef = getFamilyRef(email);

  if (family.paymentMethodStatus === 'completed') {
    throw new HttpsError('failed-precondition', 'A payment method has already been added.');
  }
  if (!family.paymentLinkTokenExpiresAt || DateTime.fromISO(family.paymentLinkTokenExpiresAt) <= DateTime.utc()) {
    throw new HttpsError('failed-precondition', 'This payment link has expired. Please ask the office to send a new one.');
  }

  // previousStatus must come from this SAME transactional read, not the
  // earlier plain `family` read above — otherwise a rollback after a
  // failed attach would restore a stale value. Concretely: a family
  // staff already logged as 'declined_note' can still submit through a
  // still-valid link (only 'completed'/'attaching' block the claim); if
  // the attach then fails, hardcoding the rollback to 'sent' would
  // silently erase that 'declined_note' status even though the note text
  // itself remains in Firestore, leaving the UI badge just wrong.
  let previousStatus = family.paymentMethodStatus || null;
  const claimed = await db.runTransaction(async (transaction) => {
    const freshSnap = await transaction.get(familyRef);
    const freshData = freshSnap.exists ? freshSnap.data() : {};
    const effectiveStatus = getEffectivePaymentStatus(freshData);
    if (
      effectiveStatus === 'completed' ||
      effectiveStatus === 'attaching' ||
      freshData.paymentLinkToken !== trimmedToken
    ) {
      return false;
    }
    previousStatus = effectiveStatus;
    transaction.update(familyRef, buildAttachingClaim(previousStatus));
    return true;
  });
  if (!claimed) {
    await recordPinAttemptResult(rateLimitKey, 'payment_attach', false);
    throw new HttpsError('failed-precondition', 'A payment method has already been added, or this link is no longer valid.');
  }

  try {
    const customerId = family.quickbooksCustomerId
      || await ensureQuickbooksCustomerForFamily(email, family.contactName, family.contactPhone);
    await attachPaymentMethodToQuickbooksCustomer(customerId, trimmedIntuitToken, trimmedPaymentType);
  } catch (error) {
    // Roll the transient claim back to whatever it actually was before
    // (not a hardcoded 'sent'), so a retry (or a fresh resend) isn't
    // permanently blocked by a status that never resolved. Also record
    // WHY, so a family/staff report of "something went wrong" weeks later
    // is diagnosable from Firestore alone, after Cloud Functions logs have
    // rolled off.
    await familyRef.set({
      paymentMethodStatus: previousStatus,
      lastPaymentError: String(error?.message || error).slice(0, 500),
      lastPaymentErrorAt: DateTime.utc().toISO()
    }, { merge: true }).catch((rollbackError) => {
      console.error(`Failed to roll back payment status for family ${email} after attach failure:`, rollbackError);
    });
    await recordPinAttemptResult(rateLimitKey, 'payment_attach', false);
    throw error;
  }

  await recordPinAttemptResult(rateLimitKey, 'payment_attach', true);
  await familyRef.set({ paymentMethodStatus: 'completed', paymentCompletedAt: DateTime.utc().toISO() }, { merge: true });

  return { success: true };
});

// Staff-gated phone-entry equivalent of attachPaymentMethodByToken — same
// underlying attach logic and the same hard constraint that only an
// Intuit-issued token (never raw card/bank data) ever reaches this
// function, just authenticated by PIN/session instead of a link token.
// Same timeoutSeconds reasoning as attachPaymentMethodByToken above.
exports.attachPaymentMethodForLead = onCall({ timeoutSeconds: 120 }, async (request) => {
  const { leadId, intuitToken, paymentType } = request.data || {};
  await requireStaff(request);

  const trimmedLeadId = String(leadId || '').trim();
  const trimmedIntuitToken = String(intuitToken || '').trim();
  const trimmedPaymentType = String(paymentType || '').trim();
  if (
    !trimmedLeadId || !trimmedIntuitToken ||
    (trimmedPaymentType !== 'card' && trimmedPaymentType !== 'ach')
  ) {
    throw new HttpsError('invalid-argument', 'A valid leadId, payment token, and payment type are required.');
  }

  const leadSnap = await getLeadRef(trimmedLeadId).get();
  if (!leadSnap.exists) {
    throw new HttpsError('not-found', 'Lead not found.');
  }
  const lead = leadSnap.data();
  const email = await getMainFamilyEmail(lead.contactEmail);
  if (!email) {
    throw new HttpsError('failed-precondition', 'This lead has no contact email on file.');
  }

  const familyRef = getFamilyRef(email);
  const familySnap = await familyRef.get();
  const family = familySnap.exists ? familySnap.data() : {};

  // Same claim-then-act transition as attachPaymentMethodByToken — without
  // it, a double-click (or two staff members) could both read "not
  // completed yet" and both attach a separate payment method to the same
  // QuickBooks customer. Unlike attachPaymentMethodByToken (a family's own
  // public link, which must refuse a second submission once completed),
  // staff explicitly choosing "Enter Card by Phone" for an already-
  // completed family is a deliberate update (e.g. their card on file
  // expired or they want to switch cards) — only 'attaching' itself is
  // blocked, to prevent a genuine concurrent double-submit. The rollback
  // value on failure must come from the SAME fresh read the transaction
  // claimed against, not an earlier non-transactional read — otherwise a
  // status written by someone else (e.g. staff logging a 'declined_note')
  // in the gap between the two reads would be silently discarded by the
  // rollback.
  let previousStatus = family.paymentMethodStatus || null;
  const claimed = await db.runTransaction(async (transaction) => {
    const freshSnap = await transaction.get(familyRef);
    const freshData = freshSnap.exists ? freshSnap.data() : {};
    const effectiveStatus = getEffectivePaymentStatus(freshData);
    if (effectiveStatus === 'attaching') {
      return false;
    }
    previousStatus = effectiveStatus;
    transaction.set(familyRef, buildAttachingClaim(previousStatus), { merge: true });
    return true;
  });
  if (!claimed) {
    throw new HttpsError('failed-precondition', 'Another attempt is already in progress for this family — please wait a moment and try again.');
  }

  try {
    const customerId = family.quickbooksCustomerId
      || await ensureQuickbooksCustomerForFamily(email, lead.contactName, lead.contactPhone);
    await attachPaymentMethodToQuickbooksCustomer(customerId, trimmedIntuitToken, trimmedPaymentType);
  } catch (error) {
    await familyRef.set({
      paymentMethodStatus: previousStatus,
      lastPaymentError: String(error?.message || error).slice(0, 500),
      lastPaymentErrorAt: DateTime.utc().toISO()
    }, { merge: true }).catch((rollbackError) => {
      console.error(`Failed to roll back payment status for family ${email} after phone-entry attach failure:`, rollbackError);
    });
    throw error;
  }

  await familyRef.set({
    paymentMethodStatus: 'completed',
    paymentCompletedAt: DateTime.utc().toISO(),
    contactName: lead.contactName || family.contactName || null
  }, { merge: true });

  return { success: true };
});

// Owner-only. Logs a free-text note when a family wants to pay a
// different way — purely informational, no QuickBooks payment method
// involved.
exports.logAlternatePaymentMethod = onCall(async (request) => {
  const { leadId, note } = request.data || {};
  await requireOwner(request);

  const trimmedLeadId = String(leadId || '').trim();
  const trimmedNote = String(note || '').trim();
  if (!trimmedLeadId || !trimmedNote) {
    throw new HttpsError('invalid-argument', 'leadId and note are required.');
  }
  if (trimmedNote.length > 500) {
    throw new HttpsError('invalid-argument', 'Note is too long.');
  }

  const leadSnap = await getLeadRef(trimmedLeadId).get();
  if (!leadSnap.exists) {
    throw new HttpsError('not-found', 'Lead not found.');
  }
  const email = await getMainFamilyEmail(leadSnap.data().contactEmail);
  if (!email) {
    throw new HttpsError('failed-precondition', 'This lead has no contact email on file.');
  }

  await getFamilyRef(email).set({
    paymentMethodStatus: 'declined_note',
    paymentDeclinedNote: trimmedNote
  }, { merge: true });

  return { success: true };
});

// Owner-only. Force-sends a fresh payment-method link (e.g. after the
// original one expired) — mirrors sendWaiverEmail's resend behavior:
// Also doubles as staff's way to ask a family for a NEW payment method even
// after one was already completed (e.g. their card on file expired, or they
// want to switch cards) — an intentional owner action, unlike a family's own
// public link submission, which must still refuse once already completed.
// Same timeoutSeconds reasoning as attachPaymentMethodByToken above — this
// also opportunistically calls ensureQuickbooksCustomerForFamily.
exports.resendPaymentMethodLink = onCall({ timeoutSeconds: 120 }, async (request) => {
  const { leadId } = request.data || {};
  await requireOwner(request);

  const trimmedLeadId = String(leadId || '').trim();
  if (!trimmedLeadId) {
    throw new HttpsError('invalid-argument', 'leadId is required.');
  }

  const leadSnap = await getLeadRef(trimmedLeadId).get();
  if (!leadSnap.exists) {
    throw new HttpsError('not-found', 'Lead not found.');
  }
  const lead = leadSnap.data();
  const email = await getMainFamilyEmail(lead.contactEmail);
  if (!email) {
    throw new HttpsError('failed-precondition', 'This lead has no contact email on file.');
  }

  const familyRef = getFamilyRef(email);
  const preReadSnap = await familyRef.get();
  const preReadData = preReadSnap.exists ? preReadSnap.data() : {};
  if (getEffectivePaymentStatus(preReadData) === 'attaching') {
    throw new HttpsError('failed-precondition', 'A payment method submission is already in progress for this family — please wait a moment and try again.');
  }

  // Same reasoning as ensureFamilyPaymentMethodRequested — pre-creating the
  // customer here is opportunistic; attachPaymentMethodByToken creates one
  // lazily at submit time if it's still missing, so a failure here (e.g.
  // QuickBooks not connected yet) must not block staff from sending the
  // link itself.
  try {
    await ensureQuickbooksCustomerForFamily(email, lead.contactName, lead.contactPhone);
  } catch (customerError) {
    console.error(`Could not pre-create a QuickBooks customer for ${email} (will retry when they submit):`, customerError);
  }

  // Captures the token as it stood before this call started, then commits
  // the new one only if that hasn't changed in the meantime — closes the
  // race where two near-simultaneous "Resend" clicks would otherwise both
  // send a real email, leaving the first recipient with an already-dead
  // link (same pattern as sendWaiverEmail's resend guard).
  const previousToken = preReadData.paymentLinkToken || null;
  const paymentLinkToken = crypto.randomUUID();
  const paymentLinkTokenExpiresAt = DateTime.utc().plus({ days: PAYMENT_LINK_TOKEN_TTL_DAYS }).toISO();
  const claimed = await db.runTransaction(async (transaction) => {
    const freshSnap = await transaction.get(familyRef);
    const freshData = freshSnap.exists ? freshSnap.data() : {};
    if (
      getEffectivePaymentStatus(freshData) === 'attaching' ||
      (freshData.paymentLinkToken || null) !== previousToken
    ) {
      return false;
    }
    transaction.set(familyRef, {
      paymentMethodStatus: 'sent',
      paymentLinkToken,
      paymentLinkTokenExpiresAt,
      contactName: lead.contactName || freshData.contactName || null
    }, { merge: true });
    return true;
  });
  if (!claimed) {
    throw new HttpsError('failed-precondition', 'A payment method submission is already in progress, or this link was just resent — please refresh and try again.');
  }

  try {
    const emailResult = await sendPaymentMethodLinkEmail(lead.contactEmail, lead.contactName, paymentLinkToken, true);
    // Persisted so "did this actually send" is answerable from Firestore
    // alone weeks later, after Cloud Functions logs have rolled off.
    await familyRef.set({
      paymentLinkSentAt: DateTime.utc().toISO(),
      paymentLinkResendMessageId: emailResult?.id || null
    }, { merge: true }).catch((logError) => {
      console.error(`Failed to record payment link send timestamp for family ${email}:`, logError);
    });
  } catch (error) {
    // Restore exactly what was there before this resend, rather than
    // blanking it, since it may have been a still-valid earlier token or a
    // 'declined_note' — a failed send must not leave the family looking
    // like a link went out, or silently erase a prior state.
    await familyRef.set({
      paymentMethodStatus: getEffectivePaymentStatus(preReadData),
      paymentLinkToken: preReadData.paymentLinkToken || null,
      paymentLinkTokenExpiresAt: preReadData.paymentLinkTokenExpiresAt || null,
      lastPaymentError: String(error?.message || error).slice(0, 500),
      lastPaymentErrorAt: DateTime.utc().toISO()
    }, { merge: true }).catch((rollbackError) => {
      console.error(`Failed to roll back payment status for family ${email} after resend failure:`, rollbackError);
    });
    throw error;
  }

  return { success: true };
});

// Staff-gated batch read, mirroring getStudentWaiverFlags's shape — lets
// ClientIntake.jsx render a payment-status badge per lead card without one
// Firestore read per lead.
exports.getFamilyPaymentStatus = onCall(async (request) => {
  const { emails } = request.data || {};
  await requireStaff(request);

  const emailList = Array.isArray(emails) ? emails.map(cleanEmail).filter(Boolean) : [];
  const uniqueEmails = [...new Set(emailList)];
  if (!uniqueEmails.length) {
    return { statuses: {} };
  }

  const snaps = await Promise.all(uniqueEmails.map(async (email) => getFamilyRef(await getMainFamilyEmail(email)).get()));
  const statuses = {};
  snaps.forEach((snap, index) => {
    const data = snap.exists ? snap.data() : {};
    statuses[uniqueEmails[index]] = {
      status: getEffectivePaymentStatus(data) || 'not_sent',
      declinedNote: data.paymentDeclinedNote || null,
      // Surfaced so staff can answer "did the payment email actually go
      // out" from the UI itself, instead of needing a developer to check
      // Cloud Functions logs or the raw Firestore doc.
      paymentLinkSentAt: data.paymentLinkSentAt || null,
      paymentCompletedAt: data.paymentCompletedAt || null,
      lastPaymentError: data.lastPaymentError || null,
      lastPaymentErrorAt: data.lastPaymentErrorAt || null
    };
  });
  return { statuses };
});

// Owner-only, one-time migration helper. ensureFamilyPaymentMethodRequested
// only ever fires from markLeadScheduled/confirmLeadScheduling — i.e. on a
// lead's TRANSITION into 'scheduled' — so any lead that was already sitting
// in 'scheduled' status before this feature shipped has no families/{email}
// doc at all and would otherwise NEVER be asked automatically (nothing
// revisits a lead once it's already 'scheduled'). This walks every
// currently-scheduled lead and reuses the exact same claim-then-act logic,
// which is already safe to call redundantly — it no-ops for any family
// that's already been asked, declined, or completed (alreadyHandledStatuses
// in ensureFamilyPaymentMethodRequested), so running this more than once,
// or on a mix of pre-existing and already-covered leads, is harmless.
exports.backfillPaymentMethodRequests = onCall({ timeoutSeconds: 300 }, async (request) => {
  await requireOwner(request);
  if (!CARD_PAGE_READY) {
    throw new HttpsError('failed-precondition', 'Payment method emails are turned off until the add a card page is tested.');
  }

  const snap = await db.collection(LEADS_COLLECTION).where('status', '==', 'scheduled').get();
  let requested = 0;
  let skipped = 0;
  let failed = 0;
  for (const doc of snap.docs) {
    try {
      const lead = doc.data();
      const email = await getMainFamilyEmail(lead.contactEmail);
      if (!email) {
        skipped += 1;
        continue;
      }
      const familyRef = getFamilyRef(email);
      const familySnap = await familyRef.get();
      const alreadyHandled = familySnap.exists && familySnap.data().paymentMethodStatus;
      await ensureFamilyPaymentMethodRequested(lead);
      if (alreadyHandled) {
        skipped += 1;
      } else {
        requested += 1;
      }
    } catch (err) {
      // Don't let one bad lead (e.g. a transient Firestore error) abort the
      // whole migration run and lose the requested/skipped counts already
      // tallied — this function is idempotent and safe to re-run, so log
      // and move on to the next lead instead.
      console.error(`backfillPaymentMethodRequests: failed to process lead ${doc.id}:`, err);
      failed += 1;
    }
  }

  return { totalScheduledLeads: snap.size, requested, skipped, failed };
});

const sendPaymentMethodLinkEmail = async (contactEmail, contactName, paymentLinkToken, verifyDelivery = false) => {
  const link = `${KIOSK_URL}/add-payment-method?token=${paymentLinkToken}`;
  const bodyHtml = `
    <p>Hi ${escapeHtml(contactName)},</p>
    <p>To hold your tutoring spot, we ask every family to keep a payment method on file.
    You can securely add a card or bank account below.</p>
    <p><strong>You will not be charged today or automatically billed</strong> — this just keeps a
    payment method on file for when it's needed.</p>
    <p>If you'd prefer to pay a different way, just let the office know — we just need something on file.</p>
  `;
  const htmlBody = brandedEmailHtml({ bodyHtml, ctaText: 'Add Payment Method', ctaUrl: link });
  // Returns Resend's response (which carries its own message id) so
  // callers can persist it on the family doc — otherwise, weeks later,
  // "did this actually send" is unanswerable once Cloud Functions logs
  // (typically ~30 days retention) roll off, since nothing at all was
  // recorded in Firestore beyond a bare 'sent' status.
  return sendEmailViaResend({
    toEmail: contactEmail,
    subject: 'Please add a payment method to hold your spot',
    htmlBody,
    verifyDelivery
  });
};

// Best-effort — called from both confirmLeadScheduling and
// markLeadScheduled right after a lead's booking is committed. Never
// throws: a QuickBooks/Resend outage must not fail the booking action
// itself, matching every other post-commit best-effort step in this file
// (e.g. syncLeadCalendarEvent). Ensures the family's QuickBooks customer
// exists, then sends a payment-method link ONLY if this family doesn't
// already have one on file — a sibling's earlier booking may have already
// covered this, in which case there's nothing more to do.
const ensureFamilyPaymentMethodRequested = async (lead) => {
  try {
    const email = await getMainFamilyEmail(lead.contactEmail);
    if (!email) return;

    const familyRef = getFamilyRef(email);
    // Pre-creating the QuickBooks customer here is opportunistic, not
    // required — attachPaymentMethodByToken already creates one lazily
    // (family.quickbooksCustomerId || await ensureQuickbooksCustomerForFamily(...))
    // if it's still missing when the family actually submits. A failure
    // here (most commonly: QuickBooks hasn't been connected yet) must not
    // block sending the link itself — the whole point of this step is to
    // get the "add a payment method" ask out to the family; the connection
    // can be completed anytime before they click it.
    try {
      await ensureQuickbooksCustomerForFamily(email, lead.contactName, lead.contactPhone);
    } catch (customerError) {
      console.error(`Could not pre-create a QuickBooks customer for ${email} (will retry when they submit):`, customerError);
    }

    // Nothing is claimed while the page is off, so the family still counts as
    // "not asked" when it is turned on.
    if (!CARD_PAGE_READY) return;

    // Claim-then-act: only ever send the automatic ask once per family.
    // Any status other than "never asked" means either a sibling's earlier
    // booking already covers this family (completed/sent/attaching), or
    // staff already logged that they're paying a different way
    // (declined_note) — a later sibling booking must not silently
    // overwrite that and re-ask, which would also invalidate a still-valid
    // outstanding link by rotating the token out from under it. Doing the
    // check-and-claim inside one transaction (rather than a separate
    // read-then-write) also means two near-simultaneous bookings for the
    // same family can't both pass the check and both send a real email.
    const paymentLinkToken = crypto.randomUUID();
    const paymentLinkTokenExpiresAt = DateTime.utc().plus({ days: PAYMENT_LINK_TOKEN_TTL_DAYS }).toISO();
    const alreadyHandledStatuses = new Set(['completed', 'sent', 'attaching', 'declined_note']);
    const claimed = await db.runTransaction(async (transaction) => {
      const freshSnap = await transaction.get(familyRef);
      const freshData = freshSnap.exists ? freshSnap.data() : {};
      if (alreadyHandledStatuses.has(getEffectivePaymentStatus(freshData))) {
        return false;
      }
      transaction.set(familyRef, {
        paymentMethodStatus: 'sent',
        paymentLinkToken,
        paymentLinkTokenExpiresAt,
        contactName: lead.contactName || freshData.contactName || null
      }, { merge: true });
      return true;
    });
    if (!claimed) {
      return;
    }

    try {
      const emailResult = await sendPaymentMethodLinkEmail(lead.contactEmail, lead.contactName, paymentLinkToken);
      // Persisted so "did this actually send" is answerable from Firestore
      // alone weeks later, after Cloud Functions logs have rolled off —
      // otherwise nothing at all records that a send was ever attempted,
      // let alone that Resend accepted it.
      await familyRef.set({
        paymentLinkSentAt: DateTime.utc().toISO(),
        paymentLinkResendMessageId: emailResult?.id || null
      }, { merge: true }).catch((logError) => {
        console.error(`Failed to record payment link send timestamp for family ${email}:`, logError);
      });
    } catch (sendError) {
      // The claim above already committed 'sent' + a token — if the email
      // never actually went out, that must not stand as a false claim that
      // the family was notified (the exact bug already fixed once this
      // session for waiver emails). Since this claim only fires from a
      // "never asked before" state, rolling back to null restores that.
      await familyRef.set({
        paymentMethodStatus: null,
        paymentLinkToken: null,
        paymentLinkTokenExpiresAt: null,
        lastPaymentError: String(sendError?.message || sendError).slice(0, 500),
        lastPaymentErrorAt: DateTime.utc().toISO()
      }, { merge: true }).catch((rollbackError) => {
        console.error(`Failed to roll back payment status for family ${email} after email send failure:`, rollbackError);
      });
      throw sendError;
    }
  } catch (error) {
    console.error(`Failed to request a payment method on file for lead contact ${lead.contactEmail}:`, error);
  }
};

// scheduledAt/tentativeAt are naive "YYYY-MM-DDTHH:mm" datetime-local
// strings with no timezone offset, generated in the staff member's browser
// to mean their local wall-clock time. Parsing that string with `new
// Date(...)` here would reinterpret those same digits in the Cloud
// Functions runtime's default timezone (typically UTC), silently shifting
// the displayed hour in client/tutor-facing emails. Format directly from
// the string's literal components instead — this is display-only and never
// feeds the escalation clock math (which uses real ISO instants from
// `new Date().toISOString()`), so no timezone conversion is correct here.
const formatScheduledAtForEmail = (value) => (
  wallDateTimeText(String(value || '').trim(), "cccc, MMM d 'at' h:mm a")
);

const getLeadRef = (leadId) => db.collection(LEADS_COLLECTION).doc(leadId);

// Puts a lead back after its email failed, but only if it is still exactly as
// this call left it. Someone may have moved it on while the email was going.
const undoLeadClaim = (leadRef, claimed, previous) => db.runTransaction(async (transaction) => {
  const snap = await transaction.get(leadRef);
  if (!snap.exists || Object.entries(claimed).some(([key, value]) => snap.data()[key] !== value)) return;
  transaction.update(leadRef, previous);
}).catch((error) => {
  console.error(`Failed to roll back lead ${leadRef.id} after an email failure:`, error);
});

// The button that opens a lead's waiver, or nothing when its link has expired.
const waiverLinkButton = (lead) => (
  lead.waiverSignToken && DateTime.fromISO(lead.waiverSignTokenExpiresAt || '') > DateTime.utc()
    ? { ctaText: 'Complete Your Waiver', ctaUrl: `${KIOSK_URL}/sign-waiver?token=${lead.waiverSignToken}` }
    : {}
);

const getCalendarEventRef = (eventId) => db.collection(CALENDAR_EVENTS_COLLECTION).doc(eventId);

// scheduledAt/tourAt are naive "YYYY-MM-DDTHH:mm" strings meaning the
// staff member's local wall-clock time (see formatScheduledAtForEmail's
// comment above for the same caution) — parsing them with `new Date(...)`
// would reinterpret those digits in the Cloud Functions runtime's default
// timezone. For calendarEvents.start/end we need a REAL absolute instant
// (unlike the email-formatting helper, which is display-only), so this
// interprets the naive string in the app's configured business timezone
// before converting to UTC.
const naiveLocalStringToUtcIso = (value, timezone) => {
  const trimmed = String(value || '').trim();
  if (!trimmed) return null;
  const dt = DateTime.fromISO(trimmed, { zone: timezone });
  return dt.isValid ? dt.toUTC().toISO() : null;
};

// A saved time that can't be read never reaches the calendar or the reminders,
// so refuse it up front.
const requireLocalTime = (value, label) => {
  if (!naiveLocalStringToUtcIso(value, 'utc')) {
    throw new HttpsError('invalid-argument', `${label} is not a valid date and time.`);
  }
};

const leadEventTitle = (type, lead) => (
  type === 'tour' ? `Tour: ${lead.studentName}` : `${lead.studentName} — ${lead.scheduledTutor || 'Tutor TBD'}`
);

// Makes the calendar match a lead: on it at the right time while a tour or
// session is booked, off it otherwise. Both are read together and the lead
// decides, so two people changing one lead at once can't leave a lost family on
// the calendar, or a booked one off it. A room is kept until the time moves.
// Never throws: the booking itself is already saved.
const syncLeadCalendarEvent = async (leadId) => {
  try {
    const timezone = await getAppTimezone();
    const leadRef = getLeadRef(leadId);
    const eventRef = getCalendarEventRef(`lead_${leadId}`);
    await db.runTransaction(async (transaction) => {
      const [leadSnap, eventSnap] = await Promise.all([transaction.get(leadRef), transaction.get(eventRef)]);
      const lead = leadSnap.exists ? leadSnap.data() : {};
      const existing = eventSnap.exists ? eventSnap.data() : null;
      const type = { tour_scheduled: 'tour', scheduled: 'session' }[lead.status];
      const startIso = type ? naiveLocalStringToUtcIso(type === 'tour' ? lead.tourAt : lead.scheduledAt, timezone) : null;
      if (!startIso && !existing) return;

      const now = DateTime.utc().toISO();
      const endIso = startIso && DateTime.fromISO(startIso).plus({ hours: CALENDAR_DEFAULT_SESSION_DURATION_HOURS }).toUTC().toISO();
      const roomIds = existing && Array.isArray(existing.roomReservationIds) ? existing.roomReservationIds : [];
      const keepRoom = Boolean(startIso) && roomIds.length > 0 && !existing.isCanceled && !isTimeChange(existing, startIso, endIso);
      if (!keepRoom) {
        (await readRoomHolds(transaction, eventRef.id, roomIds)).forEach((ref) => transaction.delete(ref));
      }
      const room = keepRoom ? { roomId: existing.roomId, roomReservationIds: roomIds } : { roomId: null, roomReservationIds: null };
      if (!startIso) {
        transaction.update(eventRef, { isCanceled: true, ...room, updatedAt: now });
        return;
      }
      const assignedUserId = type === 'session' ? (lead.scheduledTutorId || null) : null;
      transaction.set(eventRef, {
        type,
        title: leadEventTitle(type, lead),
        start: startIso,
        end: endIso,
        color: EVENT_TYPE_COLORS[type],
        visibility: assignedUserId ? 'personal' : 'company',
        assignedUserId,
        sourceLeadId: leadId,
        seriesId: null,
        isOverride: false,
        isCanceled: false,
        ...room,
        createdBy: null,
        createdAt: existing?.createdAt || now,
        updatedAt: now
      });
    });
  } catch (error) {
    console.error(`Failed to match the calendar to lead ${leadId}:`, error);
  }
};

const getCalendarEventSeriesRef = (seriesId) => db.collection(CALENDAR_EVENT_SERIES_COLLECTION).doc(seriesId);

// Expands a calendarEventSeries' rrule into concrete occurrence descriptors
// for the rolling -1 month/+4 months window, mirroring
// buildBlockInstancesForRule's deterministic-ID shape above (a different
// implementation because the room-block rule vocabulary is bespoke
// daily/weekly/custom-days, not RFC5545 — but the same "one deterministic
// ID per instance" idea, which is what makes both idempotent to re-run).
// rrule occurrences are treated purely as CALENDAR DATES (via UTC) — the
// actual time-of-day and duration always come from the series' own
// startHour/durationMinutes template, applied in the app's timezone, not
// from any time component rrule itself might produce.
const buildCalendarEventInstancesForSeries = (series, timezone) => {
  const now = DateTime.now().setZone(timezone).startOf('day');
  const windowStart = now.minus({ days: CALENDAR_EVENT_WINDOW_DAYS_PAST });
  const windowEnd = now.plus({ days: CALENDAR_EVENT_WINDOW_DAYS_FUTURE });

  let rule;
  try {
    rule = RRule.fromString(series.rrule);
  } catch (error) {
    console.error(`Invalid rrule string for series ${series.id}:`, error);
    return [];
  }

  const occurrenceDates = rule.between(windowStart.toJSDate(), windowEnd.toJSDate(), true);

  return occurrenceDates.map((occurrenceDate) => {
    const occurrenceDateStr = DateTime.fromJSDate(occurrenceDate, { zone: 'utc' }).toFormat('yyyy-MM-dd');
    const startDt = DateTime.fromFormat(occurrenceDateStr, 'yyyy-MM-dd', { zone: timezone })
      .set({ hour: series.startHour, minute: 0, second: 0, millisecond: 0 });
    const endDt = startDt.plus({ minutes: series.durationMinutes });

    return {
      id: `${series.id}_${occurrenceDateStr}`,
      seriesId: series.id,
      occurrenceDate: occurrenceDateStr,
      title: series.title,
      color: series.color,
      parentVisible: series.parentVisible === true,
      startIso: startDt.toUTC().toISO(),
      endIso: endDt.toUTC().toISO()
    };
  });
};

// Shared shape for a materialized freeform occurrence doc — used by the
// daily sync, createCalendarEvent's immediate materialization, and
// updateCalendarEvent's series-wide re-materialization, so a future field
// addition to this shape needs one edit, not three independently-drifting
// copies.
const buildOccurrenceDocData = (instance, { createdBy, createdAt, roomId = null, roomReservationIds = null }) => ({
  type: 'freeform',
  title: instance.title,
  start: instance.startIso,
  end: instance.endIso,
  color: instance.color,
  visibility: 'company',
  // Shown on the parent portal's calendar only when the owner ticked
  // "Show to parents". Everything else on the staff calendar stays private.
  parentVisible: instance.parentVisible === true,
  assignedUserId: null,
  sourceLeadId: null,
  seriesId: instance.seriesId,
  isOverride: false,
  isCanceled: false,
  roomId,
  roomReservationIds,
  createdBy: createdBy || null,
  createdAt,
  updatedAt: DateTime.utc().toISO()
});

// Adds one missing occurrence, from the series as it is right now: the owner
// may have deleted or changed it since the job listed it.
const createSeriesOccurrence = (seriesRef, instanceId, timezone) => db.runTransaction(async (transaction) => {
  const eventRef = getCalendarEventRef(instanceId);
  const [seriesSnap, eventSnap] = await Promise.all([transaction.get(seriesRef), transaction.get(eventRef)]);
  if (eventSnap.exists || !seriesSnap.exists || seriesSnap.data().isActive !== true) return false;
  const series = { id: seriesRef.id, ...seriesSnap.data() };
  const instance = buildCalendarEventInstancesForSeries(series, timezone).find((item) => item.id === instanceId);
  if (!instance) return false;
  transaction.set(eventRef, buildOccurrenceDocData(instance, { createdBy: series.createdBy, createdAt: DateTime.utc().toISO() }));
  return true;
});

// Materializes any occurrence of an active series that doesn't already
// exist at its deterministic ID — an occurrence that was individually
// edited (isOverride) or deleted (isCanceled) already exists at that ID,
// so it's simply skipped, exactly like writeInstancesWithConflictCheck's
// "already exists" skip for room-block instances.
const syncCalendarEventSeriesInternal = async () => {
  const timezone = await getAppTimezone();
  const seriesSnap = await db.collection(CALENDAR_EVENT_SERIES_COLLECTION).where('isActive', '==', true).get();
  let created = 0;

  for (const seriesDoc of seriesSnap.docs) {
    // One series that can't be filled in must not stop the others.
    try {
      const instances = buildCalendarEventInstancesForSeries({ id: seriesDoc.id, ...seriesDoc.data() }, timezone);
      for (const instance of instances) {
        if ((await getCalendarEventRef(instance.id).get()).exists) continue;
        if (await createSeriesOccurrence(seriesDoc.ref, instance.id, timezone)) created += 1;
      }
    } catch (error) {
      console.error(`Calendar series sync failed for ${seriesDoc.id}:`, error);
    }
  }

  return created;
};

const assertValidCalendarEventTemplate = ({ title, startHour, durationMinutes }) => {
  if (!String(title || '').trim()) {
    throw new HttpsError('invalid-argument', 'title is required.');
  }
  if (!Number.isInteger(startHour) || startHour < OPERATING_HOURS.start || startHour >= OPERATING_HOURS.end) {
    throw new HttpsError('invalid-argument', 'startHour must be within operating hours.');
  }
  if (!Number.isInteger(durationMinutes) || durationMinutes <= 0 || durationMinutes > 12 * 60) {
    throw new HttpsError('invalid-argument', 'durationMinutes must be a positive number of minutes.');
  }
};

// Any active staff member (session or PIN). calendarEvents is
// Cloud-Functions-only (firestore.rules) since it mirrors leads PII — this
// is the only way any page reads it, and visibility filtering happens HERE,
// server-side, not in the client after an unfiltered load: an owner gets
// everything in the window; anyone else gets company-wide events plus only
// their own assigned sessions.
exports.listCalendarEvents = onCall(async (request) => {
  const [user, timezone] = await Promise.all([
    requireStaff(request),
    getAppTimezone()
  ]);
  const windowStart = DateTime.now().setZone(timezone).minus({ days: CALENDAR_EVENT_WINDOW_DAYS_PAST }).toUTC().toISO();
  const windowEnd = DateTime.now().setZone(timezone).plus({ days: CALENDAR_EVENT_WINDOW_DAYS_FUTURE }).toUTC().toISO();

  // Single-field range query (matching this codebase's established
  // composite-index-avoidance convention) — filter isCanceled and
  // visibility/assignment in memory rather than a multi-field query.
  const snap = await db.collection(CALENDAR_EVENTS_COLLECTION)
    .where('start', '>=', windowStart)
    .where('start', '<=', windowEnd)
    .get();

  const isOwner = user.role === 'owner';
  const events = snap.docs
    .map((docSnap) => ({ id: docSnap.id, ...docSnap.data() }))
    .filter((event) => !event.isCanceled)
    .filter((event) => isOwner || event.visibility === 'company' || event.assignedUserId === user.id);

  return { events };
});

// Owner-only. One-off: writes a single calendarEvents doc directly (no
// series, no seriesId). Recurring: writes a calendarEventSeries doc, then
// immediately materializes the current window's occurrences via the same
// function the daily sync uses, so a newly-created recurring event shows
// up on the calendar right away rather than waiting for the next 5am sync.
exports.createCalendarEvent = onCall(async (request) => {
  const {
    title,
    color,
    startDate,
    startHour,
    durationMinutes,
    rrule: rruleString,
    showToParents
  } = request.data || {};
  const parentVisible = showToParents === true;

  assertValidCalendarEventTemplate({ title, startHour, durationMinutes });
  const trimmedStartDate = String(startDate || '').trim();
  if (!trimmedStartDate) {
    throw new HttpsError('invalid-argument', 'startDate is required.');
  }

  const owner = await requireOwner(request);
  const timezone = await getAppTimezone();
  const trimmedColor = String(color || '').trim() || EVENT_TYPE_COLORS.freeform;

  if (!rruleString) {
    const startDt = DateTime.fromFormat(trimmedStartDate, 'yyyy-MM-dd', { zone: timezone })
      .set({ hour: startHour, minute: 0, second: 0, millisecond: 0 });
    if (!startDt.isValid) {
      throw new HttpsError('invalid-argument', 'Invalid startDate.');
    }
    const endDt = startDt.plus({ minutes: durationMinutes });

    const eventRef = db.collection(CALENDAR_EVENTS_COLLECTION).doc();
    const now = DateTime.utc().toISO();
    await eventRef.set({
      type: 'freeform',
      title: String(title).trim(),
      start: startDt.toUTC().toISO(),
      end: endDt.toUTC().toISO(),
      color: trimmedColor,
      visibility: 'company',
      parentVisible,
      assignedUserId: null,
      sourceLeadId: null,
      seriesId: null,
      isOverride: false,
      isCanceled: false,
      roomId: null,
      roomReservationIds: null,
      createdBy: owner.id,
      createdAt: now,
      updatedAt: now
    });

    return { eventId: eventRef.id };
  }

  let parsedRule;
  try {
    parsedRule = RRule.fromString(rruleString);
  } catch (error) {
    console.error('Invalid rrule string on createCalendarEvent:', error);
    throw new HttpsError('invalid-argument', 'Invalid recurrence rule.');
  }
  if (!parsedRule.options.dtstart) {
    throw new HttpsError('invalid-argument', 'Recurrence rule must include a start date.');
  }
  // Occurrence ids are per-date, and materialization writes one doc per
  // occurrence sequentially — a sub-daily rule (HOURLY/MINUTELY, or
  // BYHOUR/BYMINUTE/BYSECOND lists) would iterate hundreds of thousands of
  // times here and in the daily sync, timing both out.
  const allowedFrequencies = new Set([RRule.DAILY, RRule.WEEKLY, RRule.MONTHLY]);
  const { byhour, byminute, bysecond } = parsedRule.origOptions;
  const hasList = (value) => value !== undefined && value !== null && (!Array.isArray(value) || value.length > 0);
  if (!allowedFrequencies.has(parsedRule.options.freq) || hasList(byhour) || hasList(byminute) || hasList(bysecond)) {
    throw new HttpsError('invalid-argument', 'Recurrence must be daily, weekly, or monthly.');
  }
  // e.g. an UNTIL before DTSTART — would store an active series that never
  // produces a single event while the caller is told it was created.
  if (!parsedRule.after(parsedRule.options.dtstart, true)) {
    throw new HttpsError('invalid-argument', 'This recurrence has no occurrences — check that the end date is after the start date.');
  }

  const seriesRef = db.collection(CALENDAR_EVENT_SERIES_COLLECTION).doc();
  const now = DateTime.utc().toISO();
  await seriesRef.set({
    title: String(title).trim(),
    color: trimmedColor,
    startHour,
    durationMinutes,
    rrule: rruleString,
    parentVisible,
    startDate: trimmedStartDate,
    endDate: null,
    isActive: true,
    createdBy: owner.id,
    createdAt: now
  });

  const created = await (async () => {
    const series = { id: seriesRef.id, title: String(title).trim(), color: trimmedColor, startHour, durationMinutes, rrule: rruleString, parentVisible };
    const instances = buildCalendarEventInstancesForSeries(series, timezone);
    for (const instance of instances) {
      await getCalendarEventRef(instance.id).set(buildOccurrenceDocData(instance, {
        createdBy: owner.id,
        createdAt: now
      }));
    }
    return instances.length;
  })();

  return { seriesId: seriesRef.id, createdInstances: created };
});

// True when an event's start or end instant differs from the given ISO
// strings (compared as instants, not strings).
const isTimeChange = (event, startIso, endIso) => (
  DateTime.fromISO(event.start).toMillis() !== DateTime.fromISO(startIso).toMillis()
  || DateTime.fromISO(event.end).toMillis() !== DateTime.fromISO(endIso).toMillis()
);

// Owner-only. scope 'occurrence' edits just that calendarEvents doc and
// marks it isOverride so the daily sync never regenerates over it. scope
// 'series' updates the calendarEventSeries template and re-materializes —
// but only occurrences that are still exactly as the sync last generated
// them (not isOverride) are touched, so an individually-edited occurrence
// is never silently clobbered by a series-wide edit.
exports.updateCalendarEvent = onCall(async (request) => {
  const { eventId, scope, title, color, startHour, durationMinutes, showToParents } = request.data || {};

  const trimmedEventId = String(eventId || '').trim();
  if (!trimmedEventId || (scope !== 'occurrence' && scope !== 'series')) {
    throw new HttpsError('invalid-argument', 'eventId and a valid scope are required.');
  }

  await requireOwner(request);

  const eventRef = getCalendarEventRef(trimmedEventId);
  const eventSnap = await eventRef.get();
  if (!eventSnap.exists) {
    throw new HttpsError('not-found', 'Calendar event not found.');
  }
  const event = eventSnap.data();
  if (event.isCanceled) {
    throw new HttpsError('not-found', 'This event was deleted.');
  }
  if (event.type !== 'freeform') {
    throw new HttpsError('failed-precondition', 'Only freeform events can be edited.');
  }

  const now = DateTime.utc().toISO();

  if (scope === 'occurrence' || !event.seriesId) {
    const timezone = await getAppTimezone();
    const roomReleased = await db.runTransaction(async (transaction) => {
      // Read again in here: somebody may be giving it a room, moving it or
      // deleting it at this moment.
      const saved = (await transaction.get(eventRef)).data();
      if (!saved || saved.isCanceled) throw new HttpsError('not-found', 'This event was deleted.');
      const update = { updatedAt: now, isOverride: true };
      if (title !== undefined) {
        update.title = String(title || '').trim();
        if (!update.title) throw new HttpsError('invalid-argument', 'title is required.');
      }
      if (color !== undefined) update.color = String(color).trim();
      if (showToParents !== undefined) update.parentVisible = showToParents === true;
      if (startHour !== undefined || durationMinutes !== undefined) {
        const currentStart = DateTime.fromISO(saved.start, { zone: timezone });
        const newStartHour = startHour !== undefined ? startHour : currentStart.hour;
        const newDurationMinutes = durationMinutes !== undefined
          ? durationMinutes
          : DateTime.fromISO(saved.end).diff(DateTime.fromISO(saved.start), 'minutes').minutes;
        assertValidCalendarEventTemplate({ title: title ?? saved.title, startHour: newStartHour, durationMinutes: newDurationMinutes });
        const newStart = currentStart.set({ hour: newStartHour, minute: 0, second: 0, millisecond: 0 });
        update.start = newStart.toUTC().toISO();
        update.end = newStart.plus({ minutes: newDurationMinutes }).toUTC().toISO();
      }
      // Room reservations are hour-specific docs — moving the event would
      // otherwise leave the room held at the OLD hours (blocking others) and
      // unreserved at the new ones. Release them; the event then shows no
      // room and the staff member can reserve one for the new time.
      const release = Boolean(update.start) && isTimeChange(saved, update.start, update.end)
        && Array.isArray(saved.roomReservationIds) && saved.roomReservationIds.length > 0;
      if (release) {
        (await readRoomHolds(transaction, trimmedEventId, saved.roomReservationIds)).forEach((ref) => transaction.delete(ref));
        update.roomId = null;
        update.roomReservationIds = null;
      }
      transaction.update(eventRef, update);
      return release;
    });
    return { eventId: trimmedEventId, scope: 'occurrence', roomReleased };
  }

  // scope === 'series'
  const seriesRef = getCalendarEventSeriesRef(event.seriesId);
  const existingSeriesSnap = await seriesRef.get();
  if (!existingSeriesSnap.exists || existingSeriesSnap.data().isActive !== true) {
    throw new HttpsError('not-found', 'Calendar event series not found.');
  }
  const existingSeries = existingSeriesSnap.data();
  assertValidCalendarEventTemplate({
    title: title ?? existingSeries.title,
    startHour: startHour !== undefined ? startHour : existingSeries.startHour,
    durationMinutes: durationMinutes !== undefined ? durationMinutes : existingSeries.durationMinutes
  });

  const seriesUpdate = { };
  if (title !== undefined) seriesUpdate.title = String(title).trim();
  if (color !== undefined) seriesUpdate.color = String(color).trim();
  if (showToParents !== undefined) seriesUpdate.parentVisible = showToParents === true;
  if (startHour !== undefined) seriesUpdate.startHour = startHour;
  if (durationMinutes !== undefined) seriesUpdate.durationMinutes = durationMinutes;
  await seriesRef.update(seriesUpdate);

  const seriesSnap = await seriesRef.get();
  const series = { id: seriesRef.id, ...seriesSnap.data() };
  const timezone = await getAppTimezone();
  const instances = buildCalendarEventInstancesForSeries(series, timezone);

  // Each occurrence's read-check-write is wrapped in its own transaction
  // (not a single transaction across all occurrences, which could exceed
  // Firestore's per-transaction write limit for a long-running series) —
  // this closes the gap between checking isOverride and writing, so a
  // concurrent updateCalendarEvent(scope:'occurrence') call on the same
  // instance can never be silently clobbered by this series-wide pass.
  let updatedCount = 0;
  let roomsReleased = 0;
  for (const instance of instances) {
    // Past occurrences are history — a series edit applies going forward
    // (matching deleteCalendarEvent's series scope).
    if (instance.startIso < now) continue;
    const instanceRef = getCalendarEventRef(instance.id);
    const result = await db.runTransaction(async (transaction) => {
      const [instanceSnap, liveSeries] = await Promise.all([transaction.get(instanceRef), transaction.get(seriesRef)]);
      // Deleted by somebody else since this change began: don't bring it back.
      if (!liveSeries.exists || liveSeries.data().isActive !== true) return { updated: false, released: false };
      const existing = instanceSnap.exists ? instanceSnap.data() : null;
      // isCanceled: an individually deleted occurrence must stay deleted —
      // rewriting it here (isCanceled: false) would resurrect it.
      if (existing && (existing.isOverride || existing.isCanceled)) return { updated: false, released: false };
      // Same hour-specific room hold problem as the occurrence path above:
      // if this occurrence's time moves, release its reservations rather
      // than carrying ids that point at the old hours.
      const existingIds = Array.isArray(existing?.roomReservationIds) ? existing.roomReservationIds : [];
      const release = existingIds.length > 0 && isTimeChange(existing, instance.startIso, instance.endIso);
      if (release) {
        (await readRoomHolds(transaction, instance.id, existingIds)).forEach((ref) => transaction.delete(ref));
      }
      transaction.set(instanceRef, buildOccurrenceDocData(instance, {
        createdBy: series.createdBy,
        createdAt: existing ? existing.createdAt : now,
        roomId: existing && !release ? (existing.roomId || null) : null,
        roomReservationIds: existing && !release ? (existing.roomReservationIds || null) : null
      }));
      return { updated: true, released: release };
    });
    if (result.updated) updatedCount += 1;
    if (result.released) roomsReleased += 1;
  }

  return { seriesId: event.seriesId, scope: 'series', updatedInstances: updatedCount, roomsReleased };
});

// Owner-only. scope 'occurrence' tombstones just that calendarEvents doc
// (isCanceled: true) so the daily sync doesn't recreate it. scope 'series'
// marks the whole series inactive and tombstones every future, not-yet-past
// occurrence the same way. Either scope releases any room reservation the
// removed occurrence(s) had attached.
exports.deleteCalendarEvent = onCall(async (request) => {
  const { eventId, scope } = request.data || {};
  const trimmedEventId = String(eventId || '').trim();
  if (!trimmedEventId || (scope !== 'occurrence' && scope !== 'series')) {
    throw new HttpsError('invalid-argument', 'eventId and a valid scope are required.');
  }

  await requireOwner(request);

  const eventRef = getCalendarEventRef(trimmedEventId);
  const eventSnap = await eventRef.get();
  if (!eventSnap.exists) {
    throw new HttpsError('not-found', 'Calendar event not found.');
  }
  const event = eventSnap.data();
  if (event.type !== 'freeform') {
    throw new HttpsError('failed-precondition', 'Only freeform events can be deleted.');
  }

  const cancelEvent = (ref) => db.runTransaction(async (transaction) => {
    const saved = (await transaction.get(ref)).data();
    if (!saved) return;
    (await readRoomHolds(transaction, ref.id, saved.roomReservationIds)).forEach((roomRef) => transaction.delete(roomRef));
    transaction.update(ref, { isCanceled: true, roomId: null, roomReservationIds: null, updatedAt: DateTime.utc().toISO() });
  });

  if (scope === 'occurrence' || !event.seriesId) {
    await cancelEvent(eventRef);
    return { eventId: trimmedEventId, scope: 'occurrence' };
  }

  const seriesRef = getCalendarEventSeriesRef(event.seriesId);
  await seriesRef.update({ isActive: false });

  // Single-field query (matching this codebase's established convention of
  // avoiding composite-index-requiring queries for scheduled/occasional
  // paths, e.g. sendLeadWaiverReminders/sendConfirmedSessionEscalation) —
  // filter isCanceled/start in memory instead of a 3-field compound query.
  const nowIso = DateTime.utc().toISO();
  const seriesOccurrencesSnap = await db.collection(CALENDAR_EVENTS_COLLECTION)
    .where('seriesId', '==', event.seriesId)
    .get();

  let canceledCount = 0;
  for (const occurrenceDoc of seriesOccurrencesSnap.docs) {
    const occurrenceData = occurrenceDoc.data();
    if (occurrenceData.isCanceled || occurrenceData.start < nowIso) continue;
    await cancelEvent(occurrenceDoc.ref);
    canceledCount += 1;
  }

  return { seriesId: event.seriesId, scope: 'series', canceledInstances: canceledCount };
});

// Same cadence as syncRoomBlockInstancesDaily — a daily sweep that
// materializes every active series' occurrences into the rolling window.
exports.syncCalendarEventSeriesDaily = onSchedule(
  { schedule: '0 5 * * *', timeZone: 'UTC' },
  async () => {
    const created = await syncCalendarEventSeriesInternal();
    console.log(`Calendar event series sync created ${created} future event instances.`);
  }
);

// Owner-only. leads has no direct client read access (see firestore.rules) —
// this is the only way the Client Intake screen can list leads.
exports.listLeads = onCall(async (request) => {
  await requireOwner(request);

  const snap = await db.collection(LEADS_COLLECTION).orderBy('createdAt', 'desc').get();
  return { leads: snap.docs.map((docSnap) => ({ id: docSnap.id, ...docSnap.data() })) };
});

// Owner-only. Plain write — there's no prior lead state to race against, so
// no transaction is needed here (unlike the status-transition functions
// below).
// Finds an existing active student to reuse, or creates a new one — reused
// unconditionally by createLead below (every lead now always gets a linked
// student, not just ones staff separately click "Add to System Only" for,
// which no longer exists as a distinct action). Same slug algorithm as the
// client-side addStudent (functions/ and src/ are separate Node packages —
// hand-kept-in-sync, not a shared import; keep both in sync by hand if
// either changes).
//
// Changed based on challenger finding: matching by name-slug alone is safe
// when it only fires on a discretionary staff click, but running it on
// EVERY lead risks silently merging two different children who share a
// name into one student doc — and now that merge would also silently
// overwrite one family's health-insurance/waiver data with another's. This
// version also compares studentDob: a name match with a different DOB on
// file gets a new, separately-suffixed student doc instead of being
// reused. A name match where either side has no DOB on file is still
// treated as the same student (preserves today's behavior for leads/
// students that predate this field) and backfills the DOB once known.
const MAX_STUDENT_SLUG_ATTEMPTS = 20;

// `neverMerge` always creates a separate record (suffixing the id), for staff
// who have confirmed this is a different child with the same name.
// Active students going by this name, capitals and spacing aside.
const activeStudentsNamed = async (name, transaction = null) => {
  const query = db.collection(STUDENTS_COLLECTION).where('isActive', '==', true);
  const snap = await (transaction ? transaction.get(query) : query.get());
  const wanted = normalizeStudentNameForCompare(name);
  return snap.docs
    .filter((doc) => normalizeStudentNameForCompare(doc.data().name) === wanted)
    .map((doc) => ({ ref: doc.ref, data: doc.data() }));
};

const findOrCreateStudentForLead = async ({ studentName, studentDob, ownerId, neverMerge = false }) => {
  const trimmedName = String(studentName || '').trim();
  const trimmedDob = String(studentDob || '').trim();
  const lastSpaceIdx = trimmedName.lastIndexOf(' ');
  const firstName = lastSpaceIdx === -1 ? trimmedName : trimmedName.slice(0, lastSpaceIdx).trim();
  const lastName = lastSpaceIdx === -1 ? '' : trimmedName.slice(lastSpaceIdx + 1).trim();
  // Never a trailing space/dash for a single-word name, unlike a bare
  // `${firstName} ${lastName}` template would produce.
  const fullName = lastName ? `${firstName} ${lastName}`.trim() : firstName;
  // A "/" would split the document path.
  let baseSlug = fullName.toLowerCase().replace(/\s+/g, '-').replace(/\//g, '-');
  // Ids of the form "__x__" (and "." / "..") are reserved by Firestore.
  if (/^__.*__$/.test(baseSlug) || baseSlug === '.' || baseSlug === '..') {
    baseSlug = `student-${baseSlug.replace(/^[_.]+|[_.]+$/g, '') || 'x'}`;
  }

  return db.runTransaction(async (transaction) => {
    // Matched by the name they go by now, not by the id their first name left
    // behind: a renamed student would get another child's lead and waiver.
    if (!neverMerge) {
      for (const { ref, data } of await activeStudentsNamed(fullName, transaction)) {
        const knownDob = String(data.dob || '').trim();
        // Same name but a different birthday is a different child.
        if (knownDob && trimmedDob && knownDob !== trimmedDob) continue;
        if (!knownDob && trimmedDob) transaction.update(ref, { dob: trimmedDob });
        return { studentId: ref.id, wasCreated: false };
      }
    }

    for (let suffix = 0; suffix < MAX_STUDENT_SLUG_ATTEMPTS; suffix += 1) {
      const candidateId = suffix === 0 ? baseSlug : `${baseSlug}-${suffix + 1}`;
      const candidateRef = db.collection(STUDENTS_COLLECTION).doc(candidateId);
      // Sequential by design: each iteration's read must resolve before
      // deciding whether to try the next suffix or write, and all reads
      // happen before the transaction's one write.
      const candidateSnap = await transaction.get(candidateRef);

      if (!candidateSnap.exists) {
        transaction.set(candidateRef, {
          name: fullName,
          firstName,
          lastName,
          dob: trimmedDob || null,
          hasSignedWaiver: false,
          addedBy: ownerId,
          isActive: true,
          createdAt: new Date().toISOString()
        });
        return { studentId: candidateRef.id, wasCreated: true };
      }

      // Taken by someone else (archived, renamed, or another child with this
      // name): try the next suffix, never overwrite their record.
    }
    throw new HttpsError('internal', 'Could not find an available student record slot.');
  });
};

const getMailchimpConfig = async () => {
  const snap = await getSecureSettingsRef().get();
  const data = snap.exists ? snap.data() : {};
  if (!data.mailchimpApiKey || !data.mailchimpDatacenter || !data.mailchimpAudienceId) {
    return null;
  }
  return {
    apiKey: data.mailchimpApiKey,
    datacenter: data.mailchimpDatacenter,
    audienceId: data.mailchimpAudienceId
  };
};

// Best-effort — called after a lead is already committed, same reasoning
// as syncLeadCalendarEvent above (never throws, so a Mailchimp outage or
// missing config can't fail lead creation itself).
//
// Uses PUT (upsert-by-email) rather than POST, keyed on the MD5 hash of the
// lowercased email address per Mailchimp's API — this ADDS or UPDATES a
// single member's own fields only. It can never remove, unsubscribe, or
// otherwise touch any other contact already in the audience; the existing
// 399 contacts already there are completely unaffected by this.
//
// Merge field tags (MMERGE9/MMERGE8) were looked up once via the Mailchimp
// API for this specific audience and hardcoded here — they map to this
// audience's existing "Full Name" and "Student Name" columns, matching
// data already being collected there rather than creating new/duplicate
// fields. PHONE is Mailchimp's own built-in phone merge field.
const syncLeadToMailchimp = async (leadId, lead) => {
  try {
    const config = await getMailchimpConfig();
    if (!config) return; // Not configured — leave mailingListStatus as 'not_synced'.

    const emailLower = cleanEmail(lead.contactEmail);
    if (!emailLower) return;
    const subscriberHash = crypto.createHash('md5').update(emailLower).digest('hex');

    const response = await fetch(
      `https://${config.datacenter}.api.mailchimp.com/3.0/lists/${config.audienceId}/members/${subscriberHash}`,
      {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${config.apiKey}`
        },
        body: JSON.stringify({
          email_address: lead.contactEmail,
          status_if_new: 'subscribed',
          merge_fields: {
            MMERGE9: lead.contactName || '',
            PHONE: lead.contactPhone || '',
            MMERGE8: lead.studentName || ''
          }
        })
      }
    );

    if (!response.ok) {
      const errorBody = await response.text();
      throw new Error(`Mailchimp returned ${response.status}: ${errorBody}`);
    }

    await getLeadRef(leadId).update({ mailingListStatus: 'synced' });
  } catch (error) {
    console.error(`Failed to sync lead ${leadId} to Mailchimp:`, error);
    await getLeadRef(leadId).update({ mailingListStatus: 'failed' }).catch((updateError) => {
      console.error(`Failed to record Mailchimp sync failure for lead ${leadId}:`, updateError);
    });
  }
};

// The shared "create a lead + its linked student + Mailchimp sync" write used
// by createLead (staff phone intake) and by resolveRegistrationRequest (a
// staff member converting an online registration request). Inputs are
// already validated by the caller. `extraFields` lets a caller stamp extra
// provenance fields (e.g. source) onto the lead without changing the shape
// createLead has always produced.
const createLeadRecord = async ({
  trimmedContactName, trimmedContactEmail, trimmedStudentName, trimmedSubject,
  contactPhone, studentDob, studentGrade, reason, availability, notes,
  tentativeTutor, tentativeAt, ownerId, extraFields = {}, skipMailchimp = false
}) => {
  const trimmedStudentDob = String(studentDob || '').trim();

  // Every lead now always gets a linked student record at creation — the
  // separate "Add to System Only" action is gone, since there's nothing
  // left for it to do.
  const { studentId: linkedStudentId, wasCreated: studentWasCreated } = await findOrCreateStudentForLead({
    studentName: trimmedStudentName,
    studentDob: trimmedStudentDob,
    ownerId
  });

  const now = new Date().toISOString();
  const lead = {
    contactName: trimmedContactName,
    contactPhone: String(contactPhone || '').trim(),
    contactEmail: trimmedContactEmail,
    studentName: trimmedStudentName,
    studentDob: trimmedStudentDob,
    studentGrade: String(studentGrade || '').trim(),
    subject: trimmedSubject,
    reason: String(reason || '').trim(),
    availability: String(availability || '').trim(),
    notes: String(notes || '').trim(),
    status: 'new',
    mailingListStatus: 'not_synced',
    createdAt: now,
    createdBy: ownerId,
    waiverSentAt: null,
    reminderCount: 0,
    lastReminderAt: null,
    scheduledTutor: null,
    scheduledTutorId: null,
    scheduledTutorEmail: null,
    scheduledAt: null,
    firstSessionNotifiedAt: null,
    tourAt: null,
    lostAt: null,
    lostReason: null,
    canceledAt: null,
    cancelReason: null,
    waiverSigned: false,
    waiverSignedAt: null,
    waiverSignToken: null,
    waiverSignTokenExpiresAt: null,
    addedToSystemAt: now,
    linkedStudentId,
    tentativeTutor: String(tentativeTutor || '').trim() || null,
    tentativeAt: String(tentativeAt || '').trim() || null,
    confirmedAt: null,
    cancelReminderSentAt: null,
    ...extraFields
  };

  let docRef;
  try {
    docRef = await db.collection(LEADS_COLLECTION).add(lead);
  } catch (error) {
    // The student record above is already committed by this point (a
    // separate transaction, not atomic with this write — combining them
    // would span two collections in one transaction while only reading
    // one, which gives no real compare-and-swap protection, per this
    // file's established reasoning elsewhere). If a brand-new student was
    // just created and the lead itself then failed to write, clean it up
    // rather than leaving an orphaned PII record with no lead ever
    // pointing to it. Only ever deletes a student THIS call created —
    // never one it merely reused.
    if (studentWasCreated) {
      await db.collection(STUDENTS_COLLECTION).doc(linkedStudentId).delete().catch((cleanupError) => {
        console.error(`Failed to clean up orphaned student ${linkedStudentId} after lead creation failure:`, cleanupError);
      });
    }
    throw error;
  }

  // Never subscribe an address nobody verified: leads converted from an
  // online registration carry an email a stranger typed into a public form.
  if (!skipMailchimp) {
    await syncLeadToMailchimp(docRef.id, lead);
  }

  return { id: docRef.id, ...lead };
};

exports.createLead = onCall(async (request) => {
  const {
    contactName,
    contactPhone,
    contactEmail,
    studentName,
    studentDob,
    studentGrade,
    subject,
    reason,
    availability,
    notes,
    tentativeTutor,
    tentativeAt
  } = request.data || {};

  const owner = await requireOwner(request);

  const trimmedContactName = String(contactName || '').trim();
  const trimmedContactEmail = String(contactEmail || '').trim();
  const trimmedStudentName = String(studentName || '').trim();
  if (!trimmedContactName || !trimmedContactEmail || !trimmedStudentName) {
    throw new HttpsError('invalid-argument', 'contactName, contactEmail, and studentName are required.');
  }
  if (!isEmail(trimmedContactEmail)) {
    throw new HttpsError('invalid-argument', 'contactEmail does not look like a valid email address.');
  }
  // Same guard createAccount uses on its name field — studentName becomes
  // part of a Firestore document ID (see findOrCreateStudentForLead's
  // slug), and the Admin SDK treats "/" in a .doc() argument as a path
  // separator, silently landing the student record at an unintended nested
  // path instead of a flat students/{id} doc.
  const problem = nameProblem(trimmedStudentName, 'Student name');
  if (problem) throw new HttpsError('invalid-argument', problem);

  const trimmedSubject = String(subject || '').trim();
  if (trimmedSubject) {
    // Keeps the "one centralized subject list" promise enforced
    // server-side, not just by the client's dropdown — mirrors the
    // allowlist check updateTutorAvailability already does.
    const settingsSnap = await getSettingsRef().get();
    const allowedSubjects = (settingsSnap.exists && settingsSnap.data().tutorSubjects) || DEFAULT_TUTOR_SUBJECTS;
    if (!allowedSubjects.includes(trimmedSubject)) {
      throw new HttpsError('invalid-argument', 'subject is not a recognized subject.');
    }
  }

  return createLeadRecord({
    trimmedContactName, trimmedContactEmail, trimmedStudentName, trimmedSubject,
    contactPhone, studentDob, studentGrade, reason, availability, notes,
    tentativeTutor, tentativeAt, ownerId: owner.id
  });
});

// Owner-only. Corrects intake data entered wrong on the call (misheard
// phone number, typo'd email, wrong student DOB/grade) — the fields here
// are exactly the ones createLead accepts as free-form intake input.
// Deliberately excludes status, linkedStudentId, and every lifecycle
// timestamp (waiverSentAt, scheduledAt, lostAt, etc.) — those are owned by
// the status-transition callables (markLeadLost, markLeadScheduled, etc.)
// and must only change through those claim-then-act paths.
exports.updateLead = onCall(async (request) => {
  const {
    leadId,
    contactName,
    contactPhone,
    contactEmail,
    studentName,
    studentDob,
    studentGrade,
    seen
  } = request.data || {};

  await requireOwner(request);

  const trimmedLeadId = String(leadId || '').trim();
  if (!trimmedLeadId) {
    throw new HttpsError('invalid-argument', 'leadId is required.');
  }

  // Same validation createLead applies to these same fields.
  const trimmedContactName = String(contactName || '').trim();
  const trimmedContactEmail = String(contactEmail || '').trim();
  const trimmedStudentName = String(studentName || '').trim();
  if (!trimmedContactName || !trimmedContactEmail || !trimmedStudentName) {
    throw new HttpsError('invalid-argument', 'contactName, contactEmail, and studentName are required.');
  }
  if (!isEmail(trimmedContactEmail)) {
    throw new HttpsError('invalid-argument', 'contactEmail does not look like a valid email address.');
  }
  // Same guard createLead uses — studentName isn't a Firestore doc id on
  // the lead itself, but findOrCreateStudentForLead's slug logic assumes
  // it never contains "/", so keep the two in sync.
  const problem = nameProblem(trimmedStudentName, 'Student name');
  if (problem) throw new HttpsError('invalid-argument', problem);

  // If studentName changed here, the linked student record (linkedStudentId)
  // is intentionally left untouched — same reasoning updateAccountName's
  // comment gives for renameStudent: the student doc's id was derived from
  // the original name at creation, and historical time-entry/session
  // records reference the student by id, not by name, so nothing downstream
  // needs this to cascade. Staff can rename the student record separately
  // via the Students page if the two should also match.
  const sent = {
    contactName: trimmedContactName,
    contactPhone: String(contactPhone || '').trim(),
    contactEmail: trimmedContactEmail,
    studentName: trimmedStudentName,
    studentDob: String(studentDob || '').trim(),
    studentGrade: String(studentGrade || '').trim()
  };

  const leadRef = getLeadRef(trimmedLeadId);
  const updates = await db.runTransaction(async (transaction) => {
    const leadSnap = await transaction.get(leadRef);
    if (!leadSnap.exists) {
      throw new HttpsError('not-found', 'Lead not found.');
    }
    const values = keepBothEdits(leadSnap.data(), seen, sent, {
      contactName: 'contact name',
      contactPhone: 'phone number',
      contactEmail: 'email',
      studentName: "student's name",
      studentDob: 'date of birth',
      studentGrade: 'grade'
    });
    transaction.update(leadRef, values);
    return values;
  });
  await syncLeadCalendarEvent(trimmedLeadId);
  return { id: trimmedLeadId, ...updates };
});

// Owner-only. Claim-then-act: the transaction below contains only Firestore
// reads/writes (no network call), and only claims the 'new' -> 'waiver_sent'
// transition if it's still available. The email is sent AFTER the
// transaction resolves, and only if this call actually won the claim — a
// concurrent duplicate call (double-click, two tabs) loses the claim and
// sends no email, instead of both calls racing to send the real email
// before either write lands.
// Sends (or resends) a real e-signature signing link — not just a
// follow-up email. Claims the 'new' -> 'waiver_sent' transition exactly
// like before when called from 'new'; when called again from 'waiver_sent'
// or 'tour_scheduled' (a resend), it doesn't change status at all, it just
// refreshes the token/expiry and resets the reminder-escalation clock
// (waiverSentAt/reminderCount/lastReminderAt) so sendLeadWaiverReminders
// doesn't auto-mark the lead 'lost' while a brand-new, unexpired link is
// still outstanding. Rejected only if the lead doesn't exist, is already
// signed, or is in some other status entirely (lost/canceled).
exports.sendWaiverEmail = onCall(async (request) => {
  const { leadId } = request.data || {};
  await requireOwner(request);

  const trimmedLeadId = String(leadId || '').trim();
  if (!trimmedLeadId) {
    throw new HttpsError('invalid-argument', 'leadId is required.');
  }

  const leadRef = getLeadRef(trimmedLeadId);
  const now = new Date().toISOString();
  // 'scheduled' too: a lead can reach 'scheduled' with no (or an expired)
  // signing link — confirmed straight from 'new' after the waiver email
  // failed, or the family lost the email — and sendConfirmedSessionEscalation
  // cancels unsigned scheduled sessions, so staff must be able to send one.
  const resendableStatuses = new Set(['new', 'waiver_sent', 'tour_scheduled', 'scheduled']);
  const waiverSignToken = crypto.randomUUID();
  const waiverSignTokenExpiresAt = DateTime.utc().plus({ days: WAIVER_SIGN_TOKEN_TTL_DAYS }).toISO();

  // A resend doesn't change `status`, unlike the original 'new' ->
  // 'waiver_sent' claim — so status/waiverSigned alone can't distinguish
  // "I'm the only caller" from "another resend already committed since I
  // last looked." A pre-read captures the token value as it stood before
  // this call started; the transaction below only commits if that value
  // hasn't changed in the meantime, closing the race where two
  // near-simultaneous "Resend Waiver Link" clicks (double-click, two
  // staff) would otherwise both send a real email, leaving the first
  // recipient with an already-dead link the moment the second commits.
  const preReadSnap = await leadRef.get();
  if (!preReadSnap.exists) {
    throw new HttpsError('not-found', 'Lead not found.');
  }
  const preReadData = preReadSnap.data();
  const previousToken = preReadData.waiverSignToken || null;

  const { claimed, lead } = await db.runTransaction(async (transaction) => {
    const leadSnap = await transaction.get(leadRef);
    if (!leadSnap.exists) {
      throw new HttpsError('not-found', 'Lead not found.');
    }
    const leadData = leadSnap.data();
    if (
      leadData.waiverSigned ||
      !resendableStatuses.has(leadData.status) ||
      (leadData.waiverSignToken || null) !== previousToken
    ) {
      return { claimed: false, lead: leadData };
    }
    const updateData = {
      waiverSentAt: now,
      reminderCount: 0,
      lastReminderAt: null,
      waiverSignToken,
      waiverSignTokenExpiresAt
    };
    if (leadData.status === 'new') {
      updateData.status = 'waiver_sent';
    }
    if (leadData.status === 'scheduled' && leadData.confirmedAt) {
      // Restart the confirmed-session escalation clock so the family gets a
      // real window to use the new link before the 48h auto-cancel.
      updateData.confirmedAt = now;
      updateData.cancelReminderSentAt = null;
    }
    transaction.update(leadRef, updateData);
    return { claimed: true, lead: leadData };
  });

  if (!claimed) {
    return { success: true, emailSent: false };
  }

  const signingUrl = `${KIOSK_URL}/sign-waiver?token=${waiverSignToken}`;
  const waiverBodyHtml = `
    <p>Hi ${escapeHtml(lead.contactName)},</p>
    <p>Thanks for calling about tutoring for ${escapeHtml(lead.studentName)}! To hold this spot, please
    complete the waiver and consent forms using the secure link below.</p>
  `;
  const htmlBody = brandedEmailHtml({ bodyHtml: waiverBodyHtml, ctaText: 'Complete Your Waiver', ctaUrl: signingUrl });

  try {
    await sendEmailViaResend({
      toEmail: lead.contactEmail,
      subject: 'Please complete your waiver to hold your spot',
      htmlBody,
      verifyDelivery: true
    });
  } catch (error) {
    // Only roll back the STATUS transition, not the token — a resend from
    // an already-'waiver_sent'/'tour_scheduled' lead has no status claim to
    // undo, and even for a fresh 'new' -> 'waiver_sent' claim, leaving the
    // freshly-generated token in place is harmless (it just won't have been
    // emailed) and avoids fighting a legitimate immediate retry.
    if (lead.status === 'new') {
      await undoLeadClaim(leadRef, { status: 'waiver_sent', waiverSignToken }, {
        status: 'new', waiverSentAt: null, reminderCount: 0, lastReminderAt: null
      });
    }
    throw error;
  }

  return { success: true, emailSent: true };
});

const getStudentWaiverRef = (studentId) => db.collection(STUDENTS_WAIVERS_COLLECTION).doc(studentId);

// PUBLIC — no PIN, no owner/staff session, no auth check of any kind. The
// token itself is the sole authorization, exactly like the equivalent
// pattern in the reference e-signature implementation this is modeled on
// (a random token stored on the record, checked against an expiry on every
// lookup). This is the first unauthenticated Cloud Function in this app —
// deliberately returns only what the signing page needs to render (never
// the full lead document), and a clear status rather than throwing, so an
// expired/already-signed/bad link renders a friendly page instead of an
// error screen.
exports.getWaiverSigningContext = onCall(async (request) => {
  const { token } = request.data || {};
  const trimmedToken = String(token || '').trim();
  // No PIN/session on this endpoint means the usual requireOwner/requireStaff
  // throttle never runs — reuse the same PIN-attempt-lockout primitive
  // (keyed by caller IP instead of a PIN) so a caller flooding this with
  // garbage tokens gets locked out after MAX_PIN_ATTEMPTS, same as repeated
  // wrong PINs elsewhere. Also bound token length before it ever reaches a
  // Firestore query — a real token is a UUID (36 chars).
  const rateLimitKey = getRateLimitKeyFromRequest(request);
  await assertPinAttemptsAllowed(rateLimitKey, 'waiver_context');

  if (!trimmedToken || trimmedToken.length > 100) {
    await recordPinAttemptResult(rateLimitKey, 'waiver_context', false);
    return { status: 'not_found' };
  }

  const snap = await db.collection(LEADS_COLLECTION).where('waiverSignToken', '==', trimmedToken).limit(1).get();
  if (snap.empty) {
    await recordPinAttemptResult(rateLimitKey, 'waiver_context', false);
    return { status: 'not_found' };
  }
  await recordPinAttemptResult(rateLimitKey, 'waiver_context', true);

  const leadDoc = snap.docs[0];
  const lead = leadDoc.data();

  if (lead.waiverSigned) {
    return { status: 'already_signed' };
  }
  if (!lead.waiverSignTokenExpiresAt || DateTime.fromISO(lead.waiverSignTokenExpiresAt) <= DateTime.utc()) {
    return { status: 'expired' };
  }

  return {
    status: 'ok',
    studentName: lead.studentName || '',
    studentDob: lead.studentDob || '',
    studentGrade: lead.studentGrade || '',
    contactName: lead.contactName || '',
    contactEmail: lead.contactEmail || '',
    contactPhone: lead.contactPhone || ''
  };
});

// PUBLIC — same token-is-the-authorization model as getWaiverSigningContext
// above; re-validates the token/expiry/not-already-signed itself and never
// trusts a client claim that it's valid.
//
// Sequencing is deliberate: both PDFs must generate and upload successfully
// BEFORE the signature is considered recorded. If either fails, this throws
// and writes nothing — a parent sees a clear "something went wrong, please
// try again" rather than a signature being recorded with a document
// missing. Only once both PDF paths exist does the actual claim transaction
// run (re-checking token/expiry/not-signed inside the transaction too, to
// close the double-submit race), writing studentWaivers + the lead update
// together. Emailing the PDFs happens only AFTER that transaction commits,
// as a best-effort step — an email failure is logged loudly but does not
// undo an already-real signature, matching this app's established
// claim-then-act convention.
exports.signWaiverByToken = onCall(async (request) => {
  const {
    token, healthInsuranceCompany, healthInsurancePolicyNumber, emergencyPhone, photoVideoConsent,
    liabilitySignedName, photoConsentSignedName
  } = request.data || {};

  const trimmedToken = String(token || '').trim();
  const trimmedHealthInsuranceCompany = String(healthInsuranceCompany || '').trim();
  const trimmedPolicyNumber = String(healthInsurancePolicyNumber || '').trim();
  const trimmedEmergencyPhone = String(emergencyPhone || '').trim();
  const trimmedLiabilitySignedName = String(liabilitySignedName || '').trim();
  const trimmedPhotoConsentSignedName = String(photoConsentSignedName || '').trim();
  if (
    !trimmedToken || !trimmedHealthInsuranceCompany || !trimmedPolicyNumber || !trimmedEmergencyPhone ||
    !trimmedLiabilitySignedName || !trimmedPhotoConsentSignedName || typeof photoVideoConsent !== 'boolean'
  ) {
    throw new HttpsError('invalid-argument', 'All fields and both signatures are required.');
  }
  // Bound every free-text field before it flows into a PDF/email — none of
  // these have a natural max length from the client otherwise, and this is
  // a public, unauthenticated endpoint.
  if (
    trimmedToken.length > 100 || trimmedHealthInsuranceCompany.length > 200 ||
    trimmedPolicyNumber.length > 200 || trimmedEmergencyPhone.length > 50 ||
    trimmedLiabilitySignedName.length > 200 || trimmedPhotoConsentSignedName.length > 200
  ) {
    throw new HttpsError('invalid-argument', 'One or more fields is too long.');
  }

  // No PIN/session on this endpoint means the usual requireOwner/requireStaff
  // throttle never runs — reuse the same PIN-attempt-lockout primitive
  // (keyed by caller IP instead of a PIN), matching getWaiverSigningContext
  // above, so repeated invalid/expired submissions get locked out.
  const rateLimitKey = getRateLimitKeyFromRequest(request);
  await assertPinAttemptsAllowed(rateLimitKey, 'waiver_sign');

  let snap;
  try {
    snap = await db.collection(LEADS_COLLECTION).where('waiverSignToken', '==', trimmedToken).limit(1).get();
    if (snap.empty) {
      throw new HttpsError('not-found', 'This signing link is no longer valid.');
    }
  } catch (error) {
    await recordPinAttemptResult(rateLimitKey, 'waiver_sign', false);
    throw error;
  }
  const leadRef = snap.docs[0].ref;
  const lead = snap.docs[0].data();

  if (lead.waiverSigned) {
    throw new HttpsError('failed-precondition', 'This waiver has already been signed.');
  }
  if (!lead.waiverSignTokenExpiresAt || DateTime.fromISO(lead.waiverSignTokenExpiresAt) <= DateTime.utc()) {
    throw new HttpsError('failed-precondition', 'This signing link has expired. Please ask the office to send a new one.');
  }
  if (!lead.linkedStudentId) {
    throw new HttpsError('failed-precondition', 'No student record is linked to this lead.');
  }

  const now = DateTime.utc();
  const nowIso = now.toISO();
  // The legal "Date:" line is the business's calendar date, not UTC's — an
  // evening signature in the Americas is already "tomorrow" in UTC.
  const signedDateDisplay = now.setZone(await getAppTimezone()).toFormat('MMMM d, yyyy');

  // Loaded lazily (not at module scope) since it pulls in react and
  // @react-pdf/renderer — heavy to initialize and only needed by this one
  // callable. Requiring it at the top of index.js would make every callable
  // in this file (including loginWithPin) pay that init cost on cold start.
  const { buildLiabilityWaiverPdf, buildPhotoConsentPdf } = require('./waiverPdfTemplates');

  // Both PDFs must succeed before anything is written — a partial failure
  // here must never leave a "signed" record with a missing document.
  const [liabilityPdfBuffer, photoConsentPdfBuffer] = await Promise.all([
    buildLiabilityWaiverPdf({
      studentName: lead.studentName,
      healthInsuranceCompany: trimmedHealthInsuranceCompany,
      healthInsurancePolicyNumber: trimmedPolicyNumber,
      contactPhone: trimmedEmergencyPhone,
      signedDate: signedDateDisplay,
      signedByName: trimmedLiabilitySignedName
    }),
    buildPhotoConsentPdf({
      studentFullName: lead.studentName,
      studentDob: lead.studentDob,
      parentName: lead.contactName,
      contactEmail: lead.contactEmail,
      contactPhone: trimmedEmergencyPhone,
      consentGranted: photoVideoConsent,
      signedDate: signedDateDisplay,
      signedByName: trimmedPhotoConsentSignedName
    })
  ]);

  const studentId = lead.linkedStudentId;
  const liabilityPath = `waivers/${studentId}/liability-${now.toMillis()}.pdf`;
  const photoConsentPath = `waivers/${studentId}/photo-consent-${now.toMillis()}.pdf`;
  const bucket = getStorage().bucket();

  await Promise.all([
    bucket.file(liabilityPath).save(liabilityPdfBuffer, { contentType: 'application/pdf' }),
    bucket.file(photoConsentPath).save(photoConsentPdfBuffer, { contentType: 'application/pdf' })
  ]);

  const claimed = await db.runTransaction(async (transaction) => {
    const freshLeadSnap = await transaction.get(leadRef);
    if (!freshLeadSnap.exists) return false;
    const freshLead = freshLeadSnap.data();
    if (
      freshLead.waiverSigned ||
      freshLead.waiverSignToken !== trimmedToken ||
      !freshLead.waiverSignTokenExpiresAt ||
      DateTime.fromISO(freshLead.waiverSignTokenExpiresAt) <= DateTime.utc()
    ) {
      return false;
    }

    // Deliberately NOT clearing waiverSignToken here — getWaiverSigningContext
    // looks a lead up BY that token, and checks waiverSigned first (before
    // expiry) to decide whether to show "already signed." Clearing the
    // token would make that lookup find nothing at all on a revisit,
    // surfacing a confusing "link isn't valid" instead of "thank you,
    // already signed." The token can't be used to sign again regardless —
    // signWaiverByToken's own claim check above rejects on waiverSigned.
    const waiverRef = getStudentWaiverRef(studentId);
    const signedBefore = (await transaction.get(waiverRef)).data();
    transaction.update(leadRef, {
      waiverSigned: true,
      waiverSignedAt: nowIso,
      contactPhone: trimmedEmergencyPhone,
      // A parent may type a grandparent's number here. Keep the one we had.
      ...(freshLead.contactPhone && freshLead.contactPhone !== trimmedEmergencyPhone ? { previousContactPhone: freshLead.contactPhone } : {})
    });
    // Signing again replaces what the screens show. The earlier signed papers
    // are still legal records, so where they are is kept.
    const { previous = [], ...earlier } = signedBefore || {};
    transaction.set(waiverRef, {
      ...(earlier.liabilityWaiverPdfPath ? { previous: [...previous, earlier] } : {}),
      healthInsuranceCompany: trimmedHealthInsuranceCompany,
      healthInsurancePolicyNumber: trimmedPolicyNumber,
      photoVideoConsent,
      liabilityWaiverPdfPath: liabilityPath,
      liabilityWaiverSignedAt: nowIso,
      photoConsentPdfPath: photoConsentPath,
      photoConsentSignedAt: nowIso
    }, { merge: true });
    transaction.update(db.collection(STUDENTS_COLLECTION).doc(studentId), { hasSignedWaiver: true });
    return true;
  });

  if (!claimed) {
    // Another submission with the same token won the race (or the link
    // expired/was already used between our pre-check and now) — the two
    // PDFs just uploaded are orphaned, which is an acceptable, harmless
    // cost for a rare double-submit race on the same single-use token.
    throw new HttpsError('failed-precondition', 'This waiver has already been signed.');
  }
  // A real signature was just recorded with a token that genuinely existed
  // — reset this IP's lockout counter (mirrors every other correct-PIN path
  // in this file), distinct from the not-found/invalid-token failures
  // tracked above.
  await recordPinAttemptResult(rateLimitKey, 'waiver_sign', true);

  // Best-effort from here — the signature is already real and recorded.
  try {
    const liabilityBase64 = liabilityPdfBuffer.toString('base64');
    const photoConsentBase64 = photoConsentPdfBuffer.toString('base64');
    const attachments = [
      { filename: 'Liability-Release-Waiver.pdf', content: liabilityBase64 },
      { filename: 'Photo-Video-Consent.pdf', content: photoConsentBase64 }
    ];

    const settingsSnap = await getSettingsRef().get();
    const settings = settingsSnap.exists ? settingsSnap.data() : {};
    const ownerEmail = settings.leadNotifyEmail || settings.ownerEmail;

    const emailBody = brandedEmailHtml({
      bodyHtml: `<p>${escapeHtml(lead.studentName)}'s Liability Release Waiver and Photo/Video Consent form have been
        signed. Both are attached as PDFs.</p>`
    });

    const emailPromises = [
      sendEmailViaResend({
        toEmail: lead.contactEmail,
        subject: `Signed: ${lead.studentName}'s waiver and consent forms`,
        htmlBody: emailBody,
        attachments
      })
    ];
    if (ownerEmail) {
      emailPromises.push(sendEmailViaResend({
        toEmail: ownerEmail,
        subject: `Signed: ${lead.studentName}'s waiver and consent forms`,
        htmlBody: emailBody,
        attachments
      }));
    }
    await Promise.all(emailPromises);
  } catch (error) {
    console.error(`Failed to email signed waiver PDFs for lead ${leadRef.id}:`, error);
  }

  return { success: true };
});

// Owner/staff-gated. Never returns or stores a long-lived download URL —
// mints a fresh, short-lived (10-minute) signed URL on demand each time
// staff click "Download," per the plan-challenge finding that a stored
// Firebase Storage download URL bypasses storage.rules entirely once
// issued. This is the only way a signed waiver PDF is ever reachable.
exports.getWaiverDownloadUrl = onCall(async (request) => {
  const { studentId, docType } = request.data || {};
  await requireStaff(request);

  const trimmedStudentId = String(studentId || '').trim();
  if (!trimmedStudentId || (docType !== 'liability' && docType !== 'photoConsent')) {
    throw new HttpsError('invalid-argument', 'studentId and a valid docType are required.');
  }

  const waiverSnap = await getStudentWaiverRef(trimmedStudentId).get();
  if (!waiverSnap.exists) {
    throw new HttpsError('not-found', 'No signed waiver found for this student.');
  }
  const waiver = waiverSnap.data();
  const path = docType === 'liability' ? waiver.liabilityWaiverPdfPath : waiver.photoConsentPdfPath;
  if (!path) {
    throw new HttpsError('not-found', 'This document has not been signed yet.');
  }

  const [url] = await getStorage().bucket().file(path).getSignedUrl({
    action: 'read',
    expires: Date.now() + 10 * 60 * 1000
  });

  return { url };
});

// Owner/staff-gated. studentWaivers is Cloud-Functions-only, so this is the
// only way the AdminPanel's Students tab can show a photo/video-consent
// badge — hasSignedWaiver itself is a plain, non-sensitive field already on
// the public students doc and needs no callable to read.
exports.getStudentWaiverFlags = onCall(async (request) => {
  const { studentIds } = request.data || {};
  await requireStaff(request);

  const ids = Array.isArray(studentIds) ? studentIds.map((id) => String(id || '').trim()).filter(Boolean) : [];
  if (!ids.length) {
    return { flags: {} };
  }

  const snaps = await Promise.all(ids.map((id) => getStudentWaiverRef(id).get()));
  const flags = {};
  snaps.forEach((snap, index) => {
    if (snap.exists) {
      flags[ids[index]] = { photoVideoConsent: snap.data().photoVideoConsent ?? null };
    }
  });
  return { flags };
});

// Owner-only. Same claim-then-act shape as sendWaiverEmail: the transaction
// (Firestore reads/writes only, no network call) atomically decides
// shouldNotify by checking firstSessionNotifiedAt, and the notification
// email — sent at most once per lead — is sent only after the transaction
// resolves, gated on its return value.
//
// timeoutSeconds bumped above the 60s default: this calls
// ensureFamilyPaymentMethodRequested at the tail end (best-effort, wrapped
// in try/catch — but a platform-enforced timeout kills the whole
// invocation regardless of try/catch, which would surface as a failure to
// the client even though the actual booking already succeeded).
exports.markLeadScheduled = onCall({ timeoutSeconds: 120 }, async (request) => {
  const { leadId, scheduledTutor, scheduledTutorId, scheduledAt } = request.data || {};
  await requireOwner(request);

  const trimmedLeadId = String(leadId || '').trim();
  const trimmedTutor = String(scheduledTutor || '').trim();
  const trimmedTutorId = String(scheduledTutorId || '').trim();
  const trimmedScheduledAt = String(scheduledAt || '').trim();
  if (!trimmedLeadId || !trimmedTutor || !trimmedScheduledAt) {
    throw new HttpsError('invalid-argument', 'leadId, scheduledTutor, and scheduledAt are required.');
  }
  requireLocalTime(trimmedScheduledAt, 'Session time');

  const leadRef = getLeadRef(trimmedLeadId);

  // Claim-then-act, matching confirmLeadScheduling's exact-match precondition:
  // the "Mark Scheduled" button is only ever shown for waiver_sent/tour_scheduled
  // leads, so a stale open modal (the lead independently went 'lost' or
  // 'canceled' in the meantime, e.g. via the auto-cancel sweep) must not be
  // able to silently revive it back to 'scheduled'.
  const { claimed, shouldNotify, lead } = await db.runTransaction(async (transaction) => {
    const leadSnap = await transaction.get(leadRef);
    if (!leadSnap.exists) {
      throw new HttpsError('not-found', 'Lead not found.');
    }
    const leadData = leadSnap.data();
    if (leadData.status !== 'waiver_sent' && leadData.status !== 'tour_scheduled') {
      return { claimed: false, shouldNotify: false, lead: leadData };
    }
    const updateData = {
      status: 'scheduled',
      scheduledTutor: trimmedTutor,
      scheduledTutorId: trimmedTutorId || null,
      scheduledAt: trimmedScheduledAt
    };
    const notify = !leadData.firstSessionNotifiedAt;
    if (notify) {
      updateData.firstSessionNotifiedAt = new Date().toISOString();
    }
    transaction.update(leadRef, updateData);
    return { claimed: true, shouldNotify: notify, lead: { ...leadData, ...updateData } };
  });

  if (!claimed) {
    throw new HttpsError('failed-precondition', 'This lead is no longer in a state that can be marked scheduled — it may have already been scheduled, lost, or canceled.');
  }

  if (shouldNotify) {
    // Best-effort — the lead is already committed as 'scheduled' above, so a
    // failure here (e.g. an unverified Resend sending domain) must never
    // throw and make this whole action look failed to the caller. It's
    // logged loudly instead, matching the established pattern for every
    // other post-commit notification email in this file (e.g.
    // confirmLeadScheduling's tutor email, signWaiverByToken's PDF emails).
    try {
      const settingsSnap = await getSettingsRef().get();
      const settings = settingsSnap.exists ? settingsSnap.data() : {};
      const notifyEmail = settings.leadNotifyEmail || settings.ownerEmail;
      if (notifyEmail) {
        const htmlBody = brandedEmailHtml({
          variant: 'lighter',
          bodyHtml: `
            <p>${escapeHtml(lead.studentName)} (contact: ${escapeHtml(lead.contactName)}, ${escapeHtml(lead.contactPhone)})
            has been scheduled for their first tutoring session.</p>
            <p><strong>Tutor:</strong> ${escapeHtml(trimmedTutor)}<br/>
            <strong>Time:</strong> ${escapeHtml(formatScheduledAtForEmail(trimmedScheduledAt))}</p>
            <p>This is a first-time student — give ${escapeHtml(lead.contactPhone)} a personal call.</p>
          `
        });
        await sendEmailViaResend({
          toEmail: notifyEmail,
          subject: `First session scheduled: ${lead.studentName}`,
          htmlBody
        });
      }
    } catch (error) {
      console.error(`Failed to send first-session notification email for lead ${trimmedLeadId}:`, error);
    }
  }

  await syncLeadCalendarEvent(trimmedLeadId);
  await ensureFamilyPaymentMethodRequested(lead);

  return { success: true };
});

// Owner-only. Used by the "pick a tutor slot while composing the lead, then
// confirm with the tutor by phone" flow — distinct from markLeadScheduled
// above (which stays exactly as-is for the separate, already-shipped
// standalone Mark Scheduled modal). Claim-then-act: the transaction below
// contains only Firestore reads/writes, claiming the transition ONLY from
// an exact-match source status ('new' or 'waiver_sent') — matching
// sendWaiverEmail's exact-match claim shape, not a weaker "not already
// scheduled" check, so a stale-open confirm modal can't revive a lead that
// independently became 'lost' or 'canceled' in the meantime.
//
// The two emails after the transaction are handled with genuinely
// different failure semantics, not a shared catch block: the client email
// is the primary outcome (the family needs to know they're booked) — if it
// throws, this function throws too, surfacing a real error since the lead
// is now 'scheduled' with nobody told. The tutor email is best-effort —
// its own try/catch never lets a tutor-side failure look like the whole
// action failed, since the family has already been told and there's
// nothing to "roll back". The response's tutorNotified flag tells the
// caller which happened, so this failure mode is never silent.
// Same timeoutSeconds reasoning as markLeadScheduled above — this also
// calls ensureFamilyPaymentMethodRequested at the tail end.
exports.confirmLeadScheduling = onCall({ timeoutSeconds: 120 }, async (request) => {
  const { leadId, scheduledTutor, scheduledTutorId, scheduledTutorEmail, scheduledAt } = request.data || {};
  await requireOwner(request);

  const trimmedLeadId = String(leadId || '').trim();
  const trimmedTutor = String(scheduledTutor || '').trim();
  const trimmedTutorId = String(scheduledTutorId || '').trim();
  const trimmedScheduledAt = String(scheduledAt || '').trim();
  const trimmedTutorEmail = String(scheduledTutorEmail || '').trim();
  if (!trimmedLeadId || !trimmedTutor || !trimmedScheduledAt) {
    throw new HttpsError('invalid-argument', 'leadId, scheduledTutor, and scheduledAt are required.');
  }
  requireLocalTime(trimmedScheduledAt, 'Session time');

  const leadRef = getLeadRef(trimmedLeadId);
  const now = new Date().toISOString();

  const { claimed, lead, signingToken } = await db.runTransaction(async (transaction) => {
    const leadSnap = await transaction.get(leadRef);
    if (!leadSnap.exists) {
      throw new HttpsError('not-found', 'Lead not found.');
    }
    const leadData = leadSnap.data();
    // Retry path: a previous call already committed the 'scheduled' status
    // for this exact tutor/time but never got as far as recording that the
    // client confirmation email went out (network drop, Resend outage, or
    // any error thrown after the transaction below but before
    // confirmationEmailSentAt got set). Without this branch, retrying after
    // such a failure hits the "no longer in a state that can be confirmed"
    // error below even though the family may never have actually been
    // notified — the owner would have no clean way to get that email sent.
    // An unsigned lead confirmed without a live signing link (e.g. straight
    // from 'new' after the waiver email failed) would otherwise have no way
    // to sign before sendConfirmedSessionEscalation cancels the session —
    // mint one here and put it in the confirmation email.
    const hasLiveToken = Boolean(leadData.waiverSignToken)
      && Boolean(leadData.waiverSignTokenExpiresAt)
      && DateTime.fromISO(leadData.waiverSignTokenExpiresAt) > DateTime.utc();
    const signingToken = leadData.waiverSigned
      ? null
      : (hasLiveToken ? leadData.waiverSignToken : crypto.randomUUID());
    const tokenUpdate = signingToken && !hasLiveToken
      ? {
        waiverSignToken: signingToken,
        waiverSignTokenExpiresAt: DateTime.utc().plus({ days: WAIVER_SIGN_TOKEN_TTL_DAYS }).toISO()
      }
      : {};
    if (
      leadData.status === 'scheduled'
      && !leadData.confirmationEmailSentAt
      && leadData.scheduledAt === trimmedScheduledAt
      && (leadData.scheduledTutorId || null) === (trimmedTutorId || null)
    ) {
      if (Object.keys(tokenUpdate).length) transaction.update(leadRef, tokenUpdate);
      return { claimed: true, resending: true, lead: leadData, signingToken };
    }
    if (leadData.status !== 'new' && leadData.status !== 'waiver_sent') {
      return { claimed: false, resending: false, lead: leadData, signingToken: null };
    }
    transaction.update(leadRef, {
      status: 'scheduled',
      scheduledTutor: trimmedTutor,
      scheduledTutorId: trimmedTutorId || null,
      scheduledTutorEmail: trimmedTutorEmail || null,
      scheduledAt: trimmedScheduledAt,
      confirmedAt: now,
      cancelReminderSentAt: null,
      confirmationEmailSentAt: null,
      ...tokenUpdate
    });
    return { claimed: true, resending: false, lead: leadData, signingToken };
  });

  if (!claimed) {
    throw new HttpsError('failed-precondition', 'This lead is no longer in a state that can be confirmed — it may have already been scheduled, lost, or canceled.');
  }

  // Before the emails: the lead is booked even if they fail.
  await syncLeadCalendarEvent(trimmedLeadId);

  const displayScheduledAt = escapeHtml(formatScheduledAtForEmail(trimmedScheduledAt));
  const timeChanged = trimmedScheduledAt !== (lead.tentativeAt || '');
  const tutorChanged = trimmedTutor !== (lead.tentativeTutor || '');
  const changedNotice = (timeChanged || tutorChanged)
    ? `<p style="color:${colors.warning}; font-weight:600;">This is a different ${tutorChanged ? 'tutor and/or time' : 'time'} than originally discussed —
       your session is now with <strong>${escapeHtml(trimmedTutor)}</strong> at <strong>${displayScheduledAt}</strong>.
       If this doesn't work, please call the office and we'll find a new time.</p>`
    : '';

  const clientHtmlBody = brandedEmailHtml({
    bodyHtml: `
      <p>Hi ${escapeHtml(lead.contactName)},</p>
      <p>${escapeHtml(lead.studentName)} is booked for tutoring with <strong>${escapeHtml(trimmedTutor)}</strong>
      at <strong>${displayScheduledAt}</strong>.</p>
      ${changedNotice}
      <p>This is contingent on completing your waiver/enrollment paperwork within 24 hours of this email —
      if you haven't already, please ${signingToken ? 'use the secure link below' : 'reply or call us back'} to get that done.</p>
    `,
    ...(signingToken
      ? { ctaText: 'Complete Your Waiver', ctaUrl: `${KIOSK_URL}/sign-waiver?token=${signingToken}` }
      : {})
  });

  // Primary outcome — if this fails, the function throws and the owner
  // sees a real error, since the lead is now scheduled with nobody told.
  await sendEmailViaResend({
    toEmail: lead.contactEmail,
    subject: `You're booked: ${lead.studentName} with ${trimmedTutor}`,
    htmlBody: clientHtmlBody,
    verifyDelivery: true
  });
  // Recorded so a subsequent call (the retry branch above) can tell this
  // email already went out and skip re-sending it, rather than the only
  // record of success being "the function didn't throw" to a caller who
  // may never have seen that response (tab closed, connection dropped
  // right after Resend accepted it).
  await leadRef.update({ confirmationEmailSentAt: new Date().toISOString() }).catch((updateError) => {
    console.error(`Failed to record confirmation email send timestamp for lead ${trimmedLeadId}:`, updateError);
  });

  let tutorNotified = false;
  if (trimmedTutorEmail) {
    try {
      const tutorHtmlBody = brandedEmailHtml({
        variant: 'lighter',
        bodyHtml: `
          <p>You're confirmed for a tutoring session with ${escapeHtml(lead.studentName)}
          at <strong>${displayScheduledAt}</strong>.</p>
          <p>Subject: ${escapeHtml(lead.subject || 'Not specified')}</p>
        `
      });
      await sendEmailViaResend({
        toEmail: trimmedTutorEmail,
        subject: `Session confirmed: ${lead.studentName}`,
        htmlBody: tutorHtmlBody,
        verifyDelivery: true
      });
      tutorNotified = true;
    } catch (error) {
      // Best-effort — the family has already been told and the lead is
      // already scheduled, so a tutor-email failure isn't a failure of
      // this action, just something the caller needs to know about.
      console.error(`Failed to send tutor confirmation email for lead ${trimmedLeadId}:`, error);
    }
  }

  await ensureFamilyPaymentMethodRequested(lead);

  return { success: true, tutorNotified };
});

// Owner-only. No email side effect, so a plain update is fine — no
// transaction needed.
exports.markLeadTourScheduled = onCall(async (request) => {
  const { leadId, tourAt } = request.data || {};
  await requireOwner(request);

  const trimmedLeadId = String(leadId || '').trim();
  const trimmedTourAt = String(tourAt || '').trim();
  if (!trimmedLeadId || !trimmedTourAt) {
    throw new HttpsError('invalid-argument', 'leadId and tourAt are required.');
  }
  requireLocalTime(trimmedTourAt, 'Tour time');

  const leadRef = getLeadRef(trimmedLeadId);

  // Claim-then-act — "Schedule Tour" is only ever shown for 'new' leads, so a
  // stale open modal must not be able to revive a lead that independently
  // went 'lost'/'canceled'/'scheduled' in the meantime, same reasoning as
  // markLeadScheduled's precondition above.
  const claimed = await db.runTransaction(async (transaction) => {
    const leadSnap = await transaction.get(leadRef);
    if (!leadSnap.exists) {
      throw new HttpsError('not-found', 'Lead not found.');
    }
    if (leadSnap.data().status !== 'new') {
      return false;
    }
    transaction.update(leadRef, { status: 'tour_scheduled', tourAt: trimmedTourAt });
    return true;
  });

  if (!claimed) {
    throw new HttpsError('failed-precondition', 'This lead is no longer in a state that can have a tour scheduled — it may have already moved forward, been lost, or been canceled.');
  }

  await syncLeadCalendarEvent(trimmedLeadId);
  return { success: true };
});

// Owner-only. No email side effect, so a plain update is fine — no
// transaction needed.
exports.markLeadLost = onCall(async (request) => {
  const { leadId } = request.data || {};
  await requireOwner(request);

  const trimmedLeadId = String(leadId || '').trim();
  if (!trimmedLeadId) {
    throw new HttpsError('invalid-argument', 'leadId is required.');
  }

  const leadRef = getLeadRef(trimmedLeadId);
  const leadSnap = await leadRef.get();
  if (!leadSnap.exists) {
    throw new HttpsError('not-found', 'Lead not found.');
  }

  await leadRef.update({ status: 'lost', lostAt: new Date().toISOString(), lostReason: 'manual' });
  await syncLeadCalendarEvent(trimmedLeadId);
  return { success: true };
});

// Owner-only. Undoes a misclick on Mark Lost, or reopens a family that
// comes back after being marked lost. Only ever moves a lead OUT of
// 'lost' — never used to "reactivate" a scheduled/tour_scheduled/canceled
// lead, which have their own distinct semantics and their own paths back
// to 'new' if that's ever needed. Always resets to 'new', the earliest
// pipeline stage, rather than trying to guess/restore whatever stage the
// lead was in right before it was marked lost — simplest, least
// presumptuous choice, and staff can walk it forward again from there.
exports.reactivateLead = onCall(async (request) => {
  const { leadId } = request.data || {};
  await requireOwner(request);

  const trimmedLeadId = String(leadId || '').trim();
  if (!trimmedLeadId) {
    throw new HttpsError('invalid-argument', 'leadId is required.');
  }

  const leadRef = getLeadRef(trimmedLeadId);
  const leadSnap = await leadRef.get();
  if (!leadSnap.exists) {
    throw new HttpsError('not-found', 'Lead not found.');
  }
  if (leadSnap.data().status !== 'lost') {
    throw new HttpsError('failed-precondition', 'Only a lead marked lost can be reactivated.');
  }

  // The old booking's clock goes too, or the next booking is canceled by it.
  await leadRef.update({
    status: 'new', lostAt: null, lostReason: null, confirmedAt: null, cancelReminderSentAt: null, confirmationEmailSentAt: null
  });
  return { success: true };
});

// markWaiverSigned and addLeadToSystemOnly have been removed:
// markWaiverSigned was a manual honor-system toggle, fully replaced by
// signWaiverByToken actually recording a real signature. addLeadToSystemOnly
// created a linked student record for a lead that didn't have one yet —
// every lead now always gets one at creation (see findOrCreateStudentForLead
// above, called from createLead), so there's nothing left for a separate
// action to do.

// The pause on the two jobs below (AUTOMATIC_WAIVER_STEPS). While off, every
// run only notes the time. Once on, anything older than that note is from
// before or during the pause and starts over from it, so nobody is marked lost
// or canceled for the time the steps were off.
const waiverStepsRef = () => db.collection(SECURE_SETTINGS_COLLECTION).doc('automaticWaiverSteps');
// Tests switch the steps on themselves; the live server can't.
const waiverStepsOn = () => AUTOMATIC_WAIVER_STEPS
  || (Boolean(process.env.FIRESTORE_EMULATOR_HOST) && process.env.TEST_WAIVER_STEPS === 'on');

// null while paused. Otherwise when the last pause ended ('' if never paused).
const waiverStepsPausedUntil = async () => {
  if (waiverStepsOn()) return (await waiverStepsRef().get()).data()?.pausedUntil || '';
  await waiverStepsRef().set({ pausedUntil: DateTime.utc().toISO() });
  console.log('Automatic waiver steps are paused.');
  return null;
};

// Runs every 2 hours with no user session at all — checks leads sitting in
// 'waiver_sent' for how long it's been since the last reminder (or the
// waiver send, for the first check), and sends up to LEAD_MAX_REMINDERS
// reminder emails spaced LEAD_REMINDER_INTERVAL_HOURS apart before moving a
// still-unanswered lead to 'lost'. Same claim-then-act shape as the callables
// above: each tier's transaction (Firestore reads/writes only) re-checks
// status/reminderCount before writing, so a concurrent owner action
// (markLeadScheduled/markLeadLost) on the same lead wins the race cleanly —
// the losing side here sends no email and makes no write.
exports.sendLeadWaiverReminders = onSchedule(
  { schedule: 'every 2 hours', timeZone: 'UTC' },
  async () => {
    const pausedUntil = await waiverStepsPausedUntil();
    if (pausedUntil === null) return;
    const snap = await db.collection(LEADS_COLLECTION).where('status', '==', 'waiver_sent').get();
    if (snap.empty) {
      console.log('Lead waiver reminders: no leads awaiting a waiver.');
      return;
    }

    const nowUtc = DateTime.utc();

    for (const leadDoc of snap.docs) {
      const lead = leadDoc.data();
      if (lead.waiverSigned) continue;
      const savedCount = lead.reminderCount || 0;
      const savedIso = savedCount === 0 ? lead.waiverSentAt : lead.lastReminderAt;
      if (!savedIso) continue;
      // Someone acted on the lead, or another run got there first.
      const changedSince = (fresh) => fresh.status !== 'waiver_sent' || fresh.waiverSigned
        || (fresh.reminderCount || 0) !== savedCount || (fresh.lastReminderAt || null) !== (lead.lastReminderAt || null);
      const startsOver = savedIso < pausedUntil;
      const reminderCount = startsOver ? 0 : savedCount;
      const referenceIso = startsOver ? pausedUntil : savedIso;

      const referenceTime = DateTime.fromISO(referenceIso, { zone: 'utc' });
      const elapsedHours = nowUtc.diff(referenceTime, 'hours').hours;
      if (elapsedHours < LEAD_REMINDER_INTERVAL_HOURS) continue;

      const leadRef = leadDoc.ref;
      const now = nowUtc.toISO();

      if (reminderCount < LEAD_MAX_REMINDERS) {
        const nextReminderCount = reminderCount + 1;
        const claimed = await db.runTransaction(async (transaction) => {
          const freshSnap = await transaction.get(leadRef);
          if (!freshSnap.exists) return false;
          const freshData = freshSnap.data();
          if (changedSince(freshData)) {
            return false;
          }
          transaction.update(leadRef, { reminderCount: nextReminderCount, lastReminderAt: now });
          return true;
        });

        if (claimed) {
          const htmlBody = brandedEmailHtml({
            bodyHtml: `
              <p>Hi ${escapeHtml(lead.contactName)},</p>
              <p>This is a reminder to complete the waiver for ${escapeHtml(lead.studentName)} so we can
              save their tutoring spot. Please ${waiverLinkButton(lead).ctaUrl ? 'use the secure link below' : 'give us a call back'}.</p>
            `,
            ...waiverLinkButton(lead)
          });
          try {
            await sendEmailViaResend({
              toEmail: lead.contactEmail,
              subject: 'Reminder: please complete your waiver to save your spot',
              htmlBody
            });
          } catch (error) {
            // One lead's email failure (bad address, Resend hiccup)
            // shouldn't stop the sweep from checking the rest — but the
            // claim above already incremented reminderCount as if the
            // reminder went out. Roll it back so the next run (2 hours
            // later) retries this tier instead of silently skipping a
            // reminder the family never received, which would otherwise
            // shave a real reminder off their 72-hour window for no reason.
            console.error(`Lead waiver reminder email failed for ${leadRef.id}:`, error);
            await undoLeadClaim(leadRef, { lastReminderAt: now }, { reminderCount: savedCount, lastReminderAt: lead.lastReminderAt ?? null });
          }
        }
      } else {
        await db.runTransaction(async (transaction) => {
          const freshSnap = await transaction.get(leadRef);
          if (!freshSnap.exists) return;
          const freshData = freshSnap.data();
          if (changedSince(freshData)) {
            return;
          }
          transaction.update(leadRef, { status: 'lost', lostAt: now, lostReason: 'no_waiver_response' });
        });
      }
    }
  }
);

// A SEPARATE clock from sendLeadWaiverReminders above, for leads that have
// been tutor-confirmed (via confirmLeadScheduling) but not yet signed.
// Queries status === 'scheduled', which is mutually exclusive with
// sendLeadWaiverReminders's status === 'waiver_sent' query by construction
// (nothing in this codebase ever moves a lead's status backward from
// 'scheduled' to 'waiver_sent' or 'new') — so a single lead can never be
// processed by both functions. Cadence is simpler than the waiver-sent
// reminder's 3-tier one: 24h since confirmedAt -> one reminder; 48h since
// confirmedAt -> cancel, emailing both the client and (if on file) the
// tutor. Same claim-then-act-with-rollback-on-email-failure shape as
// sendLeadWaiverReminders.
exports.sendConfirmedSessionEscalation = onSchedule(
  { schedule: 'every 2 hours', timeZone: 'UTC' },
  async () => {
    const pausedUntil = await waiverStepsPausedUntil();
    if (pausedUntil === null) return;
    const snap = await db.collection(LEADS_COLLECTION).where('status', '==', 'scheduled').get();
    const appTimezone = await getAppTimezone();
    if (snap.empty) {
      console.log('Confirmed session escalation: no scheduled leads.');
      return;
    }

    const nowUtc = DateTime.utc();

    for (const leadDoc of snap.docs) {
      const lead = leadDoc.data();
      if (lead.waiverSigned) continue;
      if (!lead.confirmedAt) continue;

      const savedIso = lead.cancelReminderSentAt || lead.confirmedAt;
      const startsOver = savedIso < pausedUntil;
      // The session came and went during the pause: nothing left to hold.
      if (startsOver && DateTime.fromISO(lead.scheduledAt || '', { zone: appTimezone }) < nowUtc) continue;
      const reminderSentAt = startsOver ? null : lead.cancelReminderSentAt || null;
      const referenceIso = startsOver ? pausedUntil : savedIso;
      const referenceTime = DateTime.fromISO(referenceIso, { zone: 'utc' });
      const elapsedHours = nowUtc.diff(referenceTime, 'hours').hours;
      if (elapsedHours < LEAD_REMINDER_INTERVAL_HOURS) continue;

      const leadRef = leadDoc.ref;
      const now = nowUtc.toISO();

      if (!reminderSentAt) {
        const claimed = await db.runTransaction(async (transaction) => {
          const freshSnap = await transaction.get(leadRef);
          if (!freshSnap.exists) return false;
          const freshData = freshSnap.data();
          if (freshData.status !== 'scheduled' || freshData.waiverSigned || (freshData.cancelReminderSentAt || null) !== (lead.cancelReminderSentAt || null)) {
            return false;
          }
          transaction.update(leadRef, { cancelReminderSentAt: now });
          return true;
        });

        if (claimed) {
          const htmlBody = brandedEmailHtml({
            bodyHtml: `
              <p>Hi ${escapeHtml(lead.contactName)},</p>
              <p>This is a reminder to complete the waiver for ${escapeHtml(lead.studentName)}'s tutoring session
              with ${escapeHtml(lead.scheduledTutor || 'your tutor')}. If we don't hear back within 24 hours,
              we'll need to release this time slot.</p>
            `,
            ...waiverLinkButton(lead)
          });
          try {
            await sendEmailViaResend({
              toEmail: lead.contactEmail,
              subject: 'Reminder: please complete your waiver to keep your scheduled session',
              htmlBody
            });
          } catch (error) {
            console.error(`Confirmed-session reminder email failed for ${leadRef.id}:`, error);
            await undoLeadClaim(leadRef, { cancelReminderSentAt: now }, { cancelReminderSentAt: lead.cancelReminderSentAt ?? null });
          }
        }
      } else {
        const claimed = await db.runTransaction(async (transaction) => {
          const freshSnap = await transaction.get(leadRef);
          if (!freshSnap.exists) return false;
          const freshData = freshSnap.data();
          if (freshData.status !== 'scheduled' || freshData.waiverSigned || !freshData.cancelReminderSentAt) {
            return false;
          }
          transaction.update(leadRef, { status: 'canceled', canceledAt: now, cancelReason: 'no_signature_after_confirmation' });
          return true;
        });

        if (claimed) {
          const cancelHtmlBody = (recipientLabel, variant = 'full') => brandedEmailHtml({
            variant,
            bodyHtml: `
              <p>${recipientLabel}</p>
              <p>The tutoring session for ${escapeHtml(lead.studentName)} scheduled with
              ${escapeHtml(lead.scheduledTutor || 'the tutor')} at ${escapeHtml(formatScheduledAtForEmail(lead.scheduledAt))}
              has been canceled because the waiver/enrollment paperwork was never completed.</p>
            `
          });
          // The client cancellation email is the primary outcome here — if it
          // fails, roll the 'canceled' claim back to 'scheduled' (matching
          // the reminder tier's rollback-on-failure above) so the lead stays
          // in this function's query scope and gets a real retry on the next
          // run, instead of permanently sticking as "canceled" with the
          // family never actually told. The tutor email below stays
          // best-effort and does not roll back, same reasoning as
          // confirmLeadScheduling's tutorNotified handling.
          let clientNotified = true;
          try {
            await sendEmailViaResend({
              toEmail: lead.contactEmail,
              subject: `Session canceled: ${lead.studentName}`,
              htmlBody: cancelHtmlBody(`Hi ${escapeHtml(lead.contactName)},`)
            });
          } catch (error) {
            console.error(`Cancellation email to client failed for ${leadRef.id}:`, error);
            clientNotified = false;
            await undoLeadClaim(leadRef, { status: 'canceled', canceledAt: now }, {
              status: 'scheduled', canceledAt: null, cancelReason: null
            });
          }
          if (clientNotified && lead.scheduledTutorEmail) {
            try {
              await sendEmailViaResend({
                toEmail: lead.scheduledTutorEmail,
                subject: `Session canceled: ${lead.studentName}`,
                htmlBody: cancelHtmlBody('Hi,', 'lighter')
              });
            } catch (error) {
              console.error(`Cancellation email to tutor failed for ${leadRef.id}:`, error);
            }
          }
          if (clientNotified) {
            await syncLeadCalendarEvent(leadRef.id);
          }
        }
      }
    }
  }
);

// ===========================================================================
// Classes, enrollment and QuickBooks class invoicing
//
// Thin callables and jobs over: classBilling.js (pure billing math),
// classStates.js (state machines), classStore.js (transactional Firestore
// access), classBillingEngine.js (invoicing orchestration),
// quickbooksClient.js (the only QuickBooks invoice/item client) and
// classViews.js (everything returned to the client). Money is integer cents
// and only goes through money.js; the client does no money arithmetic.
// ===========================================================================

const classStore = createClassStore({ db });

const CLASS_RATE_LIMITS = {
  listOpenClasses: { windowMs: 10 * 60 * 1000, max: 60, lockoutMs: 5 * 60 * 1000 },
  registrationByIp: { windowMs: 10 * 60 * 1000, max: 5, lockoutMs: 10 * 60 * 1000 },
  registrationByEmail: { windowMs: 60 * 60 * 1000, max: 6, lockoutMs: 60 * 60 * 1000 }
};

// A plain "total calls in a window" limiter, counting successes too. The
// PIN-attempt helpers above only throttle FAILED attempts (a success refunds
// its reservation), which is no defence for a tokenless public write like
// online registration; this is the same shape as the createAccount limiter.
const consumeTotalCallsAllowance = async (baseKey, scope, { windowMs, max, lockoutMs }) => {
  if (!baseKey) return;
  const ref = db.collection(PIN_ATTEMPTS_COLLECTION).doc(sanitizeRateLimitKey(`${baseKey}:${scope}`));
  await db.runTransaction(async (transaction) => {
    const snap = await transaction.get(ref);
    const now = Date.now();
    const state = snap.exists ? snap.data() : { count: 0, windowStart: 0, lockedUntil: 0 };
    if (state.lockedUntil && state.lockedUntil > now) {
      throw new HttpsError('resource-exhausted', `Too many registrations were submitted recently. Please wait ${formatWaitDuration(state.lockedUntil - now)} and try again, or call the office.`);
    }
    const inWindow = state.windowStart && now - state.windowStart < windowMs;
    const windowStart = inWindow ? state.windowStart : now;
    const count = (inWindow ? state.count || 0 : 0) + 1;
    transaction.set(ref, { count, windowStart, lockedUntil: count >= max ? now + lockoutMs : 0, updatedAt: now });
  });
};

const classToHttpsError = (error) => {
  if (error instanceof HttpsError) return error;
  if (error instanceof StoreError) {
    const codes = {
      not_found: 'not-found',
      precondition: 'failed-precondition',
      conflict: 'failed-precondition',
      changed: 'aborted',
      invalid: 'invalid-argument'
    };
    return new HttpsError(codes[error.code] || 'internal', error.message);
  }
  if (error instanceof money.MoneyError) return new HttpsError('invalid-argument', error.message);
  if (error instanceof QuickbooksError) {
    if (error.kind === 'transient') return new HttpsError('unavailable', 'QuickBooks is not responding right now. Please try again in a few minutes.');
    if (error.kind === 'auth') return new HttpsError('failed-precondition', 'QuickBooks needs to be reconnected in Settings.');
    return new HttpsError('failed-precondition', error.message);
  }
  if (error instanceof classStates.InvalidTransition) return new HttpsError('failed-precondition', error.message);
  return error;
};

// ---------------------------------------------------------------------------
// Students: server-side reads and writes.
//
// students/{id} used to be readable and partly writable by anyone with the
// app's public web config (this app has no Firebase Auth, so a rule cannot
// tell staff from strangers). That exposed children's names publicly and let
// an anonymous browser rename a student, and that name is copied onto
// enrollments and QuickBooks invoice lines. The collection is now
// Cloud-Functions-only in firestore.rules, and every client read and write
// goes through these callables.
//
// - Any signed-in staff member (session or PIN) can list active students and
//   add a student, exactly as the kiosk always allowed.
// - Listing archived students, renaming, archiving and reactivating are
//   owner-only, matching the Admin panel where those controls live.
// - Only the fields the app shows are ever returned (no dob or lead data).
// ---------------------------------------------------------------------------

const MAX_STUDENT_NAME_PART_LENGTH = 60;
const PUBLIC_STUDENT_FIELDS = ['name', 'firstName', 'lastName', 'isActive', 'hasSignedWaiver', 'createdAt'];

const toStudentSummary = (docSnap) => {
  const data = docSnap.data() || {};
  const summary = { id: docSnap.id };
  for (const field of PUBLIC_STUDENT_FIELDS) {
    if (data[field] !== undefined) summary[field] = data[field];
  }
  summary.hasSignedWaiver = Boolean(data.hasSignedWaiver);
  return summary;
};

const normalizeStudentNameForCompare = (name) => String(name || '').trim().toLowerCase().replace(/\s+/g, ' ');

// Trims, bounds and checks one part of a student's name. Control characters
// and "/" are refused (the name becomes part of the doc id and invoice text).
const cleanStudentNamePart = (value, label) => {
  if (typeof value !== 'string') {
    throw new HttpsError('invalid-argument', `${label} is required.`);
  }
  // Control characters (newlines, tabs, ...) are checked before spaces are
  // collapsed, so a line break can't sneak through as a plain space.
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f]/.test(value.trim())) {
    throw new HttpsError('invalid-argument', `${label} contains characters that aren't allowed.`);
  }
  const trimmed = value.trim().replace(/ +/g, ' ');
  if (!trimmed) {
    throw new HttpsError('invalid-argument', `${label} is required.`);
  }
  if (trimmed.length > MAX_STUDENT_NAME_PART_LENGTH) {
    throw new HttpsError('invalid-argument', `${label} must be ${MAX_STUDENT_NAME_PART_LENGTH} characters or fewer.`);
  }
  if (trimmed.includes('/')) {
    throw new HttpsError('invalid-argument', 'Student name cannot contain "/".');
  }
  return trimmed;
};

const requireStudentId = (studentId) => {
  const id = typeof studentId === 'string' ? studentId.trim() : '';
  if (!id || id.length > 200 || id.includes('/') || id === '.' || id === '..' || /^__.*__$/.test(id)) {
    throw new HttpsError('invalid-argument', 'A valid studentId is required.');
  }
  return id;
};

exports.listStudents = onCall(async (request) => {
  const includeArchived = request.data?.includeArchived === true;
  if (includeArchived) {
    await requireOwner(request);
  } else {
    await requireStaff(request);
  }

  // Single-field query + in-memory sort, matching this file's habit of
  // avoiding composite indexes.
  const query = includeArchived
    ? db.collection(STUDENTS_COLLECTION)
    : db.collection(STUDENTS_COLLECTION).where('isActive', '==', true);
  const snap = await query.get();
  const students = snap.docs
    .map(toStudentSummary)
    .sort((a, b) => String(a.name || '').localeCompare(String(b.name || '')));
  return { students };
});

// Two active students with one name can't be told apart when a tutor clocks
// in, so the hours go on the wrong family's bill. Adding checked only the
// student first filed under that name, and renaming checked nothing.
const assertStudentNameIsFree = async (transaction, name, exceptId = null) => {
  if ((await activeStudentsNamed(name, transaction)).some(({ ref }) => ref.id !== exceptId)) {
    throw new HttpsError('already-exists', 'Student with this name already exists');
  }
};

exports.addStudent = onCall(async (request) => {
  const caller = await requireStaff(request);
  const firstName = cleanStudentNamePart(request.data?.firstName, 'First name');
  const lastName = cleanStudentNamePart(request.data?.lastName, 'Last name');
  const fullName = `${firstName} ${lastName}`;

  let baseSlug = fullName.toLowerCase().replace(/\s+/g, '-');
  if (/^__.*__$/.test(baseSlug) || baseSlug === '.' || baseSlug === '..') {
    baseSlug = `student-${baseSlug.replace(/^[_.]+|[_.]+$/g, '') || 'x'}`;
  }

  const student = {
    name: fullName,
    firstName,
    lastName,
    addedBy: caller.id,
    isActive: true,
    createdAt: new Date().toISOString()
  };

  // Same slug scheme and rules as the old client-side addStudent: a slug
  // held by an archived student, or by a since-renamed active one, belongs
  // to a different record (its own waiver, DOB and time entries), so it is
  // never overwritten; the next suffix is tried instead.
  const docId = await db.runTransaction(async (transaction) => {
    await assertStudentNameIsFree(transaction, fullName);
    for (let suffix = 0; suffix < MAX_STUDENT_SLUG_ATTEMPTS; suffix += 1) {
      const candidateId = suffix === 0 ? baseSlug : `${baseSlug}-${suffix + 1}`;
      const candidateRef = db.collection(STUDENTS_COLLECTION).doc(candidateId);
      const candidateSnap = await transaction.get(candidateRef);
      if (!candidateSnap.exists) {
        transaction.set(candidateRef, student);
        return candidateId;
      }
    }
    throw new HttpsError('resource-exhausted', 'Could not find an available student record slot');
  });

  return { id: docId, ...student, hasSignedWaiver: false };
});

const updateExistingStudent = async (studentId, patch, check = async () => {}) => {
  const ref = db.collection(STUDENTS_COLLECTION).doc(studentId);
  await db.runTransaction(async (transaction) => {
    const snap = await transaction.get(ref);
    if (!snap.exists) {
      throw new HttpsError('not-found', 'Student not found.');
    }
    await check(transaction, snap.data());
    transaction.update(ref, patch);
  });
  return toStudentSummary(await ref.get());
};

// Only the display name changes. The doc id (from the original name) stays,
// and past time entries keep their own stored studentName.
exports.renameStudent = onCall(async (request) => {
  await requireOwner(request);
  const studentId = requireStudentId(request.data?.studentId);
  const firstName = cleanStudentNamePart(request.data?.firstName, 'First name');
  const lastName = cleanStudentNamePart(request.data?.lastName, 'Last name');
  const name = `${firstName} ${lastName}`;
  // An archived student isn't offered to tutors, and fixing only the
  // capitals of a name is always fine.
  return updateExistingStudent(studentId, { name, firstName, lastName }, async (transaction, student) => {
    const same = normalizeStudentNameForCompare(student.name) === normalizeStudentNameForCompare(name);
    if (student.isActive && !same) await assertStudentNameIsFree(transaction, name, studentId);
  });
});

exports.archiveStudent = onCall(async (request) => {
  await requireOwner(request);
  return updateExistingStudent(requireStudentId(request.data?.studentId), { isActive: false });
});

exports.reactivateStudent = onCall(async (request) => {
  await requireOwner(request);
  const studentId = requireStudentId(request.data?.studentId);
  return updateExistingStudent(studentId, { isActive: true }, async (transaction, student) => {
    if (!student.isActive) await assertStudentNameIsFree(transaction, student.name, studentId);
  });
});

// ---------------------------------------------------------------------------
// Parent logins (groundwork for the parent portal; nothing parent-facing
// uses this yet).
//
// Parents sign in with Firebase Authentication (email link), which is
// separate from staff PIN sessions. A parent is matched to exactly one
// family by their VERIFIED sign-in email, never by an id the browser sends:
//   - the family's own email (families/{email}, the existing primary key), or
//   - an extra parent email an owner added to that family (a family can
//     have more than one parent login), kept in parentLogins/{email} so the
//     lookup is one read and an email can never belong to two families.
// Unknown emails get no access ("call the office"), so only families Jackie
// already has on file can get in.
// ---------------------------------------------------------------------------

const PARENT_LOGINS_COLLECTION = 'parentLogins';
const MAX_EXTRA_PARENT_EMAILS = 3;
const NO_FAMILY_MESSAGE = 'We could not find a family for this email. Please call the office.';
const { PASSWORD_NOT_ALLOWED_MESSAGE, isEmailLinkSignInEvent } = require('./parentAuthPolicy');
const assertEmailLinkSignIn = (event) => {
  if (!isEmailLinkSignInEvent(event)) throw new HttpsError('permission-denied', PASSWORD_NOT_ALLOWED_MESSAGE);
};

// Resolves the signed-in parent to their family, or throws. Every future
// parent callable must start with this and scope every read to the
// familyEmail it returns.
const getAuthorizedParent = async (request) => {
  const token = request?.auth?.token;
  if (!request?.auth?.uid || !token) {
    throw new HttpsError('unauthenticated', 'Please sign in.');
  }
  const email = cleanEmail(token.email);
  if (!email || token.email_verified !== true || !isEmail(email)) {
    throw new HttpsError('permission-denied', 'Please sign in with the link we emailed you.');
  }

  // Email link only: parents never get a password. The portal has no
  // password option, and an account that somehow has one set (made through
  // the raw Auth API) is refused here. See also the optional
  // parentEmailLinkOnly* blocking functions below.
  let userRecord;
  try {
    userRecord = await getAdminAuth().getUser(request.auth.uid);
  } catch (error) {
    console.error('Parent sign-in check failed:', error);
    throw new HttpsError('unavailable', 'Sign-in could not be checked. Please try again.');
  }
  if (userRecord.disabled || userRecord.passwordHash) {
    throw new HttpsError('permission-denied', PASSWORD_NOT_ALLOWED_MESSAGE);
  }

  const loginSnap = await getParentLoginRef(email).get();
  const familyEmail = loginSnap.exists ? cleanEmail(loginSnap.data().familyEmail) : email;
  const familySnap = await getFamilyRef(familyEmail).get();
  if (!familySnap.exists) {
    throw new HttpsError('permission-denied', NO_FAMILY_MESSAGE);
  }
  // An extra login only counts while the family still lists it (an owner
  // removing a parent takes effect even if the index write lagged).
  if (loginSnap.exists && !(familySnap.data().extraParentEmails || []).includes(email)) {
    throw new HttpsError('permission-denied', NO_FAMILY_MESSAGE);
  }
  return { uid: request.auth.uid, email, familyEmail, isPrimary: email === familyEmail };
};

// Optional hard block on any non-email-link sign-in (password, Google,
// phone, anonymous) for the whole Firebase project. Staff never use
// Firebase Auth, so this only affects parents. Blocking functions need the
// project upgraded to Firebase Authentication with Identity Platform, and
// deploying them without that fails, so they are only exported when
// functions/.env sets ENABLE_PARENT_AUTH_BLOCKING=true.
if (process.env.ENABLE_PARENT_AUTH_BLOCKING === 'true') {
  const identity = require('firebase-functions/v2/identity');
  exports.parentEmailLinkOnlyBeforeCreate = identity.beforeUserCreated((event) => assertEmailLinkSignIn(event));
  exports.parentEmailLinkOnlyBeforeSignIn = identity.beforeUserSignedIn((event) => assertEmailLinkSignIn(event));
}

// Lets the portal confirm a sign-in worked. Returns no family data.
exports.getParentAccess = onCall(async (request) => {
  const parent = await getAuthorizedParent(request);
  return { linked: true, signedInAs: parent.email, isPrimary: parent.isPrimary };
});

const requireFamilyEmailArg = (value) => {
  const email = cleanEmail(typeof value === 'string' ? value : '');
  if (!email || !isEmail(email)) {
    throw new HttpsError('invalid-argument', 'A valid family email is required.');
  }
  return email;
};

exports.listFamilyParentEmails = onCall(async (request) => {
  const { familyEmail } = request.data || {};
  await requireOwner(request);
  const email = requireFamilyEmailArg(familyEmail);
  const snap = await getFamilyRef(email).get();
  if (!snap.exists) throw new HttpsError('not-found', 'Family not found.');
  return { familyEmail: email, extraParentEmails: snap.data().extraParentEmails || [] };
});

// Owner-only: replaces the list of extra parent emails for one family.
exports.setFamilyParentEmails = onCall(async (request) => {
  const { familyEmail, parentEmails } = request.data || {};
  const owner = await requireOwner(request);
  const primary = requireFamilyEmailArg(familyEmail);
  if (!Array.isArray(parentEmails)) {
    throw new HttpsError('invalid-argument', 'parentEmails must be a list.');
  }
  const wanted = [];
  for (const raw of parentEmails) {
    if (typeof raw !== 'string') throw new HttpsError('invalid-argument', 'Each parent email must be text.');
    const email = cleanEmail(raw);
    if (!email) continue;
    if (!isEmail(email)) throw new HttpsError('invalid-argument', `${raw.trim()} does not look like a valid email address.`);
    if (email === primary) continue; // the family email already signs in
    if (!wanted.includes(email)) wanted.push(email);
  }
  if (wanted.length > MAX_EXTRA_PARENT_EMAILS) {
    throw new HttpsError('invalid-argument', `A family can have at most ${MAX_EXTRA_PARENT_EMAILS} extra parent emails.`);
  }

  const familyRef = getFamilyRef(primary);
  return db.runTransaction(async (transaction) => {
    const familySnap = await transaction.get(familyRef);
    if (!familySnap.exists) throw new HttpsError('not-found', 'Family not found.');
    const current = familySnap.data().extraParentEmails || [];

    // All reads before any writes.
    const checks = await Promise.all(wanted.map(async (email) => {
      const [loginSnap, otherFamilySnap] = await Promise.all([
        transaction.get(getParentLoginRef(email)),
        transaction.get(getFamilyRef(email))
      ]);
      return { email, loginSnap, otherFamilySnap };
    }));
    for (const { email, loginSnap, otherFamilySnap } of checks) {
      if (loginSnap.exists && cleanEmail(loginSnap.data().familyEmail) !== primary) {
        throw new HttpsError('already-exists', `${email} is already a parent login for another family.`);
      }
      // A different family's own email would be ambiguous to sign in with.
      if (otherFamilySnap.exists) {
        throw new HttpsError('already-exists', `${email} is already the main email of another family.`);
      }
    }

    const now = new Date().toISOString();
    current.filter((email) => !wanted.includes(email)).forEach((email) => {
      transaction.delete(getParentLoginRef(email));
    });
    wanted.forEach((email) => {
      transaction.set(getParentLoginRef(email), { familyEmail: primary, addedBy: owner.id, updatedAt: now });
    });
    transaction.set(familyRef, { extraParentEmails: wanted, parentEmailsUpdatedAt: now }, { merge: true });
    return { familyEmail: primary, extraParentEmails: wanted };
  });
});

// ---------------------------------------------------------------------------
// One-time QuickBooks import (owner only). Brings existing QuickBooks
// customers in as families (with any extra emails as parent logins) and
// their open invoices in as sent kiosk invoices, so the parent portal has
// something to show before the kiosk ever billed them. Read only on the
// QuickBooks side; safe to run again (nothing already imported is touched).
// Preview first: the screen shows exactly what an import would do.
// ---------------------------------------------------------------------------

const { createQuickbooksImporter } = require('./quickbooksImport');

const buildQuickbooksImporter = () => {
  const quickbooks = createQuickbooksInvoiceClient({
    getAccessToken: getValidQuickbooksAccessToken,
    baseUrl: getQuickbooksApiBaseUrl()
  });
  return createQuickbooksImporter({
    db,
    quickbooks,
    getRealmId: async () => (await getValidQuickbooksAccessToken()).realmId,
    appendAudit: (event) => classStore.appendAuditEvent(event),
    log: (...args) => console.warn('[quickbooks import]', ...args)
  });
};

exports.previewQuickbooksImport = onCall({ timeoutSeconds: 300 }, async (request) => {
  await requireOwner(request);
  try {
    return await buildQuickbooksImporter().preview();
  } catch (error) {
    throw classToHttpsError(error);
  }
});

exports.runQuickbooksImport = onCall({ timeoutSeconds: 540 }, async (request) => {
  const owner = await requireOwner(request);
  try {
    return await buildQuickbooksImporter().run({ actorId: owner.id });
  } catch (error) {
    throw classToHttpsError(error);
  }
});

// Parent portal overview: everything the first portal page shows, for the
// signed-in parent's own family only. Every query is keyed by the
// familyEmail getAuthorizedParent resolved from the verified sign-in, never
// by anything in request.data, and every object is rebuilt from an allowlist
// so internal fields (QuickBooks ids, audit data, notes, rates, other
// families) can't leak by accident.
//
// Paying: an unpaid invoice that has been emailed carries the QuickBooks
// pay link that was saved when it was sent (payUrl). The parent pays on
// QuickBooks' own page; the existing payment sync marks it paid here.
const PARENT_VISIBLE_ENROLLMENT_STATUSES = new Set(['pending_payment', 'active', 'waitlisted']);
const PARENT_VISIBLE_INVOICE_STATUSES = new Set(['sent', 'paid']);
const PARENT_MAX_INVOICES = 24;

const toParentCardStatus = (familyData) => {
  const status = getEffectivePaymentStatus(familyData);
  if (status === 'completed') return 'on_file';
  if (status === 'sent' || status === 'attaching') return 'requested';
  return 'none';
};

exports.getParentOverview = onCall(async (request) => {
  const parent = await getAuthorizedParent(request);
  const { familyEmail } = parent;

  const [familySnap, knownStudents, enrollmentsSnap, invoicesSnap] = await Promise.all([
    getFamilyRef(familyEmail).get(),
    getKnownStudentsForEmail(familyEmail),
    db.collection('enrollments').where('familyEmail', '==', familyEmail).limit(200).get(),
    db.collection('invoices').where('familyEmail', '==', familyEmail).limit(500).get()
  ]);
  const familyData = familySnap.exists ? familySnap.data() : {};

  const enrollments = enrollmentsSnap.docs
    .map((docSnap) => ({ id: docSnap.id, ...docSnap.data() }))
    .filter((enrollment) => cleanEmail(enrollment.familyEmail) === familyEmail)
    .filter((enrollment) => PARENT_VISIBLE_ENROLLMENT_STATUSES.has(enrollment.status));

  // Kids: those already known for this family, plus any enrolled under it.
  const studentIds = new Set(knownStudents.map((student) => student.id));
  enrollments.forEach((enrollment) => { if (enrollment.studentId) studentIds.add(enrollment.studentId); });
  const classIds = Array.from(new Set(enrollments.map((enrollment) => enrollment.classId).filter(Boolean)));

  const [studentSnaps, classSnaps] = await Promise.all([
    Promise.all(Array.from(studentIds).slice(0, 50).map((id) => db.collection(STUDENTS_COLLECTION).doc(id).get())),
    Promise.all(classIds.slice(0, 100).map((id) => db.collection('classes').doc(id).get()))
  ]);
  const classesById = new Map(classSnaps.filter((snap) => snap.exists).map((snap) => [snap.id, snap.data()]));

  const children = studentSnaps
    .filter((snap) => snap.exists && snap.data().isActive !== false && snap.data().name)
    .map((snap) => ({
      id: snap.id,
      name: snap.data().name,
      waiverSigned: Boolean(snap.data().hasSignedWaiver),
      classes: enrollments
        .filter((enrollment) => enrollment.studentId === snap.id && classesById.has(enrollment.classId))
        .map((enrollment) => {
          const cls = classesById.get(enrollment.classId);
          return {
            name: cls.name || '',
            schedule: cls.schedule
              ? { weekdays: cls.schedule.weekdays || [], startTime: cls.schedule.startTime || null, endTime: cls.schedule.endTime || null }
              : null,
            startDate: enrollment.startDate || cls.startDate || null,
            endDate: cls.endDate || null,
            status: enrollment.status
          };
        })
    }))
    .sort((a, b) => a.name.localeCompare(b.name));

  const newestFirst = (a, b) => String(b.sentAt || b.createdAt || '').localeCompare(String(a.sentAt || a.createdAt || ''));
  const visibleInvoices = invoicesSnap.docs
    .map((docSnap) => ({ id: docSnap.id, ...docSnap.data() }))
    .filter((invoice) => cleanEmail(invoice.familyEmail) === familyEmail)
    .filter((invoice) => PARENT_VISIBLE_INVOICE_STATUSES.has(invoice.status))
    // A fee staff waived may still be open in QuickBooks until they void it
    // there. The family does not owe it, so never ask them to pay it.
    .filter((invoice) => !(invoice.feeWaived && invoice.status === 'sent'))
    .sort(newestFirst);
  // The cap only ever trims paid history: everything still owed is shown, or
  // the balance due would be too low.
  const unpaidInvoices = visibleInvoices.filter((invoice) => invoice.status === 'sent');
  const paidInvoices = visibleInvoices.filter((invoice) => invoice.status === 'paid');
  const invoices = unpaidInvoices
    .concat(paidInvoices.slice(0, Math.max(0, PARENT_MAX_INVOICES - unpaidInvoices.length)))
    .sort(newestFirst)
    .map((invoice) => {
      const lines = (Array.isArray(invoice.lines) ? invoice.lines : []).map((line) => ({
        description: String(line.description || ''),
        amountCents: Number.isInteger(line.amountCents) ? line.amountCents : 0
      }));
      const unpaid = invoice.status === 'sent';
      // QuickBooks is what the parent actually pays, so its figures win once
      // we have read them. Without them, the invoice owes its own total.
      const linesTotal = money.sumCents(lines.map((line) => line.amountCents));
      const isCents = (value) => Number.isSafeInteger(value) && value >= 0;
      const totalCents = isCents(invoice.quickbooksTotalCents) && invoice.quickbooksTotalCents > 0
        ? invoice.quickbooksTotalCents
        : linesTotal;
      if (totalCents !== linesTotal) {
        lines.push({ description: 'Adjustment', amountCents: totalCents - linesTotal });
      }
      const knownBalance = [invoice.quickbooksBalanceCents, invoice.importedBalanceCents].find(isCents);
      const balanceCents = unpaid ? Math.min(knownBalance ?? totalCents, totalCents) : 0;
      const payUrl = unpaid && typeof invoice.payUrl === 'string' && /^https:\/\//.test(invoice.payUrl) ? invoice.payUrl : null;
      return {
        id: invoice.id,
        number: invoice.quickbooksDocNumber || null,
        kind: invoice.kind === 'registration' ? 'registration' : 'tuition',
        status: unpaid ? 'unpaid' : 'paid',
        totalCents,
        balanceCents,
        sentAt: invoice.sentAt || null,
        paidAt: invoice.paidAt || null,
        lines,
        payUrl
      };
    });

  return {
    family: { contactName: familyData.contactName || null, signedInAs: parent.email },
    children,
    invoices,
    card: { status: toParentCardStatus(familyData) },
    office: { phone: OFFICE.phone }
  };
});

// The family's calendar for a date range (at most PARENT_CALENDAR_MAX_DAYS):
// each kid's class meetings from their active enrollments, "no class" days
// the office cancelled, and only the Kairos events the owner marked
// "Show to parents". Staff-only events, tours and lead sessions never appear.
const PARENT_CALENDAR_MAX_DAYS = 62;
const PARENT_CALENDAR_MAX_ITEMS = 400;

exports.getParentCalendar = onCall(async (request) => {
  const parent = await getAuthorizedParent(request);
  const { familyEmail } = parent;
  const { start, end } = request.data || {};
  if (!classBilling.isDateString(start) || !classBilling.isDateString(end) || end < start) {
    throw new HttpsError('invalid-argument', 'start and end must be dates (YYYY-MM-DD), with end on or after start.');
  }
  const timezone = await getAppTimezone();
  const rangeStart = DateTime.fromISO(start, { zone: timezone }).startOf('day');
  const rangeEnd = DateTime.fromISO(end, { zone: timezone }).endOf('day');
  if (rangeEnd.diff(rangeStart, 'days').days > PARENT_CALENDAR_MAX_DAYS) {
    throw new HttpsError('invalid-argument', `Ask for at most ${PARENT_CALENDAR_MAX_DAYS} days at a time.`);
  }

  const [enrollmentsSnap, eventsSnap] = await Promise.all([
    db.collection('enrollments').where('familyEmail', '==', familyEmail).limit(200).get(),
    db.collection(CALENDAR_EVENTS_COLLECTION)
      .where('start', '>=', rangeStart.toUTC().toISO())
      .where('start', '<=', rangeEnd.toUTC().toISO())
      .get()
  ]);

  const enrollments = enrollmentsSnap.docs
    .map((docSnap) => docSnap.data())
    .filter((enrollment) => cleanEmail(enrollment.familyEmail) === familyEmail)
    .filter((enrollment) => enrollment.status === 'active' && enrollment.studentId && enrollment.classId);

  const studentIds = Array.from(new Set(enrollments.map((enrollment) => enrollment.studentId))).slice(0, 50);
  const classIds = Array.from(new Set(enrollments.map((enrollment) => enrollment.classId))).slice(0, 100);
  const [studentSnaps, classSnaps] = await Promise.all([
    Promise.all(studentIds.map((id) => db.collection(STUDENTS_COLLECTION).doc(id).get())),
    Promise.all(classIds.map((id) => db.collection('classes').doc(id).get()))
  ]);
  const studentNames = new Map(studentSnaps
    .filter((snap) => snap.exists && snap.data().isActive !== false && snap.data().name)
    .map((snap) => [snap.id, snap.data().name]));
  const classesById = new Map(classSnaps.filter((snap) => snap.exists).map((snap) => [snap.id, snap.data()]));

  const classItems = [];
  enrollments.forEach((enrollment) => {
    const cls = classesById.get(enrollment.classId);
    const childName = studentNames.get(enrollment.studentId);
    if (!cls || !childName || !cls.schedule || !classBilling.isDateString(cls.startDate) || !classBilling.isDateString(cls.endDate)) return;
    const from = enrollment.startDate && enrollment.startDate > start ? enrollment.startDate : start;
    const base = {
      title: String(cls.name || 'Class'),
      childName,
      startTime: cls.schedule.startTime || null,
      endTime: cls.schedule.endTime || null
    };
    classBilling.getScheduledSessions(cls, { start: from, end }).forEach((date) => {
      classItems.push({ kind: 'class', date, ...base });
    });
    const weekdays = new Set(cls.schedule.weekdays || []);
    (cls.cancelledDates || [])
      .filter((date) => classBilling.isDateString(date) && date >= from && date <= end && date >= cls.startDate && date <= cls.endDate)
      .filter((date) => weekdays.has(classBilling.isoWeekday(date)))
      .forEach((date) => classItems.push({ kind: 'no_class', date, ...base }));
  });

  const eventItems = eventsSnap.docs
    .map((docSnap) => docSnap.data())
    .filter((event) => event.parentVisible === true && event.type === 'freeform' && !event.isCanceled)
    .map((event) => {
      const startDt = DateTime.fromISO(event.start).setZone(timezone);
      const endDt = DateTime.fromISO(event.end).setZone(timezone);
      return {
        kind: 'event',
        date: startDt.toISODate(),
        title: String(event.title || 'Kairos event'),
        startTime: startDt.isValid ? startDt.toFormat('HH:mm') : null,
        endTime: endDt.isValid ? endDt.toFormat('HH:mm') : null
      };
    });

  const items = [...classItems, ...eventItems]
    .sort((a, b) => a.date.localeCompare(b.date) || String(a.startTime || '').localeCompare(String(b.startTime || '')) || a.title.localeCompare(b.title))
    .slice(0, PARENT_CALENDAR_MAX_ITEMS);

  return { start, end, today: DateTime.now().setZone(timezone).toISODate(), items };
});

// onCall wrapper: authenticated-owner callables share one error mapping.
const classCallable = (handler, options = {}) => onCall(options, async (request) => {
  try {
    return await handler(request);
  } catch (error) {
    throw classToHttpsError(error);
  }
});

const requireClassOwner = async (request) => {
  const owner = await requireOwner(request);
  return { owner, actor: `owner:${owner.id}` };
};

// An id the client sent that will be used as a Firestore document id: no
// slashes, no path tricks, bounded.
// A Firestore document id. Student ids are name slugs, so apostrophes,
// accents and commas are ordinary; only what Firestore itself rejects (or the
// app reserves for its composite ids) is refused.
const requiredId = (value, label) => {
  const text = String(value || '').trim();
  // eslint-disable-next-line no-control-regex
  const invalid = !text || text.length > 200 || /[/\u0000-\u001f\u007f]/.test(text)
    || text === '.' || text === '..' || /^__.*__$/.test(text)
    // Composite ids are "<classId>__<studentId>", so the parts must not hold "__".
    || ((label === 'studentId' || label === 'classId') && text.includes('__'));
  if (invalid) {
    throw new HttpsError('invalid-argument', `${label} is not valid.`);
  }
  return text;
};

const loadClassSettings = async () => {
  const snap = await getSettingsRef().get();
  const raw = snap.exists ? snap.data() : {};
  const subjects = Array.isArray(raw.tutorSubjects) && raw.tutorSubjects.length > 0 ? raw.tutorSubjects : DEFAULT_TUTOR_SUBJECTS;
  return {
    raw,
    billing: { ...classBilling.normalizeBillingSettings(raw), timezone: businessZone(raw) },
    tutorSubjects: subjects,
    quickbooksConnected: raw.hasQuickbooksConnection === true
  };
};

const getTodayStr = (timezone) => DateTime.now().setZone(timezone).toISODate();

// --- QuickBooks wiring for the billing engine -------------------------------

// The QuickBooks customer for a family — always created from OUR family
// record's name/phone, never from request data.
const ensureClassFamilyCustomer = async (email) => {
  const snap = await getFamilyRef(email).get();
  const family = snap.exists ? snap.data() : {};
  try {
    // A family with no name on file (enrolled while invoicing was off) is
    // known to QuickBooks by their email address rather than left stuck.
    return await ensureQuickbooksCustomerForFamily(
      cleanEmail(email), family.contactName || cleanEmail(email), family.contactPhone || ''
    );
  } catch (error) {
    if (error instanceof QuickbooksError) throw error;
    // Say what kind of failure this was, so the billing engine can retry an
    // outage but stop on a rejection that retrying cannot fix.
    const status = Number(error && error.status);
    if (status === 401 || status === 403) throw new QuickbooksError('auth', 'QuickBooks needs to be reconnected.', { status });
    if (status >= 400 && status < 500 && status !== 408 && status !== 429) {
      throw new QuickbooksError('validation', 'QuickBooks would not create a customer for this family — check their name and email.', { status });
    }
    const refused = error && (error.code === 'failed-precondition' || error.code === 'unauthenticated');
    throw new QuickbooksError(refused ? 'auth' : 'transient', refused
      ? 'QuickBooks needs to be reconnected.'
      : `QuickBooks could not be reached: ${error && error.message}`);
  }
};

const buildClassBillingEngine = () => {
  const quickbooks = createQuickbooksInvoiceClient({
    getAccessToken: getValidQuickbooksAccessToken,
    baseUrl: getQuickbooksApiBaseUrl()
  });

  // Item ids are cached in secureSettings; QuickBooks remains the source of
  // truth (ensureItem re-resolves by name when missing).
  // Cached per QuickBooks company: ids from a previously connected company
  // are ignored, and a stale cache can be dropped (invalidateItemIds).
  const getItemIds = async () => {
    const { realmId } = await getValidQuickbooksAccessToken();
    const secureSnap = await getSecureSettingsRef().get();
    const cached = (secureSnap.exists && secureSnap.data().quickbooksItemIds) || {};
    if (cached.realmId === realmId && cached.tuition && cached.registration) {
      return { tuition: cached.tuition, registration: cached.registration };
    }
    const itemIds = {
      tuition: await quickbooks.ensureItem('Class Tuition'),
      registration: await quickbooks.ensureItem('Registration Fee')
    };
    await getSecureSettingsRef().set({ quickbooksItemIds: { realmId, ...itemIds } }, { merge: true });
    return itemIds;
  };
  const invalidateItemIds = async () => {
    await getSecureSettingsRef().set({ quickbooksItemIds: FieldValue.delete() }, { merge: true });
  };
  // The stored QuickBooks customer id was rejected (customer deleted/merged,
  // or the app was reconnected to a different company): forget it so the
  // next attempt creates/finds the customer again.
  const invalidateCustomer = async (email) => {
    await getFamilyRef(email).set({ quickbooksCustomerId: FieldValue.delete() }, { merge: true });
    await classStore.appendAuditEvent({
      actor: 'job:billing', type: 'quickbooks_customer_reset', detail: { email: cleanEmail(email) }
    });
  };

  return createBillingEngine({
    store: classStore,
    quickbooks,
    getSettings: async () => (await loadClassSettings()).raw,
    isQuickbooksConnected: async () => (await loadClassSettings()).quickbooksConnected,
    ensureCustomer: ensureClassFamilyCustomer,
    getItemIds,
    invalidateItemIds,
    invalidateCustomer,
    getRealmId: async () => (await getValidQuickbooksAccessToken()).realmId,
    getToday: getTodayStr,
    log: (...args) => console.warn('[class-billing]', ...args)
  });
};

// Enrollment never fails because billing did: the enrollment is already
// committed, and the 15-minute queue will pick up anything this misses.
const reconcileBestEffort = async (enrollmentId, actor) => {
  try {
    await buildClassBillingEngine().reconcileEnrollmentBilling(enrollmentId, { actor });
  } catch (error) {
    console.error(`Registration fee reconciliation failed for ${enrollmentId}:`, error);
  }
};

// --- Classes -----------------------------------------------------------------

const prepareClassValue = async (input) => {
  const { tutorSubjects, billing } = await loadClassSettings();
  const result = classBilling.validateClassInput(input, {
    allowedSubjects: tutorSubjects,
    roomIds: Array.from(BOOKABLE_ROOM_IDS),
    gradeLevels: GRADE_LEVELS,
    tierIds: billing.registrationFeeTiers.map((tier) => tier.id)
  });
  if (result.errors) {
    throw new HttpsError('invalid-argument', Object.values(result.errors)[0], { fields: result.errors });
  }

  let instructorName = null;
  if (result.value.instructorId) {
    const instructorRef = /^[^/]{1,200}$/.test(result.value.instructorId) && !/^__.*__$/.test(result.value.instructorId)
      && result.value.instructorId !== '.' && result.value.instructorId !== '..'
      ? db.collection(USERS_COLLECTION).doc(result.value.instructorId)
      : null;
    const snap = instructorRef ? await instructorRef.get() : { exists: false };
    const user = snap.exists ? snap.data() : null;
    if (!user || !user.isActive || !user.isTutor) {
      throw new HttpsError('invalid-argument', 'Choose an instructor from the list.', {
        fields: { instructorId: 'Choose an instructor from the list.' }
      });
    }
    instructorName = user.name || null;
  }
  return { ...result.value, instructorName };
};

exports.getClassBillingConfig = classCallable(async (request) => {
  await requireClassOwner(request);
  const { billing, tutorSubjects, quickbooksConnected } = await loadClassSettings();
  const schoolYearLocked = await classStore.hasSchoolYearData();
  return {
    classBillingEnabled: billing.classBillingEnabled,
    quickbooksConnected,
    tiers: classViews.feeTiersView(billing.registrationFeeTiers),
    tiersConfigured: billing.tiersConfigured,
    defaultRegistrationFeeTier: billing.defaultRegistrationFeeTier,
    schoolYearStartMonth: billing.schoolYearStartMonth,
    // Once any registration fee or school-year enrollment exists the start
    // month can no longer change.
    schoolYearLocked,
    invoiceLeadDays: billing.invoiceLeadDays,
    subjects: tutorSubjects,
    gradeLevels: GRADE_LEVELS,
    roomIds: Array.from(BOOKABLE_ROOM_IDS)
  };
});

exports.listClasses = classCallable(async (request) => {
  await requireClassOwner(request);
  const classes = await classStore.listClasses();
  classes.sort((a, b) => (a.startDate === b.startDate ? a.name.localeCompare(b.name) : (a.startDate < b.startDate ? 1 : -1)));
  return { classes: classes.map(classViews.classView) };
});

exports.createClass = classCallable(async (request) => {
  const { actor } = await requireClassOwner(request);
  const value = await prepareClassValue((request.data || {}).class);
  const created = await classStore.createClass({ value, actor });
  return { class: classViews.classView(created) };
});

exports.updateClass = classCallable(async (request) => {
  const { actor } = await requireClassOwner(request);
  const classId = requiredId((request.data || {}).classId, 'classId');
  const { class: input, seen } = request.data || {};
  const value = await prepareClassValue(input);
  const updated = await classStore.updateClass({
    classId, value, actor, changedSince: (saved) => classViews.changedFormFields(seen, { id: classId, ...saved })
  });
  return { class: classViews.classView(updated) };
});

// Open / close / archive without re-validating the rest of the class, so a
// class can always be closed even if its instructor/subject/room/fee level
// has since become invalid.
exports.setClassStatus = classCallable(async (request) => {
  const { actor } = await requireClassOwner(request);
  const data = request.data || {};
  const updated = await classStore.setClassStatus({
    classId: requiredId(data.classId, 'classId'),
    status: String(data.status || ''),
    actor
  });
  return { class: classViews.classView(updated) };
});

exports.cancelClassSession = classCallable(async (request) => {
  const { actor } = await requireClassOwner(request);
  const { classId, date, cancelled } = request.data || {};
  const updated = await classStore.setSessionCancelled({
    classId: requiredId(classId, 'classId'),
    date: String(date || ''),
    cancelled: cancelled !== false,
    actor
  });
  return { class: classViews.classView(updated) };
});

// Read-only: what a class would look like (sessions, first invoice) before
// the owner saves it.
exports.previewClassBilling = classCallable(async (request) => {
  await requireClassOwner(request);
  const { billing, tutorSubjects } = await loadClassSettings();
  const result = classBilling.validateClassInput((request.data || {}).class, {
    allowedSubjects: tutorSubjects,
    roomIds: Array.from(BOOKABLE_ROOM_IDS),
    gradeLevels: GRADE_LEVELS,
    tierIds: billing.registrationFeeTiers.map((tier) => tier.id)
  });
  if (result.errors) return { valid: false, errors: result.errors };

  const cls = { ...result.value, cancelledDates: [], seatsTaken: 0 };
  const preview = classBilling.previewClassBilling(cls, { leadDays: billing.invoiceLeadDays });
  const summary = classBilling.summarizeClass(cls);
  const sessionsText = `${preview.sessionCount} ${preview.sessionCount === 1 ? 'session' : 'sessions'}`;
  const sessions = `${sessionsText} · first class ${classBilling.formatDate(preview.firstSession, 'ccc LLL d')} · last class ${classBilling.formatDate(preview.lastSession, 'ccc LLL d')}`;
  let invoice = null;
  if (preview.firstInvoice) {
    const sessionLabel = preview.firstInvoice.sessionCount === 1 ? 'session' : 'sessions';
    invoice = `First invoice: ${preview.firstInvoice.billOnLabel} for ${preview.firstInvoice.sessionCount} ${sessionLabel} — ${money.formatUsd(preview.firstInvoice.amountCents)}`;
  }
  return {
    valid: true,
    sessions,
    sentence: `${summary.pricing}. ${summary.billing}.`,
    firstInvoice: invoice
  };
});

exports.getClassesAttentionCounts = classCallable(async (request) => {
  await requireClassOwner(request);
  const [registrations, failedOrUnsent, voidedAwaitingDecision, heldFees] = await Promise.all([
    classStore.countRegistrationRequests('new'),
    classStore.countInvoicesByStatus(['failed', 'created']),
    classStore.countVoidedAwaitingDecision(),
    classStore.countHeldFeeInvoices()
  ]);
  return { registrations, invoices: failedOrUnsent + voidedAwaitingDecision + heldFees };
});

// --- Enrollment ----------------------------------------------------------------

const getActiveStudent = async (studentId) => {
  const snap = await db.collection(STUDENTS_COLLECTION).doc(requiredId(studentId, 'studentId')).get();
  if (!snap.exists || snap.data().isActive === false) {
    throw new HttpsError('not-found', 'Student not found.');
  }
  return { id: snap.id, name: snap.data().name };
};

// Students this family is already known to have: from intake leads (matched
// by contact email) and from billing-rate records (matched by parent email).
const getKnownStudentsForEmail = async (email) => {
  const typed = String(email || '').trim();
  if (!typed) return [];
  const familySnap = await getFamilyRef(await getMainFamilyEmail(typed)).get();
  const family = familySnap.exists ? familySnap.data() : {};
  // Either parent's email finds the family's students.
  const variants = Array.from(new Set(
    [typed, cleanEmail(typed)].concat(familySnap.exists ? [familySnap.id, ...(family.extraParentEmails || [])] : [])
  ));
  const [leadsSnap, ratesSnap] = await Promise.all([
    db.collection(LEADS_COLLECTION).where('contactEmail', 'in', variants).limit(50).get(),
    db.collection(CUSTOMER_RATES_COLLECTION).where('parentEmail', 'in', variants).limit(50).get()
  ]);
  const ids = new Set([
    // Students staff have enrolled for this family directly.
    ...(Array.isArray(family.knownStudentIds) ? family.knownStudentIds.slice(0, 50) : []),
    ...leadsSnap.docs.map((doc) => doc.data().linkedStudentId).filter(Boolean),
    ...ratesSnap.docs.map((doc) => doc.id)
  ]);
  // Leads and rates keep the name from when they were made, so the name (and
  // whether they still come) is always read from the student.
  const students = await Promise.all(Array.from(ids).map((id) => db.collection(STUDENTS_COLLECTION).doc(id).get()));
  return students
    .filter((doc) => doc.exists && doc.data().isActive !== false && doc.data().name)
    .map((doc) => ({ id: doc.id, name: doc.data().name }));
};

exports.getEnrollmentFamilySuggestions = classCallable(async (request) => {
  await requireClassOwner(request);
  const studentId = requiredId((request.data || {}).studentId, 'studentId');
  const suggestions = new Map();
  const [leadsSnap, rateSnap] = await Promise.all([
    db.collection(LEADS_COLLECTION).where('linkedStudentId', '==', studentId).limit(20).get(),
    db.collection(CUSTOMER_RATES_COLLECTION).doc(studentId).get()
  ]);
  leadsSnap.forEach((doc) => {
    const lead = doc.data();
    const email = cleanEmail(lead.contactEmail);
    if (email && !suggestions.has(email)) {
      suggestions.set(email, { email, contactName: lead.contactName || '', source: 'intake' });
    }
  });
  if (rateSnap.exists && rateSnap.data().parentEmail) {
    const email = cleanEmail(rateSnap.data().parentEmail);
    if (!suggestions.has(email)) suggestions.set(email, { email, contactName: '', source: 'billing_rates' });
  }
  return { suggestions: Array.from(suggestions.values()) };
});

exports.listEnrollments = classCallable(async (request) => {
  await requireClassOwner(request);
  const classId = requiredId((request.data || {}).classId, 'classId');
  const cls = await classStore.getClass(classId);
  if (!cls) throw new HttpsError('not-found', 'Class not found.');
  const { billing, quickbooksConnected } = await loadClassSettings();
  const enrollments = await classStore.listEnrollmentsForClass(classId);

  const feeKeys = Array.from(new Set(enrollments.map((e) => e.registrationFeeKey).filter(Boolean)));
  const fees = new Map();
  await Promise.all(feeKeys.map(async (key) => fees.set(key, await classStore.getFee(key))));
  const feeInvoices = new Map();
  await Promise.all(Array.from(fees.values()).filter((fee) => fee && fee.invoiceId).map(async (fee) => {
    feeInvoices.set(fee.invoiceId, await classStore.getInvoice(fee.invoiceId));
  }));

  const order = { pending_payment: 0, active: 1, waitlisted: 2, dropped: 3 };
  enrollments.sort((a, b) => (order[a.status] - order[b.status]) || a.studentName.localeCompare(b.studentName));
  return {
    class: classViews.classView(cls),
    enrollments: enrollments.map((enrollment) => {
      const fee = fees.get(enrollment.registrationFeeKey) || null;
      const feeInvoice = fee && fee.invoiceId ? feeInvoices.get(fee.invoiceId) || null : null;
      return classViews.enrollmentView(
        enrollment,
        classStates.explainEnrollmentBilling({
          cls, enrollment, fee, feeInvoice, settings: billing, quickbooksConnected
        }),
        fee,
        feeInvoice
      );
    })
  };
});

// Shared by the owner callable and the "approve" path of a registration
// request. `dryRun` runs the identical code path and writes nothing.
const enrollStudentForOwner = async ({ classId, student, familyEmail, contactName, contactPhone, startDate, dryRun, actor, source = 'admin', reconcile = true, requireContactName = true }) => {
  if (!isEmail(cleanEmail(familyEmail))) {
    throw new HttpsError('invalid-argument', 'Enter a valid family email address.');
  }
  const email = await getMainFamilyEmail(familyEmail);
  const cls = await classStore.getClass(classId);
  if (!cls) throw new HttpsError('not-found', 'Class not found.');
  const { billing } = await loadClassSettings();
  const todayStr = getTodayStr(billing.timezone);
  const start = startDate ? String(startDate) : todayStr;
  if (!classBilling.isDateString(start)) {
    throw new HttpsError('invalid-argument', 'Choose a valid start date.');
  }
  const schoolYear = classBilling.getSchoolYearKey(cls.startDate, billing.schoolYearStartMonth);

  const familySnap = await getFamilyRef(email).get();
  const familyHasName = Boolean(familySnap.exists && familySnap.data().contactName);
  const trimmedName = String(contactName || '').trim();
  if (billing.classBillingEnabled && requireContactName && !dryRun && !familyHasName && !trimmedName) {
    throw new HttpsError('invalid-argument', 'Enter the parent or guardian’s name so invoices can be addressed.');
  }
  if (!dryRun && !familyHasName && trimmedName) {
    await getFamilyRef(email).set({
      contactName: trimmedName.slice(0, 200),
      ...(contactPhone ? { contactPhone: String(contactPhone).trim().slice(0, 40) } : {})
    }, { merge: true });
  }

  const result = await classStore.enrollStudent({
    classId,
    studentId: student.id,
    studentName: student.name,
    familyEmail: email,
    contactName: trimmedName || (familySnap.exists ? familySnap.data().contactName : null) || null,
    source,
    actor,
    startDate: start,
    billingEnabled: billing.classBillingEnabled,
    schoolYear,
    dryRun
  });

  // Fee levels are only usable once the owner has actually saved some.
  const tier = billing.tiersConfigured ? classBilling.resolveFeeTier(cls, billing) : null;
  // A re-enrolled student keeps their own billing flag and billing contact,
  // so describe what will really happen, not what the studio default implies.
  const effective = result.enrollment || {};
  const effectiveEmail = effective.familyEmail || email;
  const consequence = classViews.consequenceView({
    studentName: student.name,
    cls,
    result,
    billingEnabled: typeof effective.billingEnabled === 'boolean' ? effective.billingEnabled : billing.classBillingEnabled,
    schoolYear,
    tier,
    familyEmail: effectiveEmail
  });

  if (!dryRun && result.outcome !== 'existing') {
    // Remember the child for this family, so a later public registration
    // recognises them.
    await getFamilyRef(effectiveEmail).set(
      { knownStudentIds: FieldValue.arrayUnion(student.id) },
      { merge: true }
    ).catch((error) => console.error('Could not link student to family:', error.message));
    if (billing.classBillingEnabled && reconcile) await reconcileBestEffort(result.enrollment.id, actor);
  }
  return {
    outcome: result.outcome,
    dryRun,
    // Only asked for when invoicing is on: that is when an invoice has to be
    // addressed to someone.
    familyNeedsContactName: billing.classBillingEnabled && !familyHasName && !trimmedName,
    consequence,
    enrollment: classViews.enrollmentView(result.enrollment, null)
  };
};

exports.enrollStudent = classCallable(async (request) => {
  const { actor } = await requireClassOwner(request);
  const data = request.data || {};
  const student = await getActiveStudent(data.studentId);
  return enrollStudentForOwner({
    classId: requiredId(data.classId, 'classId'),
    student,
    familyEmail: data.familyEmail,
    contactName: data.contactName,
    contactPhone: data.contactPhone,
    startDate: data.startDate,
    dryRun: data.dryRun === true,
    actor
  });
});

const applyOwnerEnrollmentEvent = async (request, event, { reason = null, needsToday = false, reconcile = false } = {}) => {
  const { actor } = await requireClassOwner(request);
  const enrollmentId = requiredId((request.data || {}).enrollmentId, 'enrollmentId');
  const { billing } = await loadClassSettings();
  const updated = await classStore.applyEnrollmentEvent({
    enrollmentId,
    event,
    actor,
    reason,
    todayStr: needsToday ? getTodayStr(billing.timezone) : null
  });
  if (reconcile) await reconcileBestEffort(enrollmentId, actor);
  return { enrollment: classViews.enrollmentView(updated, null) };
};

const ENROLLMENT_EVENT = classStates.ENROLLMENT_EVENTS;

exports.dropEnrollment = classCallable((request) => applyOwnerEnrollmentEvent(request, ENROLLMENT_EVENT.DROP, { needsToday: true }));
// With { dryRun: true } nothing changes: it returns what promoting would do
// (seat, fee, tuition) so staff see the money consequence before confirming.
exports.promoteWaitlistedEnrollment = classCallable(async (request) => {
  const data = request.data || {};
  if (data.dryRun !== true) {
    return applyOwnerEnrollmentEvent(request, ENROLLMENT_EVENT.PROMOTE, { needsToday: true, reconcile: true });
  }
  await requireClassOwner(request);
  const enrollment = await classStore.getEnrollment(requiredId(data.enrollmentId, 'enrollmentId'));
  if (!enrollment) throw new HttpsError('not-found', 'Enrollment not found.');
  if (enrollment.status !== 'waitlisted') {
    throw new HttpsError('failed-precondition', 'Only a waitlisted student can be promoted.');
  }
  const cls = await classStore.getClass(enrollment.classId);
  if (!cls) throw new HttpsError('not-found', 'Class not found.');
  const { billing } = await loadClassSettings();
  const fee = enrollment.registrationFeeKey ? await classStore.getFee(enrollment.registrationFeeKey) : null;
  const feeState = classBilling.effectiveFeeState(fee);
  const hasSeat = cls.capacity === null || cls.capacity === undefined || (cls.seatsTaken || 0) < cls.capacity;
  const consequence = hasSeat
    ? classViews.consequenceView({
      studentName: enrollment.studentName,
      cls,
      result: {
        outcome: 'enrolled',
        feeState,
        seatsTaken: (cls.seatsTaken || 0) + 1,
        enrollment: { status: 'pending_payment' }
      },
      billingEnabled: Boolean(enrollment.billingEnabled) && billing.classBillingEnabled,
      schoolYear: enrollment.schoolYear
        || (classBilling.parseRegistrationFeeKey(enrollment.registrationFeeKey) || {}).schoolYear,
      tier: billing.tiersConfigured ? classBilling.resolveFeeTier(cls, billing) : null,
      familyEmail: enrollment.familyEmail
    })
    : { lines: ['This class is full — free a seat before promoting.'], primaryLabel: 'Promote' };
  return { dryRun: true, hasSeat, consequence };
});
exports.activateEnrollmentOverride = classCallable((request) => applyOwnerEnrollmentEvent(request, ENROLLMENT_EVENT.OVERRIDE_ACTIVATE, {
  reason: String(((request.data || {}).reason) || '').trim().slice(0, 500)
}));
exports.setEnrollmentBilling = classCallable(async (request) => {
  const enabling = (request.data || {}).enabled === true;
  if (enabling) {
    await requireClassOwner(request);
    const { billing } = await loadClassSettings();
    if (!billing.classBillingEnabled) {
      throw new HttpsError('failed-precondition', 'Turn invoicing on in Settings first, then switch billing on for this student.');
    }
  }
  return applyOwnerEnrollmentEvent(
    request,
    enabling ? ENROLLMENT_EVENT.BILLING_ENABLED : ENROLLMENT_EVENT.BILLING_DISABLED,
    { needsToday: true, reconcile: enabling }
  );
});

// A voided registration fee can be re-issued: the void fee record is dropped
// and the next reconcile invoices the fee again.
exports.reissueRegistrationFee = classCallable(async (request) => {
  const { actor } = await requireClassOwner(request);
  const enrollment = await classStore.getEnrollment(requiredId((request.data || {}).enrollmentId, 'enrollmentId'));
  if (!enrollment || !enrollment.registrationFeeKey) throw new HttpsError('not-found', 'Enrollment not found.');
  await classStore.releaseVoidedFee({ feeKey: enrollment.registrationFeeKey, actor });
  await reconcileBestEffort(enrollment.id, actor);
  return { ok: true };
});

exports.reinstateEnrollment = classCallable(async (request) => {
  const { actor } = await requireClassOwner(request);
  const data = request.data || {};
  const enrollment = await classStore.getEnrollment(requiredId(data.enrollmentId, 'enrollmentId'));
  if (!enrollment) throw new HttpsError('not-found', 'Enrollment not found.');
  if (enrollment.status !== 'dropped') {
    throw new HttpsError('failed-precondition', 'Only a dropped enrollment can be re-enrolled.');
  }
  return enrollStudentForOwner({
    classId: enrollment.classId,
    student: { id: enrollment.studentId, name: enrollment.studentName },
    familyEmail: enrollment.familyEmail,
    contactName: enrollment.contactName,
    startDate: data.startDate,
    dryRun: false,
    // The roster has no name field; a missing name is reported on the invoice.
    requireContactName: false,
    actor
  });
});

exports.recountClassSeats = classCallable(async (request) => {
  const { actor } = await requireClassOwner(request);
  const counts = await classStore.recountSeats({
    classId: requiredId((request.data || {}).classId, 'classId'),
    actor
  });
  return counts;
});

exports.waiveRegistrationFee = classCallable(async (request) => {
  const { actor } = await requireClassOwner(request);
  const data = request.data || {};
  const enrollment = await classStore.getEnrollment(requiredId(data.enrollmentId, 'enrollmentId'));
  if (!enrollment || !enrollment.registrationFeeKey) {
    throw new HttpsError('not-found', 'Enrollment not found.');
  }
  const schoolYear = enrollment.schoolYear
    || (classBilling.parseRegistrationFeeKey(enrollment.registrationFeeKey) || {}).schoolYear;
  const result = await classStore.waiveRegistrationFee({
    studentId: enrollment.studentId,
    familyEmail: enrollment.familyEmail,
    schoolYear,
    reason: String(data.reason || '').trim().slice(0, 500),
    actor
  });
  return { activated: result.activated };
});

// --- Invoicing -----------------------------------------------------------------

exports.runClassBillingNow = classCallable(async (request) => {
  const { actor } = await requireClassOwner(request);
  const dryRun = (request.data || {}).dryRun === true;
  const run = await buildClassBillingEngine().runBilling({ dryRun, limit: 40, actor, deadlineMs: Date.now() + 100 * 1000 });
  return classViews.dryRunView(run);
}, { timeoutSeconds: 300 });

// The QuickBooks Online web app address invoice deep links point at.
const getQuickbooksAppBaseUrl = () => (
  isQuickbooksSandbox() ? 'https://app.sandbox.qbo.intuit.com' : 'https://app.qbo.intuit.com'
);

exports.listClassInvoices = classCallable(async (request) => {
  await requireClassOwner(request);
  const invoices = await classStore.listInvoices({ limit: 300 });
  const options = { quickbooksAppBaseUrl: getQuickbooksAppBaseUrl() };
  return { invoices: invoices.map((invoice) => classViews.invoiceView(invoice, options)) };
});

// "Leave void": staff decided not to bill a voided tuition invoice again, so
// it stops counting as work waiting.
exports.acknowledgeVoidedInvoice = classCallable(async (request) => {
  const { actor } = await requireClassOwner(request);
  await classStore.acknowledgeVoidedInvoice({
    invoiceId: requiredId((request.data || {}).invoiceId, 'invoiceId'),
    actor
  });
  return { ok: true };
});

// Releases a voided tuition invoice's periods so the next run bills them
// again. A void is never re-billed unless staff explicitly choose this.
exports.rebillClassInvoice = classCallable(async (request) => {
  const { actor } = await requireClassOwner(request);
  const invoiceId = requiredId((request.data || {}).invoiceId, 'invoiceId');
  const result = await classStore.rebillVoidedInvoice({ invoiceId, actor });
  return { released: result.released };
});

exports.retryClassInvoice = classCallable(async (request) => {
  const { actor } = await requireClassOwner(request);
  const invoiceId = requiredId((request.data || {}).invoiceId, 'invoiceId');
  await buildClassBillingEngine().retryInvoice(invoiceId, { actor });
  return { invoice: classViews.invoiceView(await classStore.getInvoice(invoiceId), { quickbooksAppBaseUrl: getQuickbooksAppBaseUrl() }) };
}, { timeoutSeconds: 120 });

exports.resendClassInvoice = classCallable(async (request) => {
  const { actor } = await requireClassOwner(request);
  const invoiceId = requiredId((request.data || {}).invoiceId, 'invoiceId');
  const outcome = await buildClassBillingEngine().resendInvoice(invoiceId, { actor });
  if (outcome && outcome.skipped) {
    throw new HttpsError('failed-precondition', 'This invoice can\'t be re-sent right now — refresh the list to see its current state.');
  }
  // Reaching QuickBooks is not the same as the family being emailed: say so
  // when nothing went out.
  if (outcome && (outcome.held || (outcome.invoice && outcome.invoice.status === 'created'))) {
    if (outcome.reason === 'busy') {
      throw new HttpsError('failed-precondition', 'This invoice is already being sent — check its status in a moment.');
    }
    const why = outcome.invoice && outcome.invoice.lastError;
    throw new HttpsError('failed-precondition', why
      ? `The invoice was not emailed: ${why}`
      : 'The invoice was not emailed — it is on hold. Check it in QuickBooks.');
  }
  return { invoice: classViews.invoiceView(await classStore.getInvoice(invoiceId), { quickbooksAppBaseUrl: getQuickbooksAppBaseUrl() }) };
}, { timeoutSeconds: 120 });

exports.refreshClassInvoiceStatuses = classCallable(async (request) => {
  const { actor } = await requireClassOwner(request);
  const summary = await buildClassBillingEngine().syncPayments({ actor, deadlineMs: Date.now() + 90 * 1000 });
  return { summary };
}, { timeoutSeconds: 120 });

exports.listClassAuditEvents = classCallable(async (request) => {
  await requireClassOwner(request);
  const data = request.data || {};
  const events = await classStore.listAuditEvents({
    enrollmentId: data.enrollmentId ? requiredId(data.enrollmentId, 'enrollmentId') : null,
    invoiceId: data.invoiceId ? requiredId(data.invoiceId, 'invoiceId') : null,
    classId: data.classId ? requiredId(data.classId, 'classId') : null,
    limit: 100
  });
  return { events: events.map(classViews.auditView) };
});

// --- Staff notifications (public registrations) ---------------------------------

const sendClassStaffNotifications = async () => {
  const { requests, enrollments } = await classStore.listUnnotified();
  if (requests.length === 0 && enrollments.length === 0) return;

  const { raw } = await loadClassSettings();
  const toEmail = raw.leadNotifyEmail || raw.ownerEmail;
  if (!toEmail) {
    console.warn('Class registrations are waiting but no notification email is configured in Settings.');
    return;
  }

  const requestItems = requests.map((request) => (
    `<li>${escapeHtml(request.contactName)} (${escapeHtml(request.email)}) registered ${escapeHtml(request.studentName)} — `
    + `${escapeHtml(classViews.requestView(request).reasonText)}</li>`
  )).join('');
  const enrollmentItems = enrollments.map((enrollment) => (
    `<li>${escapeHtml(enrollment.studentName)} was ${enrollment.status === 'waitlisted' ? 'added to the waitlist for' : 'enrolled in'} `
    + `${escapeHtml(enrollment.className)} (${escapeHtml(enrollment.familyEmail)}).</li>`
  )).join('');

  const bodyHtml = `
    <p>New online class registrations:</p>
    ${requests.length ? `<p><strong>Needs your decision</strong></p><ul>${requestItems}</ul>` : ''}
    ${enrollments.length ? `<p><strong>Enrolled automatically</strong></p><ul>${enrollmentItems}</ul>` : ''}
    <p>Review them in the Classes tab of the admin panel.</p>`;

  await sendEmailViaResend({
    toEmail,
    subject: `New class registrations (${requests.length + enrollments.length})`,
    htmlBody: brandedEmailHtml({ bodyHtml, variant: 'lighter' })
  });
  await classStore.markNotified({
    requestIds: requests.map((r) => r.id),
    enrollmentIds: enrollments.map((e) => e.id)
  });
};

// --- Scheduled jobs ----------------------------------------------------------------

exports.runClassBillingDaily = onSchedule(
  { schedule: '30 11 * * *', timeZone: 'UTC', timeoutSeconds: 540 },
  async () => {
    // Leave headroom under the 540s function timeout; anything not reached is
    // reported as `remaining` and handled by the next run.
    const run = await buildClassBillingEngine().runBilling({
      actor: 'job:daily', limit: 200, deadlineMs: Date.now() + 480000
    });
    console.log('Class billing run:', JSON.stringify({
      skipped: run.skipped, todayStr: run.todayStr, created: run.created, remaining: run.remaining, blocked: run.blocked.length
    }));
  }
);

exports.processClassBillingQueue = onSchedule(
  { schedule: 'every 15 minutes', timeZone: 'UTC', timeoutSeconds: 300 },
  async () => {
    try {
      await sendClassStaffNotifications();
    } catch (error) {
      console.error('Class registration notification failed:', error);
    }
    const summary = await buildClassBillingEngine().processQueue({ actor: 'job:queue', deadlineMs: Date.now() + 240 * 1000 });
    if (!summary.skipped) console.log('Class billing queue:', JSON.stringify(summary));
  }
);

// --- Public registration ---------------------------------------------------------------

exports.listOpenClasses = onCall(async (request) => {
  await consumeTotalCallsAllowance(getRateLimitKeyFromRequest(request), 'list_open_classes', CLASS_RATE_LIMITS.listOpenClasses);
  const { billing, quickbooksConnected } = await loadClassSettings();
  const today = getTodayStr(billing.timezone);
  const classes = (await classStore.listOpenClassDocs())
    .filter((cls) => classBilling.isOpenForRegistration(cls, today))
    .sort((a, b) => (a.startDate === b.startDate ? a.name.localeCompare(b.name) : (a.startDate < b.startDate ? -1 : 1)));
  return {
    classes: classes.map((cls) => classViews.publicClassView(cls, billing)),
    // Whether a registration-fee invoice will actually be emailed — the page
    // only promises one when that is true.
    invoicing: billing.classBillingEnabled && billing.tiersConfigured && quickbooksConnected
  };
});

// A salted, one-way fingerprint for the abuse log (never the raw IP). The key
// is derived from the app secret with a distinct label, so it is never the
// same key the QuickBooks token encryption uses.
const hashForAbuseLog = (value) => crypto
  .createHmac('sha256', crypto.createHash('sha256').update(`abuse-log:${QUICKBOOKS_TOKEN_ENCRYPTION_KEY.value()}`).digest())
  .update(String(value || ''))
  .digest('hex')
  .slice(0, 24);

const parsePublicRegistration = (data) => {
  const fields = {};
  // Anything that isn't text counts as blank, never as "[object Object]".
  const text = (value) => (typeof value === 'string' ? value.trim() : '');
  const email = text(data.email);
  const contactName = text(data.contactName);
  const contactPhone = text(data.contactPhone);
  const studentName = text(data.studentName);
  const classIds = Array.isArray(data.classIds)
    ? Array.from(new Set(data.classIds.map((id) => String(id || '').trim()).filter(Boolean)))
    : [];

  if (!email || email.length > 200 || !isEmail(email)) fields.email = 'Enter a valid email address.';
  if (!contactName || contactName.length > 100) fields.contactName = 'Enter your name.';
  if (contactPhone.length > 40) fields.contactPhone = 'That phone number is too long.';
  if (!studentName || studentName.length > 100 || studentName.includes('/') || !/[\p{L}\p{N}]/u.test(studentName)) {
    fields.studentName = 'Enter the student’s name.';
  }
  if (classIds.length < 1) fields.classIds = 'Choose at least one class.';
  else if (classIds.length > 5 || classIds.some((id) => !/^[A-Za-z0-9]{1,40}$/.test(id))) fields.classIds = 'Choose up to five classes.';

  if (Object.keys(fields).length > 0) {
    throw new HttpsError('invalid-argument', 'Please check the form and try again.', { fields });
  }
  return { email, contactName, contactPhone, studentName, classIds };
};

// PUBLIC. Every well-formed submission gets the same response, whatever
// happens behind it, and nothing here calls QuickBooks, Resend or Mailchimp.
// The message never says whether an email was a customer; the only remaining
// difference is a few extra Firestore reads for a known family (a small,
// accepted timing signal — the external calls that would dominate it are
// deliberately out of this path). Recognised returning students are
// enrolled; anything else is staged for a human in registrationRequests.
exports.submitRegistration = onCall(async (request) => {
  const data = request.data || {};
  const ipKey = getRateLimitKeyFromRequest(request);
  await consumeTotalCallsAllowance(ipKey, 'submit_registration', CLASS_RATE_LIMITS.registrationByIp);

  // Honeypot: a real visitor never fills the hidden field. Respond exactly
  // like a success and keep only an abuse-log row.
  if (String(data.website || '').trim()) {
    await classStore.appendAuditEvent({
      actor: 'public',
      type: 'registration_honeypot',
      detail: { ipHash: hashForAbuseLog(ipKey) }
    });
    return { ok: true };
  }

  const input = parsePublicRegistration(data);
  const normalizedEmail = cleanEmail(input.email);
  const emailKey = crypto.createHash('sha256').update(normalizedEmail).digest('hex').slice(0, 32);
  await consumeTotalCallsAllowance(emailKey, 'submit_registration_email', CLASS_RATE_LIMITS.registrationByEmail);

  const { billing } = await loadClassSettings();
  const todayStr = getTodayStr(billing.timezone);
  const familySnap = await getFamilyRef(await getMainFamilyEmail(normalizedEmail)).get();
  const known = familySnap.exists ? await getKnownStudentsForEmail(input.email) : [];
  const matched = familySnap.exists ? classBilling.recognizeStudentForFamily(input.studentName, known) : null;

  let studentDoc = null;
  if (matched) {
    const snap = await db.collection(STUDENTS_COLLECTION).doc(matched.id).get();
    if (snap.exists && snap.data().isActive !== false) studentDoc = { id: snap.id, name: snap.data().name };
  }

  const classDocs = await Promise.all(input.classIds.map((id) => classStore.getClass(id)));
  const openClasses = classDocs.filter((cls) => cls && classBilling.isOpenForRegistration(cls, todayStr));
  const allOpen = openClasses.length === input.classIds.length;

  const stage = async (reason, classIds) => {
    await classStore.createRegistrationRequest({
      email: input.email,
      normalizedEmail,
      contactName: input.contactName,
      contactPhone: input.contactPhone,
      studentName: input.studentName,
      normalizedStudentName: classBilling.normalizeStudentName(input.studentName),
      classIds,
      reason,
      raw: { email: input.email, contactName: input.contactName, contactPhone: input.contactPhone, studentName: input.studentName, classIds: input.classIds },
      ipHash: hashForAbuseLog(ipKey),
      honeypotTripped: false
    });
  };

  if (!familySnap.exists) {
    await stage('unknown_email', input.classIds);
    return { ok: true };
  }
  if (!studentDoc) {
    await stage('unknown_student', input.classIds);
    return { ok: true };
  }
  if (!allOpen) {
    await stage('class_unavailable', input.classIds);
    return { ok: true };
  }

  // Every registration waits for staff, however well it matches a family:
  // nothing is enrolled, invoiced or emailed until an admin approves it.
  await stage('awaiting_approval', input.classIds);
  return { ok: true };
});

// --- Registration inbox (owner) ------------------------------------------------------------

exports.listRegistrationRequests = classCallable(async (request) => {
  await requireClassOwner(request);
  const requests = await classStore.listRegistrationRequests({ status: 'new' });
  const classCache = new Map();
  const getClassName = async (id) => {
    if (!classCache.has(id)) classCache.set(id, await classStore.getClass(id));
    return classCache.get(id);
  };

  const views = [];
  for (const item of requests) {
    const familySnap = await getFamilyRef(await getMainFamilyEmail(item.normalizedEmail || item.email)).get();
    const knownStudents = familySnap.exists ? await getKnownStudentsForEmail(item.email) : [];
    const classes = (await Promise.all((item.classIds || []).map(getClassName))).filter(Boolean);
    views.push(classViews.requestView(item, { knownStudents, classes }));
  }
  return { requests: views };
});

exports.resolveRegistrationRequest = classCallable(async (request) => {
  const { owner, actor } = await requireClassOwner(request);
  const data = request.data || {};
  const requestId = requiredId(data.requestId, 'requestId');
  const action = String(data.action || '');
  let item = await classStore.getRegistrationRequest(requestId);
  if (!item) throw new HttpsError('not-found', 'Registration request not found.');
  if (item.status !== 'new') throw new HttpsError('failed-precondition', 'This request was already handled.');

  if (action === 'dismiss') {
    await classStore.resolveRegistrationRequest({ requestId, status: 'dismissed', actor });
    return { status: 'dismissed' };
  }

  if (action === 'convert') {
    item = await classStore.claimRegistrationRequest({ requestId, actor });
    const classes = (await Promise.all((item.classIds || []).map((id) => classStore.getClass(id)))).filter(Boolean);
    let lead;
    try {
      lead = await createLeadRecord({
        trimmedContactName: item.contactName,
        trimmedContactEmail: item.email,
        trimmedStudentName: item.studentName,
        trimmedSubject: '',
        contactPhone: item.contactPhone || '',
        studentDob: '',
        studentGrade: '',
        reason: 'Online class registration',
        availability: '',
        notes: classes.length ? `Asked to register for: ${classes.map((cls) => cls.name).join(', ')}` : '',
        tentativeTutor: null,
        tentativeAt: null,
        ownerId: owner.id,
        extraFields: { source: 'website_registration', requestedClasses: item.classIds || [] },
        skipMailchimp: true
      });
    } catch (error) {
      await classStore.releaseRegistrationRequest({ requestId }).catch(() => {});
      throw error;
    }
    await classStore.resolveRegistrationRequest({ requestId, status: 'converted', actor, resultRef: `lead:${lead.id}` });
    return { status: 'converted', leadId: lead.id };
  }

  // The screen offers only "make a lead" here. Approving would open a family
  // and a QuickBooks customer from an email nobody has checked.
  if (action === 'approve' && !(await getFamilyRef(await getMainFamilyEmail(item.normalizedEmail || item.email)).get()).exists) {
    throw new HttpsError('failed-precondition', 'We don’t have this email on file. Turn the request into a lead first.');
  }

  // Students already on file with this exact name. Approving with no chosen
  // student would otherwise merge into one of them (they may belong to a
  // different family), so staff must pick one or ask for a separate record.
  const sameNameStudents = async () => (
    (await activeStudentsNamed(item.studentName)).map(({ ref, data: found }) => ({ id: ref.id, name: found.name }))
  );

  if (action === 'approve' && data.dryRun === true) {
    // Same enrollment code path, nothing written: what approving would do,
    // class by class, so the owner sees the consequences before committing.
    const existingStudents = data.studentId || data.createNew === true ? [] : await sameNameStudents();
    if (existingStudents.length > 0) {
      return { dryRun: true, needsStudentChoice: true, studentName: item.studentName, existingStudents, outcomes: [] };
    }
    const student = data.studentId
      ? await getActiveStudent(data.studentId)
      : { id: 'new-student', name: item.studentName };
    const outcomes = [];
    for (const classId of item.classIds || []) {
      const cls = await classStore.getClass(classId);
      const result = await enrollStudentForOwner({
        classId,
        student,
        familyEmail: item.email,
        contactName: item.contactName,
        contactPhone: item.contactPhone,
        dryRun: true,
        actor
      });
      outcomes.push({
        classId,
        className: cls ? cls.name : 'Class',
        outcome: result.outcome,
        consequence: result.consequence
      });
    }
    return { dryRun: true, newStudent: !data.studentId, studentName: student.name, outcomes };
  }

  if (action === 'approve') {
    item = await classStore.claimRegistrationRequest({ requestId, actor });
    try {
      let student;
      if (data.studentId) {
        student = await getActiveStudent(data.studentId);
      } else {
        if (data.createNew !== true && (await sameNameStudents()).length > 0) {
          throw new HttpsError('failed-precondition', `A student named ${item.studentName} is already on file. Choose that student, or confirm creating a separate record.`);
        }
        const created = await findOrCreateStudentForLead({
          studentName: item.studentName, ownerId: owner.id, neverMerge: true
        });
        student = await getActiveStudent(created.studentId);
      }
      const outcomes = [];
      for (const classId of item.classIds || []) {
        const result = await enrollStudentForOwner({
          classId,
          student,
          familyEmail: item.email,
          contactName: item.contactName,
          contactPhone: item.contactPhone,
          dryRun: false,
          actor,
          // Enroll in every class first, then invoice once, so the fee level
          // reflects all of them.
          reconcile: false
        });
        outcomes.push({ classId, outcome: result.outcome, enrollmentId: result.enrollment && result.enrollment.id });
      }
      for (const entry of outcomes) {
        if (entry.enrollmentId && entry.outcome !== 'existing') await reconcileBestEffort(entry.enrollmentId, actor);
      }
      await classStore.resolveRegistrationRequest({ requestId, status: 'approved', actor, resultRef: `student:${student.id}` });
      return { status: 'approved', outcomes };
    } catch (error) {
      // Nothing was approved: put the request back so staff can try again.
      await classStore.releaseRegistrationRequest({ requestId }).catch(() => {});
      throw error;
    }
  }

  throw new HttpsError('invalid-argument', 'Choose approve, convert or dismiss.');
});
