import { db, functions } from '../firebase/config';
import {
  doc,
  getDoc,
  getDocs,
  collection,
  onSnapshot,
  updateDoc
} from 'firebase/firestore';
import { httpsCallable } from 'firebase/functions';

const USERS_COLLECTION = 'users';
const SESSIONS_COLLECTION = 'sessions';
const AUTH_STORAGE_KEY = 'authState';
const DEVICE_ID_STORAGE_KEY = 'deviceId';

// PIN verification, account creation, and account activation/deactivation
// all run server-side (Cloud Functions, Admin SDK) rather than as direct
// client Firestore reads/writes. PINs live in a Cloud-Functions-only
// collection (never on the publicly-readable users doc), and these
// functions apply server-side rate limiting, PIN-format validation, and
// owner authorization that a direct client write could otherwise bypass
// entirely (e.g. writing role: 'owner' onto any account).
const loginWithPinCallable = httpsCallable(functions, 'loginWithPin');
const verifyAdminPinCallable = httpsCallable(functions, 'verifyAdminPin');
const createAccountCallable = httpsCallable(functions, 'createAccount');
const deactivateAccountCallable = httpsCallable(functions, 'deactivateAccount');
const reactivateAccountCallable = httpsCallable(functions, 'reactivateAccount');
const resetUserPinCallable = httpsCallable(functions, 'resetUserPin');
const setTutorStatusCallable = httpsCallable(functions, 'setTutorStatus');
const updateAccountEmailCallable = httpsCallable(functions, 'updateAccountEmail');
const updateAccountNameCallable = httpsCallable(functions, 'updateAccountName');
const endSessionCallable = httpsCallable(functions, 'endSession');
const listAccountEmailsCallable = httpsCallable(functions, 'listAccountEmails');

const createDeviceId = () => {
  if (typeof crypto !== 'undefined' && crypto.randomUUID) {
    return crypto.randomUUID();
  }

  return `device_${Math.random().toString(36).slice(2)}_${Date.now()}`;
};

const getDeviceId = () => {
  const existing = localStorage.getItem(DEVICE_ID_STORAGE_KEY);
  if (existing) return existing;

  const deviceId = createDeviceId();
  localStorage.setItem(DEVICE_ID_STORAGE_KEY, deviceId);
  return deviceId;
};

// The public sessions doc stores only a SHA-256 of the device id (see
// hashDeviceId in functions/index.js) — the raw id is the session's bearer
// secret, so this browser proves "the session is mine" by hashing its own
// id and comparing, never by reading the id back from Firestore.
const hashDeviceId = async (deviceId) => {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(String(deviceId).trim()));
  return Array.from(new Uint8Array(bytes), (b) => b.toString(16).padStart(2, '0')).join('');
};

const getUserRef = (userId) => doc(db, USERS_COLLECTION, userId);
const getSessionRef = (userId) => doc(db, SESSIONS_COLLECTION, userId);

const sanitizeUser = (userId, data) => ({
  id: userId,
  name: data.name,
  role: data.role,
  isActive: data.isActive,
  isTutor: !!data.isTutor
});

const storeAuthState = (userId) => {
  localStorage.setItem(AUTH_STORAGE_KEY, JSON.stringify({
    userId,
    deviceId: getDeviceId()
  }));
};

const getStoredAuthState = () => {
  const raw = localStorage.getItem(AUTH_STORAGE_KEY);
  if (!raw) return null;

  try {
    return JSON.parse(raw);
  } catch (error) {
    console.error('Error parsing stored auth state:', error);
    localStorage.removeItem(AUTH_STORAGE_KEY);
    return null;
  }
};

// Cloud Functions instances go cold after a few idle minutes, and the first
// call after that pays a multi-second cold start — exactly what a kiosk
// sitting on the PIN screen all day hits when someone finally enters a PIN.
// Pinging with an empty payload keeps an instance warm for free: every
// callable passed here rejects an empty payload with `invalid-argument` on
// its very first line, before any Firestore read/write or rate-limit
// bookkeeping, so a ping never touches data or burns a PIN attempt.
const WARM_PING_INTERVAL_MS = 4 * 60 * 1000;

