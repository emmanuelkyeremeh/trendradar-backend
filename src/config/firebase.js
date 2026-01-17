import admin from 'firebase-admin';
import dotenv from 'dotenv';

dotenv.config();

/**
 * Initialize Firebase Admin SDK for server-side operations
 * Uses service account credentials from environment variables
 */
function initializeFirebase() {
  // Prevent multiple initializations
  if (admin.apps.length > 0) {
    return admin.app();
  }

  const projectId = process.env.FIREBASE_PROJECT_ID;
  const clientEmail = process.env.FIREBASE_CLIENT_EMAIL;
  const privateKey = process.env.FIREBASE_PRIVATE_KEY?.replace(/\\n/g, '\n');

  if (!projectId || !clientEmail || !privateKey) {
    throw new Error(
      'Missing Firebase credentials. Check FIREBASE_PROJECT_ID, FIREBASE_CLIENT_EMAIL, and FIREBASE_PRIVATE_KEY in .env'
    );
  }

  try {
    const credential = admin.credential.cert({
      projectId,
      clientEmail,
      privateKey,
    });

    return admin.initializeApp({
      credential,
      projectId,
    });
  } catch (error) {
    throw new Error(`Failed to initialize Firebase: ${error.message}`);
  }
}

const app = initializeFirebase();
export const db = admin.firestore();

/**
 * Get Firestore collection reference
 * @param {string} collectionName - Name of the collection
 * @returns {FirebaseFirestore.CollectionReference}
 */
export function getCollection(collectionName) {
  return db.collection(collectionName);
}
