import { initializeApp } from 'firebase/app';
import { getFirestore } from 'firebase/firestore';
import { getFunctions } from 'firebase/functions';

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

export default app;