export const keepFunctionsWarm = (callables, intervalMs = WARM_PING_INTERVAL_MS) => {
  const ping = () => {
    if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
    callables.forEach((callable) => {
      callable({}).catch(() => {});
    });
  };

  ping();
  const timer = setInterval(ping, intervalMs);
  return () => clearInterval(timer);
};

export const keepLoginWarm = () => keepFunctionsWarm([loginWithPinCallable]);

export const clearStoredAuth = () => {
  localStorage.removeItem(AUTH_STORAGE_KEY);
  localStorage.removeItem('currentUser');
};

// Cloud Functions callables reject with a server-thrown HttpsError's own
// message for validation/auth failures (e.g. "Invalid PIN or inactive
// account.", "PIN already exists...") — those are safe and meaningful to
// show as-is. Anything outside that known set (a dropped kiosk wifi
// connection, a cold-start timeout, a genuine internal error) surfaces as a
// raw SDK error whose message isn't written for an end user ("internal",
// "deadline-exceeded", etc.) and — worse — reads just like a plain
// wrong-PIN rejection, leaving someone unsure whether their PIN was wrong
// or the network dropped, and prone to hammering retries that just burn
// their attempt budget. Translate anything else into an explicit
// "try again" prompt instead.
const KNOWN_AUTH_ERROR_CODES = new Set([
  'functions/invalid-argument',
  'functions/already-exists',
  'functions/failed-precondition',
  'functions/not-found',
  'functions/permission-denied',
  'functions/resource-exhausted'
]);

const describeAuthCallError = (error, fallbackMessage) => {
  if (KNOWN_AUTH_ERROR_CODES.has(error?.code)) {
    return new Error(error.message || fallbackMessage);
  }

  console.error('Auth call failed:', error);
  return new Error('Unable to reach the server. Please check your connection and try again.');
};

export const createAccount = async (name, pin, email) => {
  const deviceId = getDeviceId();
  try {
    const response = await createAccountCallable({ name, pin, deviceId, email });
    const user = response.data;

    storeAuthState(user.id);

    return user;
  } catch (error) {
    throw describeAuthCallError(error, 'Failed to create account.');
  }
};

export const loginWithPin = async (pin) => {
  const deviceId = getDeviceId();
  try {
    const response = await loginWithPinCallable({ pin, deviceId });
    const user = response.data;

    storeAuthState(user.id);

    return user;
  } catch (error) {
    throw describeAuthCallError(error, 'Invalid PIN or inactive account.');
  }
};

export const verifyAdminPin = async (pin) => {
  try {
    await verifyAdminPinCallable({ pin });
    return true;
  } catch (error) {
    if (error.code === 'functions/permission-denied') {
      return false;
    }

    console.error('Error verifying admin PIN:', error);
    // Don't tell the admin their correct PIN was wrong when the real cause
    // was a rate limit or network failure — that's misleading and, for a
    // network failure, wastes their PIN-attempt budget for no reason.
    if (error.code === 'functions/resource-exhausted') {
      throw new Error(error.message || 'Too many attempts. Please wait before trying again.');
    }
    throw new Error('Unable to verify PIN right now. Please check your connection and try again.');
  }
};

export const restoreSession = async () => {
  try {
    const authState = getStoredAuthState();
    if (!authState?.userId || !authState?.deviceId) {
      return null;
    }

    const [userSnap, sessionSnap, deviceIdHash] = await Promise.all([
      getDoc(getUserRef(authState.userId)),
      getDoc(getSessionRef(authState.userId)),
      hashDeviceId(authState.deviceId)
    ]);

    if (!userSnap.exists()) {
      clearStoredAuth();
      return null;
    }

    const userData = userSnap.data();
    if (!userData.isActive) {
      clearStoredAuth();
      return null;
    }

    if (!sessionSnap.exists()) {
      clearStoredAuth();
      return null;
    }

    const sessionData = sessionSnap.data();
    if (sessionData.status !== 'active' || sessionData.activeDeviceIdHash !== deviceIdHash) {
      clearStoredAuth();
      return null;
    }

    await updateDoc(getSessionRef(authState.userId), {
      lastSeenAt: new Date().toISOString()
    });

    return sanitizeUser(userSnap.id, userData);
  } catch (error) {
    // A read/write above failing (offline device, cold-start timeout, a
    // dropped kiosk wifi connection while the app was launching) is not the
    // same thing as a session that's actually invalid — every genuine
    // invalidation above (missing user/session, inactive account, claimed
    // by another device) already clears storage itself before returning.
    // Clearing it here too would force a perfectly valid, still-active
    // session into a full PIN re-entry just because the very first network
    // round-trip on launch hiccuped — leaving the app on the login screen
    // is enough; the stored auth stays put so the next launch (or an
    // eventual reconnect) can resume the session normally.
    console.error('Error restoring session:', error);
    return null;
  }
};

