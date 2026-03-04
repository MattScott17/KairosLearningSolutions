import { db } from '../firebase/config';
import { collection, addDoc, getDocs, query, where, orderBy, updateDoc, doc } from 'firebase/firestore';

const STUDENTS_COLLECTION = 'students';

/**
 * Add a new student
 */
export const addStudent = async (name, addedBy) => {
  try {
    // Check if student already exists (case-insensitive)
    const q = query(collection(db, STUDENTS_COLLECTION));
    const querySnapshot = await getDocs(q);

    const exists = querySnapshot.docs.some(
      doc => doc.data().name.toLowerCase() === name.toLowerCase().trim()
    );

    if (exists) {
      throw new Error('Student with this name already exists');
    }

    const student = {
      name: name.trim(),
      addedBy,
      isActive: true,
      createdAt: new Date().toISOString()
    };

    const docRef = await addDoc(collection(db, STUDENTS_COLLECTION), student);

    return {
      id: docRef.id,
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
    // Return empty array if there's an error (like missing index)
    return [];
  }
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
    return [];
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
