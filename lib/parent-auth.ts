"use client";

import { getApp, getApps, initializeApp } from "firebase/app";
import {
  connectAuthEmulator,
  getAuth,
  isSignInWithEmailLink,
  onAuthStateChanged,
  sendSignInLinkToEmail,
  signInWithEmailLink,
  signOut,
  type Auth,
  type User,
} from "firebase/auth";

// Parents sign in to /portal with an emailed link (never a password). This is the same Firebase
// project the kiosk uses, so a parent login works on either. Only Auth is loaded here; data comes
// from the kiosk's callables through lib/kiosk-functions.ts with the signed-in parent's ID token.
// The web config is public by design (Firebase checks authorized domains and the callables check
// the parent), and NEXT_PUBLIC_FIREBASE_* can point a build somewhere else.
const config = {
  apiKey: process.env.NEXT_PUBLIC_FIREBASE_API_KEY || "AIzaSyCWBW8HfUTl4R39j3JSkTacvFKdz2oGRO0",
  authDomain: process.env.NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN || "kairostimetracker.firebaseapp.com",
  projectId: process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID || "kairostimetracker",
  appId: process.env.NEXT_PUBLIC_FIREBASE_APP_ID || "1:681323759611:web:8b58d9993881ea412f6d5e",
};

// Kept between "send me a link" and opening it, so a parent on the same device isn't asked again.
const EMAIL_KEY = "parentPortalEmailForSignIn";

let auth: Auth | null = null;
function parentAuth() {
  if (auth) return auth;
  const app = getApps().length ? getApp() : initializeApp(config);
  auth = getAuth(app);
  const emulator = process.env.NEXT_PUBLIC_FIREBASE_AUTH_EMULATOR;
  if (emulator) connectAuthEmulator(auth, emulator, { disableWarnings: true });
  return auth;
}

const portalUrl = () => `${window.location.origin}/portal`;

export async function sendPortalLink(email: string) {
  const trimmed = email.trim();
  await sendSignInLinkToEmail(parentAuth(), trimmed, { url: portalUrl(), handleCodeInApp: true });
  try {
    window.localStorage.setItem(EMAIL_KEY, trimmed);
  } catch {
    /* storage can be blocked; the parent is asked for the email again */
  }
}

export const isPortalLink = (href = window.location.href) => isSignInWithEmailLink(parentAuth(), href);

export function rememberedEmail() {
  try {
    return window.localStorage.getItem(EMAIL_KEY) || "";
  } catch {
    return "";
  }
}

export async function finishPortalSignIn(email: string, href = window.location.href) {
  await signInWithEmailLink(parentAuth(), email.trim(), href);
  try {
    window.localStorage.removeItem(EMAIL_KEY);
  } catch {
    /* nothing to clean up */
  }
  // Drop the one-time code from the address bar and history.
  window.history.replaceState(null, "", "/portal");
}

export const watchParent = (cb: (user: User | null) => void) => onAuthStateChanged(parentAuth(), cb);
export const signOutParent = () => signOut(parentAuth());

/** The signed-in parent's ID token for an authenticated callable, or null when signed out. */
export async function parentToken() {
  const user = parentAuth().currentUser;
  return user ? user.getIdToken() : null;
}