export const subscribeToAuthState = (userId, callback) => {
  const authState = getStoredAuthState();
  if (!authState?.deviceId) {
    callback({ status: 'signed_out', reason: 'missing_device' });
    return () => {};
  }

  let latestUser = null;
  let latestSession = null;
  let userLoaded = false;
  let sessionLoaded = false;
  let deviceIdHash = null;
  let unsubscribed = false;

  const emit = () => {
    if (unsubscribed || !userLoaded || !sessionLoaded || !deviceIdHash) {
      return;
    }

    if (!latestUser?.exists()) {
      callback({ status: 'signed_out', reason: 'missing_user' });
      return;
    }

    const userData = latestUser.data();
    if (!userData.isActive) {
      callback({ status: 'signed_out', reason: 'account_inactive' });
      return;
    }

    if (!latestSession?.exists()) {
      callback({ status: 'signed_out', reason: 'missing_session' });
      return;
    }

    const sessionData = latestSession.data();
    if (sessionData.status !== 'active') {
      callback({ status: 'signed_out', reason: sessionData.forcedReason || 'signed_out' });
      return;
    }

    if (sessionData.activeDeviceIdHash !== deviceIdHash) {
      callback({ status: 'signed_out', reason: sessionData.forcedReason || 'signed_in_elsewhere' });
      return;
    }

    callback({
      status: 'active',
      user: sanitizeUser(latestUser.id, userData),
      session: sessionData
    });
  };

  // Skip cache-only snapshots: a plain getDoc() moments earlier (e.g. the
  // duplicate-name/PIN check in createAccount) can seed the SDK's local
  // cache with a now-stale value, which onSnapshot would otherwise deliver
  // synchronously before the real, server-confirmed value arrives — showing
  // a freshly (re)activated account as inactive for a moment.
  hashDeviceId(authState.deviceId).then((hash) => {
    deviceIdHash = hash;
    emit();
  }).catch((error) => {
    console.error('Device id hash failed:', error);
    if (!unsubscribed) callback({ status: 'signed_out', reason: 'subscription_error' });
  });

  const unsubscribeUser = onSnapshot(getUserRef(userId), { includeMetadataChanges: true }, (snapshot) => {
    if (snapshot.metadata.fromCache) return;
    latestUser = snapshot;
    userLoaded = true;
    emit();
  }, (error) => {
    console.error('User subscription error:', error);
    callback({ status: 'signed_out', reason: 'subscription_error' });
  });

  const unsubscribeSession = onSnapshot(getSessionRef(userId), { includeMetadataChanges: true }, (snapshot) => {
    if (snapshot.metadata.fromCache) return;
    latestSession = snapshot;
    sessionLoaded = true;
    emit();
  }, (error) => {
    console.error('Session subscription error:', error);
    callback({ status: 'signed_out', reason: 'subscription_error' });
  });

  return () => {
    unsubscribed = true;
    unsubscribeUser();
    unsubscribeSession();
  };
};

export const logout = async (userId, options = {}) => {
  const { remote = true, reason: rawReason = 'manual_sign_out' } = options;
  const reason = typeof rawReason === 'string' ? rawReason : 'manual_sign_out';
  const authState = getStoredAuthState();

  try {
    if (remote && userId) {
      // Only the device holding the session can end it server-side.
      await endSessionCallable({ userId, deviceId: authState?.deviceId || getDeviceId(), reason });
    }
  } catch (error) {
    console.error('Error ending session:', error);
  } finally {
    if (!remote || authState?.userId === userId || !userId) {
      clearStoredAuth();
    }
  }
};

export const getCurrentDeviceId = () => getDeviceId();

