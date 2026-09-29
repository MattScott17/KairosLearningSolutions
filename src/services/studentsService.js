import { db } from '../firebase/config';
import { collection, getDocs, query, where, orderBy, updateDoc, doc, runTransaction, onSnapshot } from 'firebase/firestore';

const STUDENTS_COLLECTION = 'students';

// Mirrors findOrCreateStudentForLead's MAX_STUDENT_SLUG_ATTEMPTS
// (functions/index.js) so both creation paths share one slug scheme.
const MAX_STUDENT_SLUG_ATTEMPTS = 20;

const normalizeStudentName = (name) => String(name || '').trim().toLowerCase().replace(/\s+/g, ' ');

/**
 * Add a new student
 */
export const addStudent = async (firstName, lastName, addedBy) => {
  try {
    const trimmedFirst = firstName.trim();
    const trimmedLast = lastName.trim();
    const fullName = `${trimmedFirst} ${trimmedLast}`;
    // The name becomes part of the doc id, and "/" there is a path
    // separator — it would produce an invalid or nested doc path.
    if (fullName.includes('/')) {
      throw new Error('Student name cannot contain "/"');
    }
    const baseSlug = fullName.toLowerCase().replace(/\s+/g, '-');

    const student = {
      name: fullName,
      firstName: trimmedFirst,
      lastName: trimmedLast,
      addedBy,
      isActive: true,
      createdAt: new Date().toISOString()
    };

    // Atomically find a free slug and create it, so two concurrent adds for
    // the same name can't both succeed. A slug held by an archived student,
    // or by an active student who has since been renamed, belongs to a
    // different record (with its own waiver, DOB and time entries) — never
    // overwrite it; try the next suffix instead, the same way
    // findOrCreateStudentForLead does server-side.
    const docId = await runTransaction(db, async (transaction) => {
      for (let suffix = 0; suffix < MAX_STUDENT_SLUG_ATTEMPTS; suffix += 1) {
        const candidateId = suffix === 0 ? baseSlug : `${baseSlug}-${suffix + 1}`;
        const candidateRef = doc(db, STUDENTS_COLLECTION, candidateId);
        const candidateSnap = await transaction.get(candidateRef);

        if (!candidateSnap.exists()) {
          transaction.set(candidateRef, student);
          return candidateId;
        }

        const candidateData = candidateSnap.data();
        if (candidateData.isActive && normalizeStudentName(candidateData.name) === normalizeStudentName(fullName)) {
          throw new Error('Student with this name already exists');
        }
      }
      throw new Error('Could not find an available student record slot');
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
