/**
 * IntelliCross Firebase Initialization
 * ====================================
 * Reads ALL Firebase config strictly from VITE_FIREBASE_* environment variables.
 * Never hardcodes credentials. Uses silent Anonymous Authentication.
 * Gracefully degrades to local offline/demo store when credentials are not yet set.
 */

import { initializeApp, getApps, type FirebaseApp } from 'firebase/app';
import { getFirestore, type Firestore } from 'firebase/firestore';
import { getAuth, signInAnonymously, onAuthStateChanged, type Auth, type User } from 'firebase/auth';

export const USE_FIREBASE =
  (import.meta.env?.VITE_USE_FIREBASE ?? 'true').toString().toLowerCase() !== 'false';

export const ADMIN_PASSCODE = (import.meta.env?.VITE_ADMIN_PASSCODE ?? '').toString();

const adminFlag = (import.meta.env?.VITE_ENABLE_ADMIN ?? 'true').toString().toLowerCase();
export const ADMIN_ENABLED = import.meta.env.PROD
  ? adminFlag === 'true' && ADMIN_PASSCODE.trim().length > 0
  : adminFlag !== 'false';

export interface FirebaseConfigState {
  configured: boolean;
  projectId: string;
  missingKeys: string[];
}

function readFirebaseConfig() {
  const env = (import.meta.env ?? {}) as Record<string, string | undefined>;
  const config = {
    apiKey: env.VITE_FIREBASE_API_KEY || '',
    authDomain: env.VITE_FIREBASE_AUTH_DOMAIN || '',
    projectId: env.VITE_FIREBASE_PROJECT_ID || '',
    messagingSenderId: env.VITE_FIREBASE_MESSAGING_SENDER_ID || '',
    appId: env.VITE_FIREBASE_APP_ID || '',
    measurementId: env.VITE_FIREBASE_MEASUREMENT_ID || undefined,
  };

  const requiredKeys: Array<keyof typeof config> = [
    'apiKey',
    'authDomain',
    'projectId',
    'messagingSenderId',
    'appId',
  ];

  const missingKeys = requiredKeys.filter((k) => {
    const val = config[k];
    return !val || val.includes('your_') || val.includes('placeholder');
  });

  return {
    config,
    configured: USE_FIREBASE && missingKeys.length === 0,
    missingKeys,
  };
}

const parsed = readFirebaseConfig();

let app: FirebaseApp | null = null;
let db: Firestore | null = null;
let auth: Auth | null = null;

if (parsed.configured) {
  try {
    app = getApps().length > 0 ? getApps()[0] : initializeApp(parsed.config);
    db = getFirestore(app);
    auth = getAuth(app);
  } catch (err) {
    console.warn('[IntelliCross] Firebase initialization failed, using local mode:', err);
    app = null;
    db = null;
    auth = null;
  }
}

export const firebaseApp = app;
export const firestoreDb = db;
export const firebaseAuth = auth;

export function getFirebaseStatus(): FirebaseConfigState {
  return {
    configured: Boolean(db && auth && parsed.configured),
    projectId: parsed.config.projectId || 'not-configured',
    missingKeys: parsed.missingKeys,
  };
}

let cachedUid: string | null = null;
let anonymousAuthPromise: Promise<string> | null = null;

export function ensureAnonymousAuth(): Promise<string> {
  if (!auth) {
    let localUid = typeof window !== 'undefined' ? localStorage.getItem('ic_local_uid') : null;
    if (!localUid) {
      localUid = `local-${Math.random().toString(36).slice(2, 10)}`;
      if (typeof window !== 'undefined') localStorage.setItem('ic_local_uid', localUid);
    }
    cachedUid = localUid;
    return Promise.resolve(localUid);
  }

  if (auth.currentUser?.uid) {
    cachedUid = auth.currentUser.uid;
    return Promise.resolve(auth.currentUser.uid);
  }

  if (anonymousAuthPromise) return anonymousAuthPromise;

  anonymousAuthPromise = new Promise<string>((resolve) => {
    const unsubscribe = onAuthStateChanged(auth!, async (user: User | null) => {
      unsubscribe();
      if (user) {
        cachedUid = user.uid;
        resolve(user.uid);
        return;
      }
      try {
        const cred = await signInAnonymously(auth!);
        cachedUid = cred.user.uid;
        resolve(cred.user.uid);
      } catch (err) {
        console.warn('[IntelliCross] Silent anonymous sign-in failed, using local UID:', err);
        const fallback = `anon-fallback-${Math.random().toString(36).slice(2, 10)}`;
        cachedUid = fallback;
        resolve(fallback);
      }
    });
  }).finally(() => {
    anonymousAuthPromise = null;
  });
  return anonymousAuthPromise;
}

export function getCurrentUid(): string | null {
  return auth?.currentUser?.uid ?? cachedUid;
}
