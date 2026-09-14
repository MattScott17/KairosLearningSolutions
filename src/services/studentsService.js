import { db } from '../firebase/config';
import { collection, getDocs, query, where, orderBy, updateDoc, doc, runTransaction, onSnapshot } from 'firebase/firestore';

const STUDENTS_COLLECTION = 'students';

/**
 * Add a new student
 */
export const addStudent = async (firstName, lastName, addedBy) => {
  try {
    const fullName = `${firstName.trim()} ${lastName.trim()}`;
    const docId = fullName.toLowerCase().replace(/\s+/g, '-');
    const studentRef = doc(db, STUDENTS_COLLECTION, docId);

    const student = {
      name: fullName,
      firstName: firstName.trim(),
      lastName: lastName.trim(),
      addedBy,
      isActive: true,
      createdAt: new Date().toISOString()
    };

    // Atomically check-and-set so two concurrent adds for the same name
    // can't both succeed (last write silently winning with no error).
    await runTransaction(db, async (transaction) => {
      const existingSnap = await transaction.get(studentRef);
      if (existingSnap.exists() && existingSnap.data().isActive) {
        throw new Error('Student with this name already exists');
      }

      transaction.set(studentRef, student);
    });

    return {
      id: docId,
      ...student
    };
  } catch (error) {
    console.error('Error adding student:', error);
    throw error;
  }
};

/**
 * Get all active students
 */
export const getActiveStudents = async () => {
  try {
    const q = query(
      collection(db, STUDENTS_COLLECTION),
      where('isActive', '==', true),
      orderBy('name', 'asc')
    );

    const querySnapshot = await getDocs(q);
    const students = querySnapshot.docs.map(doc => ({
      id: doc.id,
      ...doc.data()
    }));

    return students;
  } catch (error) {
    console.error('Error getting students:', error);
    // Rethrow rather than returning [] — a silent empty list here is
    // indistinguishable from "no active students" and would make a billing
    // report or admin student list look correctly empty when the read
    // actually failed.
    throw error;
  }
};

// Live subscription: a kiosk can stay open for a long shift, and a
// one-shot-fetched student list would keep a since-archived student
// selectable (and submittable on a clock-in) until the page remounts.
export const subscribeToActiveStudents = (callback) => {
  const q = query(
    collection(db, STUDENTS_COLLECTION),
    where('isActive', '==', true),
    orderBy('name', 'asc')
  );

  return onSnapshot(q, (snapshot) => {
    callback(snapshot.docs.map((docSnap) => ({ id: docSnap.id, ...docSnap.data() })));
  }, (error) => {
    console.error('Active students subscription error:', error);
  });
};

/**
 * Get all students (active and archived) for admin management
 */
export const getAllStudents = async () => {
  try {
    const q = query(
      collection(db, STUDENTS_COLLECTION),
      orderBy('name', 'asc')
    );
    const querySnapshot = await getDocs(q);
    return querySnapshot.docs.map(doc => ({
      id: doc.id,
      ...doc.data()
    }));
  } catch (error) {
    console.error('Error getting all students:', error);
    // Rethrow rather than returning [] — see getActiveStudents above.
    throw error;
  }
};

/**
 * Archive a student (soft delete)
 */
export const archiveStudent = async (studentId) => {
  try {
    const studentRef = doc(db, STUDENTS_COLLECTION, studentId);
    await updateDoc(studentRef, {
      isActive: false
    });
  } catch (error) {
    console.error('Error archiving student:', error);
    throw error;
  }
};

/**
 * Rename a student (correct a typo'd name entered at creation). Only the
 * display name fields are updated — the doc's id (derived from the
 * original name at creation) intentionally stays put, and past time
 * entries keep their own already-stored studentName so historical records
 * aren't silently rewritten.
 */
export const renameStudent = async (studentId, firstName, lastName) => {
  try {
    const trimmedFirst = firstName.trim();
    const trimmedLast = lastName.trim();
    if (!trimmedFirst || !trimmedLast) {
      throw new Error('First and last name are required');
    }
    const studentRef = doc(db, STUDENTS_COLLECTION, studentId);
    await updateDoc(studentRef, {
      name: `${trimmedFirst} ${trimmedLast}`,
      firstName: trimmedFirst,
      lastName: trimmedLast
    });
  } catch (error) {
    console.error('Error renaming student:', error);
    throw error;
  }
};

/**
 * Reactivate a student
 */
export const reactivateStudent = async (studentId) => {
  try {
    const studentRef = doc(db, STUDENTS_COLLECTION, studentId);
    await updateDoc(studentRef, {
      isActive: true
    });
  } catch (error) {
    console.error('Error reactivating student:', error);
    throw error;
  }
};
