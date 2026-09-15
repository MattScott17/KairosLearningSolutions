import { initializeApp } from 'firebase/app';
import { getFirestore, connectFirestoreEmulator } from 'firebase/firestore';
import { getFunctions, connectFunctionsEmulator } from 'firebase/functions';

const firebaseConfig = {
  apiKey: "AIzaSyCWBW8HfUTl4R39j3JSkTacvFKdz2oGRO0",
  authDomain: "kairostimetracker.firebaseapp.com",
  projectId: "kairostimetracker",
  storageBucket: "kairostimetracker.firebasestorage.app",
  messagingSenderId: "681323759611",
  appId: "1:681323759611:web:8b58d9993881ea412f6d5e",
  measurementId: "G-6YE5GJX3EG"
};

// Initialize Firebase
const app = initializeApp(firebaseConfig);

// Initialize Firestore
export const db = getFirestore(app);
export const functions = getFunctions(app);

// Only true when explicitly opted into (the Playwright test config sets
// this) — every other build (dev, prod) talks to the real
// kairostimetracker project exactly as before. This is what lets the e2e
// suite exercise real clock-in/out, account creation, etc. against an
// isolated, disposable local emulator instead of writing test data into
// the real business's production Firestore.
if (import.meta.env.VITE_USE_FIREBASE_EMULATOR === 'true') {
  connectFirestoreEmulator(db, '127.0.0.1', 8080);
  connectFunctionsEmulator(functions, '127.0.0.1', 5001);
}

export default app;
