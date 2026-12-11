import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { onAuthStateChanged, signInWithPopup, signOut } from 'firebase/auth';
import { auth, googleProvider } from '@/src/lib/firebase';
import {
  fetchChamberInfo,
  handleClinicApiRequest,
  resolveClinicStaffUser,
} from '@/src/lib/clinicFirestoreApi';
import type { AuthUser, ChamberInfo } from '@/src/types/clinic';

interface AuthContextValue {
  user: AuthUser | null;
  chamber: ChamberInfo | null;
  loading: boolean;
  signingIn: boolean;
  authError: string | null;
  clearAuthError: () => void;
  signInWithGoogle: () => Promise<void>;
  logout: () => Promise<void>;
  apiFetch: (url: string, init?: RequestInit) => Promise<Response>;
  refreshStatus: () => Promise<void>;
}

const DEFAULT_CHAMBER: ChamberInfo = {
  chamber_name: 'Masud Homeo Chamber',
  chamber_name_bn: 'মাসুদ হোমিও চেম্বার',
  doctor_name: 'Dr. Mazharul Islam Masud',
  doctor_name_bn: 'ডা. মাজহারুল ইসলাম মাসুদ',
  qualifications: 'DHMS (Dhaka), BHMS',
};

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [chamber, setChamber] = useState<ChamberInfo | null>(DEFAULT_CHAMBER);
  const [loading, setLoading] = useState<boolean>(true);
  const [signingIn, setSigningIn] = useState<boolean>(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const userRef = useRef<AuthUser | null>(null);

  useEffect(() => {
    userRef.current = user;
  }, [user]);

  const clearAuthError = useCallback(() => {
    setAuthError(null);
  }, []);

  const refreshStatus = useCallback(async () => {
    if (!userRef.current) return;
    try {
      const info = await fetchChamberInfo();
      setChamber(info);
    } catch {
      // keep existing chamber info
    }
  }, []);

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, async (fbUser) => {
      if (!fbUser) {
        setUser(null);
        setLoading(false);
        setSigningIn(false);
        return;
      }

      try {
        const resolved = await resolveClinicStaffUser(fbUser);
        setUser(resolved);
        setAuthError(null);
        try {
          const info = await fetchChamberInfo();
          setChamber(info);
        } catch {
          setChamber(DEFAULT_CHAMBER);
        }
      } catch (err) {
        const msg =
          err instanceof Error
            ? err.message
            : 'Unable to authorize this Google account for Masud Homeo Chamber.';
        setAuthError(msg);
        setUser(null);
        await signOut(auth).catch(() => undefined);
      } finally {
        setLoading(false);
        setSigningIn(false);
      }
    });

    return () => unsubscribe();
  }, []);

  const signInWithGoogle = useCallback(async () => {
    setAuthError(null);
    setSigningIn(true);
    try {
      await signInWithPopup(auth, googleProvider);
    } catch (err) {
      setSigningIn(false);
      if (err && typeof err === 'object' && 'code' in err) {
        const code = String((err as { code?: string }).code);
        if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
          return;
        }
        if (code === 'auth/popup-blocked') {
          setAuthError('Pop-up was blocked by your browser. Please allow pop-ups and try again.');
          return;
        }
        if (code === 'auth/unauthorized-domain') {
          setAuthError(
            'This domain is not authorized in Firebase Authentication. Add it under Firebase Console → Authentication → Settings → Authorized domains.'
          );
          return;
        }
      }
      setAuthError(err instanceof Error ? err.message : 'Google Sign-In failed. Please try again.');
    }
  }, []);

  const logout = useCallback(async () => {
    setAuthError(null);
    await signOut(auth).catch(() => undefined);
    setUser(null);
  }, []);

  const apiFetch = useCallback(async (url: string, init?: RequestInit): Promise<Response> => {
    const currentUser = userRef.current;
    if (!currentUser) {
      return new Response(JSON.stringify({ error: 'Authentication required.' }), {
        status: 401,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    return handleClinicApiRequest(url, init, currentUser);
  }, []);

  return (
    <AuthContext.Provider
      value={{
        user,
        chamber,
        loading,
        signingIn,
        authError,
        clearAuthError,
        signInWithGoogle,
        logout,
        apiFetch,
        refreshStatus,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
