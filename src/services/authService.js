import { db } from '../firebase/config';
import { collection, addDoc, getDocs, query, where, doc, getDoc } from 'firebase/firestore';

const USERS_COLLECTION = 'users';

/**
 * Create a new user account
 */
export const createAccount = async (name, pin) => {
  try {
    // Check if PIN already exists
    const q = query(collection(db, USERS_COLLECTION), where('pin', '==', pin));
    const querySnapshot = await getDocs(q);

    if (!querySnapshot.empty) {
      throw new Error('PIN already exists. Please choose a different PIN.');
    }

    // Create user
    const userRef = await addDoc(collection(db, USERS_COLLECTION), {
      name: name.trim(),
      pin: pin,
      role: 'employee',
      isActive: true,
      createdAt: new Date().toISOString()
    });

    const user = {
      id: userRef.id,
      name: name.trim(),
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
