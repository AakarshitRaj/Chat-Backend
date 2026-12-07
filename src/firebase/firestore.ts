import { applicationDefault, getApps, initializeApp } from 'firebase-admin/app';
import { Firestore, getFirestore } from 'firebase-admin/firestore';
import type { Env } from '../config/env';

export function createFirestore(env: Env): Firestore {
  if (getApps().length === 0) {
    if (env.FIRESTORE_EMULATOR_HOST) {
      initializeApp({ projectId: env.FIREBASE_PROJECT_ID });
    } else {
      initializeApp({ credential: applicationDefault(), projectId: env.FIREBASE_PROJECT_ID });
    }
  }
  const db = getFirestore();
  try {
    db.settings({ ignoreUndefinedProperties: true });
  } catch {

  }
  return db;
}
