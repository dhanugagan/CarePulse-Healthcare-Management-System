import { cert, getApp, getApps, initializeApp, type App } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import fs from 'fs';
import path from 'path';

export interface VerifiedFirebaseUser {
  uid: string;
  email: string;
  emailVerified: boolean;
  name: string;
  isAdminClaim: boolean;
}

export function loadFirebaseAppletConfig(): {
  projectId: string;
  firestoreDatabaseId: string;
  storageBucket: string;
} {
  const configPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
  if (!fs.existsSync(configPath)) {
    return { projectId: '', firestoreDatabaseId: '', storageBucket: '' };
  }
  try {
    const raw = JSON.parse(fs.readFileSync(configPath, 'utf8')) as {
      projectId?: string;
      firestoreDatabaseId?: string;
      storageBucket?: string;
    };
    return {
      projectId: String(raw.projectId || ''),
      firestoreDatabaseId: String(raw.firestoreDatabaseId || ''),
      storageBucket: String(raw.storageBucket || ''),
    };
  } catch {
    return { projectId: '', firestoreDatabaseId: '', storageBucket: '' };
  }
}

export function hasServiceAccountCredentials(): boolean {
  return Boolean(
    process.env.FIREBASE_CLIENT_EMAIL?.trim() &&
      process.env.FIREBASE_PRIVATE_KEY?.trim()
  );
}

export function getOrInitFirebaseAdminApp(): App | null {
  const cfg = loadFirebaseAppletConfig();
  const projectId = (process.env.FIREBASE_PROJECT_ID || cfg.projectId || '').trim();
  if (!projectId || projectId === 'remixed-project-id') {
    return null;
  }

  if (getApps().length > 0) {
    return getApp();
  }

  if (hasServiceAccountCredentials()) {
    const privateKey = process.env.FIREBASE_PRIVATE_KEY!.replace(/\\n/g, '\n');
    return initializeApp({
      credential: cert({
        projectId,
        clientEmail: process.env.FIREBASE_CLIENT_EMAIL!.trim(),
        privateKey,
      }),
      projectId,
      storageBucket: cfg.storageBucket || undefined,
    });
  }

  // Zero-IAM fallback: sufficient for verifyIdToken(token) on Starter Tier projects
  return initializeApp({ projectId });
}

export async function verifyFirebaseBearerToken(
  token: string
): Promise<VerifiedFirebaseUser | null> {
  const app = getOrInitFirebaseAdminApp();
  if (!app) {
    return null;
  }

  try {
    const decoded = await getAuth(app).verifyIdToken(token);
    return {
      uid: decoded.uid,
      email: String(decoded.email || ''),
      emailVerified: Boolean(decoded.email_verified),
      name: String(decoded.name || decoded.email || 'CarePulse User'),
      isAdminClaim: decoded.admin === true,
    };
  } catch {
    return null;
  }
}

export function isVerifiedAdminEmail(user: VerifiedFirebaseUser): boolean {
  const configuredAdminEmail = (process.env.ADMIN_EMAIL || 'dhanushudedar@gmail.com')
    .trim()
    .toLowerCase();
  return (
    user.emailVerified &&
    (user.isAdminClaim || user.email.toLowerCase() === configuredAdminEmail)
  );
}
