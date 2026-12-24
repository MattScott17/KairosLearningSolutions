import { httpsCallable } from 'firebase/functions';
import { functions } from '../firebase/config';
import { staffAuthArgs as authArgs } from './authService';

// Owner-only. Preview reads QuickBooks and the kiosk and changes nothing;
// run does the import (read only on the QuickBooks side, safe to repeat).
const previewCallable = httpsCallable(functions, 'previewQuickbooksImport', { timeout: 300000 });
const runCallable = httpsCallable(functions, 'runQuickbooksImport', { timeout: 540000 });

export const previewQuickbooksImport = async (currentUser) => {
  const response = await previewCallable({ ...authArgs(currentUser) });
  return response.data;
};

export const runQuickbooksImport = async (currentUser) => {
  const response = await runCallable({ ...authArgs(currentUser) });
  return response.data;
};
