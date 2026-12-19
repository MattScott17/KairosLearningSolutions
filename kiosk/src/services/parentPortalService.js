import { httpsCallable } from 'firebase/functions';
import {
  isSignInWithEmailLink,
  onAuthStateChanged,
  sendSignInLinkToEmail,
  signInWithEmailLink,
  signOut
} from 'firebase/auth';
import { functions } from '../firebase/config';
import { parentAuth } from '../firebase/parentAuth';

// Parents sign in with an emailed link (no password). The email is kept in
// this browser between "send me a link" and clicking it, so a parent who
// opens the link on the same device isn't asked for it again.
const EMAIL_STORAGE_KEY = 'parentPortalEmailForSignIn';

const getParentOverviewCallable = httpsCallable(functions, 'getParentOverview');
const getParentCalendarCallable = httpsCallable(functions, 'getParentCalendar');

export const portalUrl = () => `${window.location.origin}/portal`;

export const sendPortalSignInLink = async (email) => {
  const trimmed = String(email || '').trim();
  await sendSignInLinkToEmail(parentAuth, trimmed, { url: portalUrl(), handleCodeInApp: true });
  window.localStorage.setItem(EMAIL_STORAGE_KEY, trimmed);
};

export const isPortalSignInLink = (href = window.location.href) => isSignInWithEmailLink(parentAuth, href);

export const getRememberedEmail = () => window.localStorage.getItem(EMAIL_STORAGE_KEY) || '';

export const completePortalSignIn = async (email, href = window.location.href) => {
  await signInWithEmailLink(parentAuth, String(email || '').trim(), href);
  window.localStorage.removeItem(EMAIL_STORAGE_KEY);
  // Drop the one-time code from the address bar and history.
  window.history.replaceState(null, '', '/portal');
};

export const watchParent = (callback) => onAuthStateChanged(parentAuth, callback);

export const signOutParent = () => signOut(parentAuth);

export const getParentOverview = async () => (await getParentOverviewCallable({})).data;

// start and end are 'YYYY-MM-DD' (at most about two months apart).
export const getParentCalendar = async (start, end) => (await getParentCalendarCallable({ start, end })).data;
