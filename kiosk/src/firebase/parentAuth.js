import { getAuth, connectAuthEmulator } from 'firebase/auth';
import app from './config';

// Firebase Authentication is used ONLY by the parent portal (/portal).
// Staff keep their PIN sessions and never touch this. Kept in its own module
// so the staff app's bundle doesn't pull in firebase/auth.
export const parentAuth = getAuth(app);

if (import.meta.env.VITE_USE_FIREBASE_EMULATOR === 'true') {
  connectAuthEmulator(parentAuth, 'http://127.0.0.1:9099', { disableWarnings: true });
}
