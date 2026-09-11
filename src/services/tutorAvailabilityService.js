import { db, functions } from '../firebase/config';
import { doc, getDoc } from 'firebase/firestore';
import { httpsCallable } from 'firebase/functions';
import { getCurrentDeviceId } from './authService';

const TUTOR_AVAILABILITY_COLLECTION = 'tutorAvailability';

// tutorAvailability writes are Cloud-Functions-only (see firestore.rules) —
// unlike rates/students, this collection carries a per-document "only this
// employee or an owner may write" identity requirement that an open
// Firestore rule can't enforce. updateTutorAvailability verifies the
// caller server-side (assertActiveEmployeeSession for a self-edit,
// getAuthorizedOwner for an owner editing on a tutor's behalf).
const updateTutorAvailabilityCallable = httpsCallable(functions, 'updateTutorAvailability');

const DEFAULT_AVAILABILITY = {
  weeklyAvailability: { mon: [], tue: [], wed: [], thu: [], fri: [], sat: [], sun: [] },
  subjects: [],
  updatedAt: null
};

/**
 * Get a tutor's availability/subjects. Reads are direct/public, matching
 * the rates/students collections. A read failure (network blip, etc.) is
 * rethrown rather than silently treated as "no availability set" — the
 * caller saves weeklyAvailability/subjects as one merged unit, so mistaking
 * a failed read for a genuinely-empty record would let a subsequent save
 * wipe out an existing schedule that was never actually loaded.
 */
export const getTutorAvailability = async (employeeId) => {
  const availabilityRef = doc(db, TUTOR_AVAILABILITY_COLLECTION, employeeId);
  const availabilityDoc = await getDoc(availabilityRef);

  if (availabilityDoc.exists()) {
    return { employeeId, ...availabilityDoc.data() };
  }

  return { employeeId, ...DEFAULT_AVAILABILITY };
};

/**
 * Update a tutor's availability/subjects. currentUser is whoever is
 * signed in on this device — if they're the tutor themself, the Cloud
 * Function's assertActiveEmployeeSession check passes; otherwise it falls
 * back to an owner-authorization check.
 */
export const updateTutorAvailability = async (employeeId, { weeklyAvailability, subjects }, currentUser) => {
  const response = await updateTutorAvailabilityCallable({
    employeeId,
    weeklyAvailability,
    subjects,
    deviceId: currentUser ? getCurrentDeviceId() : null,
    ownerUserId: currentUser?.id || null
  });
  return response.data;
};