// Shared shape every session-authorized Cloud Functions callable expects
// for its ownerUserId/deviceId args. Previously redefined identically (by
// convention/comment, not a shared import) as a local `authArgs` helper in
// leadsService.js, calendarService.js, paymentMethodService.js, and
// waiverService.js, plus inlined 6 more times in this file — ~10 copies of
// an authorization-critical shape kept in sync by hand, with no compiler
// signal if a future change (e.g. adding a request id) missed one.
export const staffAuthArgs = (currentUser) => ({
  ownerUserId: currentUser?.id || null,
  deviceId: currentUser ? getCurrentDeviceId() : null
});

// Same shape, but only stamps an identity when the session is actually an
// owner — used by callables that are owner-only server-side regardless, so
// a non-owner's id/device would just be rejected there; passing null here
// instead keeps the client from asserting an identity the server wouldn't
// accept. Was duplicated inline ~12 times across billingService.js,
// ratesService.js, roomsService.js, customerEmailService.js,
// timeEntriesService.js, settingsService.js, and resendService.js.
export const ownerAuthArgs = (currentUser) => ({
  ownerUserId: currentUser?.role === 'owner' ? currentUser.id : null,
  deviceId: currentUser?.role === 'owner' ? getCurrentDeviceId() : null
});

export const isAdmin = (user) => {
  return user && user.role === 'owner';
};

// Staff emails are not on the public users doc (see listAccountEmails in
// functions/index.js) — an owner caller gets them merged in from the
// owner-gated callable; anyone else gets accounts without emails.
export const getAllAccounts = async (currentUser = null) => {
  try {
    const [querySnapshot, emailsResponse] = await Promise.all([
      getDocs(collection(db, USERS_COLLECTION)),
      isAdmin(currentUser) ? listAccountEmailsCallable(ownerAuthArgs(currentUser)) : null
    ]);
    const emails = emailsResponse?.data?.emails || {};
    return querySnapshot.docs.map((snapshot) => {
      const { email: _legacyEmail, ...data } = snapshot.data();
      return {
        id: snapshot.id,
        ...data,
        email: emails[snapshot.id] || null
      };
    });
  } catch (error) {
    console.error('Error getting all accounts:', error);
    // Rethrow rather than returning [] — see getAllStudents/getAllRates/
    // getAllCustomerRates for the same reasoning: a silent empty result
    // here is indistinguishable from "no accounts exist" and would make
    // the Accounts tab and the intake tutor picker look correctly empty
    // when the read actually failed.
    throw error;
  }
};

export const deactivateAccount = async (userId, currentUser) => {
  const response = await deactivateAccountCallable({
    userId,
    ...staffAuthArgs(currentUser)
  });
  return response.data;
};

export const reactivateAccount = async (userId, currentUser) => {
  const response = await reactivateAccountCallable({
    userId,
    ...staffAuthArgs(currentUser)
  });
  return response.data;
};

export const resetUserPin = async (userId, newPin, currentUser) => {
  try {
    const response = await resetUserPinCallable({
      userId,
      newPin,
      ...staffAuthArgs(currentUser)
    });
    return response.data;
  } catch (error) {
    // This is the escape hatch for an employee who is already locked out —
    // if a network hiccup here surfaces as a cryptic raw error, the admin
    // may not realize the reset didn't actually go through, leaving the
    // employee still stuck.
    throw describeAuthCallError(error, 'Failed to reset PIN.');
  }
};

export const setTutorStatus = async (userId, isTutor, currentUser) => {
  const response = await setTutorStatusCallable({
    userId,
    isTutor,
    ...staffAuthArgs(currentUser)
  });
  return response.data;
};

export const updateAccountEmail = async (userId, email, currentUser) => {
  const response = await updateAccountEmailCallable({
    userId,
    email,
    ...staffAuthArgs(currentUser)
  });
  return response.data;
};

// Corrects a typo'd name entered at account creation. See updateAccountName
// in functions/index.js for why this has to go through a Cloud Function
// (the users collection is Cloud-Functions-only for writes) rather than
// the direct updateDoc used by studentsService.js's renameStudent.
export const updateAccountName = async (userId, name, currentUser) => {
  const response = await updateAccountNameCallable({
    accountId: userId,
    name,
    ...staffAuthArgs(currentUser)
  });
  return response.data;
};
