import { db } from '../firebase/config';
import {
  collection,
  doc,
  getDoc,
  getDocs,
  onSnapshot,
  query,
  runTransaction,
  setDoc,
  updateDoc,
  where
} from 'firebase/firestore';

const USERS_COLLECTION = 'users';
const SESSIONS_COLLECTION = 'sessions';
const AUTH_STORAGE_KEY = 'authState';
const DEVICE_ID_STORAGE_KEY = 'deviceId';

const createDocIdFromName = (name) => {
  return name.trim().toLowerCase().replace(/\s+/g, '_');
};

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

const getUserRef = (userId) => doc(db, USERS_COLLECTION, userId);
const getSessionRef = (userId) => doc(db, SESSIONS_COLLECTION, userId);

const sanitizeUser = (userId, data) => ({
  id: userId,
  name: data.name,
  role: data.role,
  isActive: data.isActive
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

export const clearStoredAuth = () => {
  localStorage.removeItem(AUTH_STORAGE_KEY);
  localStorage.removeItem('currentUser');
};

const activateSession = async (userId) => {
  const sessionRef = getSessionRef(userId);
  const deviceId = getDeviceId();
  const now = new Date().toISOString();

  await runTransaction(db, async (transaction) => {
    const sessionSnap = await transaction.get(sessionRef);
    const currentVersion = sessionSnap.exists() ? (sessionSnap.data().sessionVersion || 0) : 0;
    const activeEntryId = sessionSnap.exists() ? (sessionSnap.data().activeEntryId || null) : null;
    const activeEntryStartedAt = sessionSnap.exists() ? (sessionSnap.data().activeEntryStartedAt || null) : null;

    transaction.set(sessionRef, {
      sessionVersion: currentVersion + 1,
      status: 'active',
      activeDeviceId: deviceId,
      signedInAt: now,
      signedOutAt: null,
      lastSeenAt: now,
      forcedReason: null,
      activeEntryId,
      activeEntryStartedAt
    }, { merge: true });
  });

  storeAuthState(userId);
};

export const createAccount = async (name, pin) => {
  try {
    const trimmedName = name.trim();
    const docId = createDocIdFromName(trimmedName);

    const userDocRef = getUserRef(docId);
    const existingUser = await getDoc(userDocRef);

    if (existingUser.exists()) {
      throw new Error('A user with this name already exists.');
    }

    const q = query(collection(db, USERS_COLLECTION), where('pin', '==', pin));
    const querySnapshot = await getDocs(q);

    if (!querySnapshot.empty) {
      throw new Error('PIN already exists. Please choose a different PIN.');
    }

    await setDoc(userDocRef, {
      name: trimmedName,
      pin,
      role: 'employee',
      isActive: true,
      createdAt: new Date().toISOString()
    });

    await activateSession(docId);

    return {
      id: docId,
      name: trimmedName,
      role: 'employee',
      isActive: true
    };
  } catch (error) {
    console.error('Error creating account:', error);
    throw error;
  }
};

export const loginWithPin = async (pin) => {
  try {
    const q = query(
      collection(db, USERS_COLLECTION),
      where('pin', '==', pin),
      where('isActive', '==', true)
    );
    const querySnapshot = await getDocs(q);

    if (querySnapshot.empty) {
      throw new Error('Invalid PIN or inactive account');
    }

    const userDoc = querySnapshot.docs[0];
    const user = sanitizeUser(userDoc.id, userDoc.data());

    await activateSession(user.id);

    return user;
  } catch (error) {
    console.error('Login error:', error);
    throw new Error(error.message || 'Unable to sign in');
  }
};

export const verifyAdminPin = async (pin) => {
  try {
    const q = query(
      collection(db, USERS_COLLECTION),
      where('pin', '==', pin),
      where('role', '==', 'owner'),
      where('isActive', '==', true)
    );
    const querySnapshot = await getDocs(q);

    return !querySnapshot.empty;
  } catch (error) {
    console.error('Error verifying admin PIN:', error);
    return false;
  }
};

export const restoreSession = async () => {
  try {
    const authState = getStoredAuthState();
    if (!authState?.userId || !authState?.deviceId) {
      return null;
    }

    const [userSnap, sessionSnap] = await Promise.all([
      getDoc(getUserRef(authState.userId)),
      getDoc(getSessionRef(authState.userId))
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
    if (sessionData.status !== 'active' || sessionData.activeDeviceId !== authState.deviceId) {
      clearStoredAuth();
      return null;
    }

    await updateDoc(getSessionRef(authState.userId), {
      lastSeenAt: new Date().toISOString()
    });

    return sanitizeUser(userSnap.id, userData);
  } catch (error) {
    console.error('Error restoring session:', error);
    clearStoredAuth();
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

  const emit = () => {
    if (!userLoaded || !sessionLoaded) {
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

    if (sessionData.activeDeviceId !== authState.deviceId) {
      callback({ status: 'signed_out', reason: sessionData.forcedReason || 'signed_in_elsewhere' });
      return;
    }

    callback({
      status: 'active',
      user: sanitizeUser(latestUser.id, userData),
      session: sessionData
    });
  };

  const unsubscribeUser = onSnapshot(getUserRef(userId), (snapshot) => {
    latestUser = snapshot;
    userLoaded = true;
    emit();
  }, (error) => {
    console.error('User subscription error:', error);
    callback({ status: 'signed_out', reason: 'subscription_error' });
  });

  const unsubscribeSession = onSnapshot(getSessionRef(userId), (snapshot) => {
    latestSession = snapshot;
    sessionLoaded = true;
    emit();
  }, (error) => {
    console.error('Session subscription error:', error);
    callback({ status: 'signed_out', reason: 'subscription_error' });
  });

  return () => {
    unsubscribeUser();
    unsubscribeSession();
  };
};

export const logout = async (userId, options = {}) => {
  const { remote = true, reason = 'manual_sign_out' } = options;
  const authState = getStoredAuthState();

  try {
    if (remote && userId) {
      const sessionRef = getSessionRef(userId);
      const now = new Date().toISOString();

      await runTransaction(db, async (transaction) => {
        const sessionSnap = await transaction.get(sessionRef);
        const currentVersion = sessionSnap.exists() ? (sessionSnap.data().sessionVersion || 0) : 0;
        const activeEntryId = sessionSnap.exists() ? (sessionSnap.data().activeEntryId || null) : null;
        const activeEntryStartedAt = sessionSnap.exists() ? (sessionSnap.data().activeEntryStartedAt || null) : null;

        transaction.set(sessionRef, {
          sessionVersion: currentVersion + 1,
          status: 'signed_out',
          activeDeviceId: null,
          signedOutAt: now,
          lastSeenAt: now,
          forcedReason: reason,
          activeEntryId,
          activeEntryStartedAt
        }, { merge: true });
      });
    }
  } catch (error) {
    console.error('Error ending session:', error);
  } finally {
    if (!remote || authState?.userId === userId || !userId) {
      clearStoredAuth();
    }
  }
};

export const getCurrentUser = () => {
  const authState = getStoredAuthState();
  return authState ? { id: authState.userId } : null;
};

export const getCurrentDeviceId = () => getDeviceId();

export const isAdmin = (user) => {
  return user && user.role === 'owner';
};

export const getAllAccounts = async () => {
  try {
    const querySnapshot = await getDocs(collection(db, USERS_COLLECTION));
    return querySnapshot.docs.map((snapshot) => ({
      id: snapshot.id,
      ...snapshot.data()
    }));
  } catch (error) {
    console.error('Error getting all accounts:', error);
    return [];
  }
};

export const deactivateAccount = async (userId) => {
  try {
    const userRef = getUserRef(userId);
    const sessionRef = getSessionRef(userId);
    const now = new Date().toISOString();

    await updateDoc(userRef, { isActive: false });
    await setDoc(sessionRef, {
      status: 'signed_out',
      activeDeviceId: null,
      signedOutAt: now,
      lastSeenAt: now,
      forcedReason: 'account_inactive'
    }, { merge: true });
  } catch (error) {
    console.error('Error deactivating account:', error);
    throw error;
  }
};

export const reactivateAccount = async (userId) => {
  try {
    const userRef = getUserRef(userId);
    await updateDoc(userRef, { isActive: true });
  } catch (error) {
    console.error('Error reactivating account:', error);
    throw error;
  }
};
