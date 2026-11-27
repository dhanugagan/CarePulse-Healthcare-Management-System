import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import {
  type User,
  createUserWithEmailAndPassword,
  onAuthStateChanged,
  onIdTokenChanged,
  sendEmailVerification,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut,
  updateProfile,
} from 'firebase/auth';
import { auth, googleProvider, testFirestoreConnection } from '../lib/firebase';
import { firestoreService } from '../lib/firestoreService';
import { setAuthToken } from '../lib/api';
import type { AuthSessionUser, PatientRecord } from '../types/carepulse';

const BOOTSTRAP_ADMIN_EMAIL = 'dhanushudedar@gmail.com';

interface AuthContextValue {
  user: AuthSessionUser | null;
  authReady: boolean;
  signInWithGoogle: () => Promise<AuthSessionUser>;
  signInWithEmail: (email: string, password: string) => Promise<AuthSessionUser>;
  signUpWithEmail: (name: string, email: string, password: string) => Promise<AuthSessionUser>;
  updatePatientInSession: (patient: PatientRecord) => void;
  refreshSession: () => Promise<void>;
  logout: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

async function resolveSessionUser(firebaseUser: User): Promise<AuthSessionUser> {
  const idToken = await firebaseUser.getIdToken();
  setAuthToken(idToken);

  const email = (firebaseUser.email || '').toLowerCase();
  const emailVerified = Boolean(firebaseUser.emailVerified);
  let isAdmin = emailVerified && email === BOOTSTRAP_ADMIN_EMAIL;

  if (!isAdmin && emailVerified) {
    isAdmin = await firestoreService.checkIsAdminDoc(firebaseUser.uid);
  }

  if (isAdmin) {
    try {
      await firestoreService.ensureAdminRoleDoc(firebaseUser.uid, email);
      await firestoreService.ensureDoctorsSeededByAdmin();
    } catch {
      // ignore if rules/network busy
    }
  }

  let patient: PatientRecord | null = null;
  if (emailVerified) {
    try {
      patient = await firestoreService.getPatientByUid(firebaseUser.uid);
    } catch {
      patient = null;
    }
  }

  return {
    uid: firebaseUser.uid,
    email: firebaseUser.email || '',
    emailVerified,
    name: patient?.fullName || firebaseUser.displayName || firebaseUser.email || 'CarePulse User',
    isAdmin,
    patient,
  };
}

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<AuthSessionUser | null>(null);
  const [authReady, setAuthReady] = useState(false);

  useEffect(() => {
    void testFirestoreConnection();

    const unsubToken = onIdTokenChanged(auth, async (fbUser) => {
      if (fbUser) {
        const token = await fbUser.getIdToken();
        setAuthToken(token);
      } else {
        setAuthToken(null);
      }
    });

    const unsubAuth = onAuthStateChanged(auth, async (fbUser) => {
      if (!fbUser) {
        setAuthToken(null);
        setUser(null);
        setAuthReady(true);
        return;
      }
      try {
        const resolved = await resolveSessionUser(fbUser);
        setUser(resolved);
      } catch {
        setUser(null);
      } finally {
        setAuthReady(true);
      }
    });

    return () => {
      unsubToken();
      unsubAuth();
    };
  }, []);

  const signInWithGoogle = useCallback(async () => {
    const cred = await signInWithPopup(auth, googleProvider);
    const resolved = await resolveSessionUser(cred.user);
    setUser(resolved);
    return resolved;
  }, []);

  const signInWithEmail = useCallback(async (email: string, password: string) => {
    const cred = await signInWithEmailAndPassword(auth, email, password);
    const resolved = await resolveSessionUser(cred.user);
    setUser(resolved);
    return resolved;
  }, []);

  const signUpWithEmail = useCallback(async (name: string, email: string, password: string) => {
    const cred = await createUserWithEmailAndPassword(auth, email, password);
    if (name.trim()) {
      await updateProfile(cred.user, { displayName: name.trim() });
    }
    if (!cred.user.emailVerified) {
      await sendEmailVerification(cred.user);
    }
    const resolved = await resolveSessionUser(cred.user);
    setUser(resolved);
    return resolved;
  }, []);

  const updatePatientInSession = useCallback((patient: PatientRecord) => {
    setUser((prev) =>
      prev ? { ...prev, name: patient.fullName, patient } : prev
    );
  }, []);

  const refreshSession = useCallback(async () => {
    const current = auth.currentUser;
    if (!current) {
      setUser(null);
      setAuthToken(null);
      return;
    }
    await current.reload();
    const resolved = await resolveSessionUser(current);
    setUser(resolved);
  }, []);

  const logout = useCallback(async () => {
    await signOut(auth);
    setAuthToken(null);
    setUser(null);
  }, []);

  return (
    <AuthContext.Provider
      value={{
        user,
        authReady,
        signInWithGoogle,
        signInWithEmail,
        signUpWithEmail,
        updatePatientInSession,
        refreshSession,
        logout,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used inside AuthProvider');
  }
  return ctx;
}
