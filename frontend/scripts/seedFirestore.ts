/**
 * One-Time Idempotent Firestore Seed Script
 * =========================================
 * Seeds hospitals, signals, corridors, vehicles, alerts, incidents,
 * classRegistry, datasets, models, and modelEvaluations into Firebase project intellicross-56608.
 *
 * Uses your VITE_FIREBASE_* environment variables + Anonymous Auth (never requires a service account key!).
 *
 * Usage:
 *   cd frontend
 *   # Make sure .env.local contains VITE_FIREBASE_* variables
 *   npm run seed
 */

import { initializeApp } from 'firebase/app';
import { getAuth, signInAnonymously } from 'firebase/auth';
import { getFirestore, doc, setDoc } from 'firebase/firestore';
import { readFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  SEED_ALERTS,
  SEED_CLASS_REGISTRY,
  SEED_CORRIDORS,
  SEED_DATASETS,
  SEED_EVALUATIONS,
  SEED_HOSPITALS,
  SEED_INCIDENTS,
  SEED_MODELS,
  SEED_SIGNALS,
  SEED_VEHICLES,
} from '../src/lib/seedData';

function loadEnvFile() {
  const candidates = ['.env.local', '.env'];
  for (const file of candidates) {
    const full = resolve(process.cwd(), file);
    if (!existsSync(full)) continue;
    const content = readFileSync(full, 'utf8');
    for (const line of content.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) continue;
      const eq = trimmed.indexOf('=');
      if (eq < 0) continue;
      const key = trimmed.slice(0, eq).trim();
      const val = trimmed.slice(eq + 1).trim();
      if (!process.env[key]) process.env[key] = val;
    }
  }
}

async function main() {
  loadEnvFile();

  const firebaseConfig = {
    apiKey: process.env.VITE_FIREBASE_API_KEY,
    authDomain: process.env.VITE_FIREBASE_AUTH_DOMAIN,
    projectId: process.env.VITE_FIREBASE_PROJECT_ID || 'intellicross-56608',
    messagingSenderId: process.env.VITE_FIREBASE_MESSAGING_SENDER_ID,
    appId: process.env.VITE_FIREBASE_APP_ID,
  };

  if (!firebaseConfig.apiKey || firebaseConfig.apiKey.includes('your_')) {
    console.error('❌ Missing VITE_FIREBASE_* variables in frontend/.env.local.');
    console.error('Copy frontend/.env.example to frontend/.env.local and fill in your Firebase Web App config.');
    process.exit(1);
  }

  console.log(`🔥 Connecting to Firebase project: ${firebaseConfig.projectId}`);
  const app = initializeApp(firebaseConfig);
  const auth = getAuth(app);
  const db = getFirestore(app);

  const cred = await signInAnonymously(auth);
  console.log(`✅ Signed in anonymously (uid: ${cred.user.uid})`);

  // Register seed runner as admin profile in users collection (needed for Firestore rules on admin collections)
  await setDoc(
    doc(db, 'users', cred.user.uid),
    {
      uid: cred.user.uid,
      role: 'admin',
      language: 'en',
      textSize: 'normal',
      simpleMode: true,
      reduceMotion: false,
      darkMode: true,
      voiceHelpEnabled: false,
      updatedAt: new Date().toISOString(),
    },
    { merge: true }
  );

  const collections: Array<[string, Array<{ id: string }>]> = [
    ['corridors', SEED_CORRIDORS],
    ['signals', SEED_SIGNALS],
    ['hospitals', SEED_HOSPITALS],
    ['vehicles', SEED_VEHICLES],
    ['alerts', SEED_ALERTS],
    ['incidents', SEED_INCIDENTS],
    ['classRegistry', SEED_CLASS_REGISTRY],
    ['datasets', SEED_DATASETS],
    ['models', SEED_MODELS],
    ['modelEvaluations', SEED_EVALUATIONS],
  ];

  for (const [colName, docs] of collections) {
    for (const item of docs) {
      await setDoc(doc(db, colName, item.id), item, { merge: true });
    }
    console.log(`  ✓ Seeded ${docs.length} doc(s) into ${colName}`);
  }

  console.log('🎉 Firestore seed complete!');
  process.exit(0);
}

main().catch((err) => {
  console.error('❌ Seed failed:', err);
  process.exit(1);
});
