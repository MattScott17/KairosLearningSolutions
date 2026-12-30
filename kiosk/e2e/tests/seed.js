// Direct Firestore access for the specs, emulator only. Buttons are pressed in
// the browser; this is how a test sets up people and checks what was saved.
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const admin = require('firebase-admin');
const { getFirestore } = require('firebase-admin/firestore');

const HOST = '127.0.0.1:8080';
let store = null;

export const db = () => {
  if (!store) {
    process.env.FIRESTORE_EMULATOR_HOST = HOST;
    store = getFirestore(admin.initializeApp({ projectId: 'kairostimetracker' }, 'button-specs'));
  }
  return store;
};

let counter = 0;
// Unique per call, so a retry never meets the first attempt's records.
export const unique = () => {
  counter += 1;
  return `${Date.now().toString(36)}${counter}`;
};

// PINs are the document id in `pins`, so take one nobody holds.
const freePin = async () => {
  for (;;) {
    const pin = String(2000 + Math.floor(Math.random() * 7999));
    if (!(await db().collection('pins').doc(pin).get()).exists) return pin;
  }
};

export const seedPerson = async ({ name, role = 'employee', isTutor = false, isActive = true } = {}) => {
  const tag = unique();
  const person = { id: `btn_${tag}`, name: name || `Button Person ${tag}`, pin: await freePin() };
  await db().collection('users').doc(person.id).set({
    name: person.name, role, isTutor, isActive, email: null, createdAt: new Date().toISOString()
  });
  await db().collection('pins').doc(person.pin).set({ userId: person.id, createdAt: new Date().toISOString() });
  return person;
};

export const seedStudent = async (name) => {
  const tag = unique();
  const fullName = name || `Button Kid ${tag}`;
  const [firstName, ...rest] = fullName.split(' ');
  const id = `btn_kid_${tag}`;
  await db().collection('students').doc(id).set({
    name: fullName, firstName, lastName: rest.join(' '), isActive: true, createdAt: new Date().toISOString()
  });
  return { id, name: fullName };
};

export const seedEntry = async (person, fields) => {
  const ref = await db().collection('timeEntries').add({
    employeeId: person.id, employeeName: person.name, type: 'teaching', studentId: null, studentName: null,
    notes: '', isAutoClockOut: false, edits: [], createdAt: new Date().toISOString(), ...fields
  });
  return ref.id;
};

export const entriesFor = async (personId) => {
  const snap = await db().collection('timeEntries').where('employeeId', '==', personId).get();
  return snap.docs.map((doc) => ({ id: doc.id, ...doc.data() }))
    .sort((a, b) => a.clockIn.localeCompare(b.clockIn));
};

export const getDoc = async (collection, id) => (await db().collection(collection).doc(id).get()).data();
