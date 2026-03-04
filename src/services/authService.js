import { db } from '../firebase/config';
import { collection, getDocs, query, where, doc, getDoc, setDoc, updateDoc } from 'firebase/firestore';

const USERS_COLLECTION = 'users';

/**
 * Create a document ID from user's name
 * Converts to lowercase and replaces spaces with underscores
 */
const createDocIdFromName = (name) => {
  return name.trim().toLowerCase().replace(/\s+/g, '_');
};

/**
 * Create a new user account
 */
export const createAccount = async (name, pin) => {
  try {
    const trimmedName = name.trim();
    const docId = createDocIdFromName(trimmedName);

    // Check if user with this name already exists
    const userDocRef = doc(db, USERS_COLLECTION, docId);
    const existingUser = await getDoc(userDocRef);

    if (existingUser.exists()) {
      throw new Error('A user with this name already exists.');
    }

    // Check if PIN already exists
    const q = query(collection(db, USERS_COLLECTION), where('pin', '==', pin));
    const querySnapshot = await getDocs(q);

    if (!querySnapshot.empty) {
      throw new Error('PIN already exists. Please choose a different PIN.');
    }

    // Create user with name as document ID
    await setDoc(userDocRef, {
      name: trimmedName,
      pin: pin,
      role: 'employee',
      isActive: true,
      createdAt: new Date().toISOString()
    });

    const user = {
      id: docId,
      name: trimmedName,
      pin: pin,
      role: 'employee'
    };

    // Store in localStorage as backup
    localStorage.setItem('currentUser', JSON.stringify(user));

    return user;
  } catch (error) {
    console.error('Error creating account:', error);
    throw error;
  }
};

/**
 * Login with PIN
 */
export const loginWithPin = async (pin) => {
  try {
    // Try Firebase first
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
    const user = {
      id: userDoc.id,
      ...userDoc.data()
    };

    // Store in localStorage
    localStorage.setItem('currentUser', JSON.stringify(user));

    return user;
  } catch (error) {
    // Fallback to localStorage if Firebase fails
    console.error('Firebase login error, trying localStorage:', error);
    const storedUser = localStorage.getItem('currentUser');
    if (storedUser) {
      const user = JSON.parse(storedUser);
      if (user.pin === pin) {
        return user;
      }
    }
    throw new Error('Invalid PIN');
  }
};

/**
 * Verify admin PIN
 */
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

/**
 * Get current user from localStorage
 */
export const getCurrentUser = () => {
  const user = localStorage.getItem('currentUser');
  return user ? JSON.parse(user) : null;
};

/**
 * Logout current user
 */
export const logout = () => {
  localStorage.removeItem('currentUser');
};

/**
 * Check if user is admin/owner
 */
export const isAdmin = (user) => {
  return user && user.role === 'owner';
};

/**
 * Get all user accounts (for admin management)
 */
export const getAllAccounts = async () => {
  try {
    const querySnapshot = await getDocs(collection(db, USERS_COLLECTION));
    return querySnapshot.docs.map(doc => ({
      id: doc.id,
      ...doc.data()
    }));
  } catch (error) {
    console.error('Error getting all accounts:', error);
    return [];
  }
};

/**
 * Deactivate a user account (soft delete)
 */
export const deactivateAccount = async (userId) => {
  try {
    const userRef = doc(db, USERS_COLLECTION, userId);
    await updateDoc(userRef, { isActive: false });
  } catch (error) {
    console.error('Error deactivating account:', error);
    throw error;
  }
};

/**
 * Reactivate a user account
 */
export const reactivateAccount = async (userId) => {
  try {
    const userRef = doc(db, USERS_COLLECTION, userId);
    await updateDoc(userRef, { isActive: true });
  } catch (error) {
    console.error('Error reactivating account:', error);
    throw error;
  }
};
