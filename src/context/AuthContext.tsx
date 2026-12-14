import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import type { Session, Subscription } from '@supabase/supabase-js';
import { parseJsonResponse } from '@/src/lib/http';
import {
  ensureSupabaseClient,
  getSupabaseClient,
  isSupabaseClientReady,
} from '@/src/lib/supabase';
import type { AuthUser, ChamberInfo } from '@/src/types/clinic';

export type AuthProviderMode = 'supabase-auth' | 'local-auth' | 'unconfigured';

interface StatusResponse {
  hasDoctor?: boolean;
  hasAssistant?: boolean;
  authProvider?: AuthProviderMode;
  supabaseConfigured?: boolean;
  supabaseConfig?: { url: string; anonKey: string } | null;
  missingEnvVars?: string[];
  chamber?: ChamberInfo;
}

interface AuthResponsePayload {
  ok?: boolean;
  user?: AuthUser;
  token?: string;
  refreshToken?: string;
  recoveryKey?: string;
  error?: string;
}

interface AuthContextValue {
  user: AuthUser | null;
  chamber: ChamberInfo | null;
  hasDoctor: boolean;
  hasAssistant: boolean;
  authProvider: AuthProviderMode;
  supabaseConfigured: boolean;
  missingEnvVars: string[];
  loading: boolean;
  signingIn: boolean;
  recoveryMode: boolean;
  pendingRecoveryKey: string | null;
  authError: string | null;
  clearAuthError: () => void;
  dismissRecoveryKey: () => void;
  signInWithPassword: (email: string, password: string) => Promise<boolean>;
  registerDoctor: (fullName: string, email: string, password: string) => Promise<boolean>;
  registerAssistant: (fullName: string, email: string, password: string) => Promise<boolean>;
  sendPasswordResetEmail: (email: string) => Promise<boolean>;
  resetPasswordWithRecoveryKey: (
    email: string,
    recoveryKey: string,
    newPassword: string
  ) => Promise<boolean>;
  completePasswordRecovery: (newPassword: string) => Promise<boolean>;
  signInWithGoogle: () => Promise<void>;
  logout: () => Promise<void>;
  apiFetch: (url: string, init?: RequestInit) => Promise<Response>;
  refreshStatus: () => Promise<StatusResponse | null>;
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
  const [hasDoctor, setHasDoctor] = useState<boolean>(false);
  const [hasAssistant, setHasAssistant] = useState<boolean>(false);
  const [authProvider, setAuthProvider] = useState<AuthProviderMode>('local-auth');
  const [supabaseConfigured, setSupabaseConfigured] = useState<boolean>(isSupabaseClientReady);
  const [missingEnvVars, setMissingEnvVars] = useState<string[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [signingIn, setSigningIn] = useState<boolean>(false);
  const [recoveryMode, setRecoveryMode] = useState<boolean>(false);
  const [pendingRecoveryKey, setPendingRecoveryKey] = useState<string | null>(null);
  const [authError, setAuthError] = useState<string | null>(null);

  const accessTokenRef = useRef<string | null>(null);
  const verifyingRef = useRef<string | null>(null);

  const clearAuthError = useCallback(() => {
    setAuthError(null);
  }, []);

  const dismissRecoveryKey = useCallback(() => {
    setPendingRecoveryKey(null);
  }, []);

  const hydrateChamberSummary = useCallback(async (token?: string | null) => {
    try {
      const headers: Record<string, string> = { 'X-Requested-With': 'XMLHttpRequest' };
      if (token) headers.Authorization = `Bearer ${token}`;
      const summaryRes = await fetch('/api/chamber/summary', {
        credentials: 'same-origin',
        headers,
      });
      if (summaryRes.ok) {
        const summaryData = await parseJsonResponse<{ chamber?: ChamberInfo }>(summaryRes);
        if (summaryData.chamber) {
          setChamber(summaryData.chamber);
        }
      }
    } catch {
      // Keep default or previously loaded chamber metadata
    }
  }, []);

  const refreshStatus = useCallback(async (): Promise<StatusResponse | null> => {
    try {
      const res = await fetch('/api/auth/status', { credentials: 'same-origin' });
      if (!res.ok) return null;
      const data = await parseJsonResponse<StatusResponse>(res);
      if (typeof data.hasDoctor === 'boolean') setHasDoctor(data.hasDoctor);
      if (typeof data.hasAssistant === 'boolean') setHasAssistant(data.hasAssistant);
      if (data.authProvider) setAuthProvider(data.authProvider);
      setMissingEnvVars(Array.isArray(data.missingEnvVars) ? data.missingEnvVars : []);
      if (data.supabaseConfig?.url && data.supabaseConfig?.anonKey) {
        ensureSupabaseClient(data.supabaseConfig.url, data.supabaseConfig.anonKey);
      }
      setSupabaseConfigured(Boolean(data.supabaseConfigured) && isSupabaseClientReady());
      if (data.chamber) setChamber(data.chamber);
      return data;
    } catch {
      return null;
    }
  }, []);

  const verifyBackendSession = useCallback(
    async (session: Session | null): Promise<boolean> => {
      if (!session?.access_token) {
        verifyingRef.current = null;
        accessTokenRef.current = null;
        setUser(null);
        setLoading(false);
        setSigningIn(false);
        return false;
      }

      const token = session.access_token;
      if (verifyingRef.current === token) {
        return true;
      }
      verifyingRef.current = token;

      try {
        const res = await fetch('/api/auth/me', {
          credentials: 'same-origin',
          headers: {
            Authorization: `Bearer ${token}`,
          },
        });
        const data = await parseJsonResponse<{ user?: AuthUser; error?: string }>(res);

        if (!res.ok || !data.user) {
          accessTokenRef.current = null;
          setUser(null);
          setAuthError(
            data.error || 'Unable to authorize this account for Masud Homeo Chamber.'
          );
          await getSupabaseClient()?.auth.signOut().catch(() => undefined);
          return false;
        }

        accessTokenRef.current = token;
        setUser(data.user);
        setAuthError(null);

        if (
          typeof window !== 'undefined' &&
          (window.location.search.includes('code=') ||
            window.location.hash.includes('access_token='))
        ) {
          window.history.replaceState({}, document.title, window.location.pathname);
        }

        await hydrateChamberSummary(token);
        return true;
      } catch (err) {
        accessTokenRef.current = null;
        setUser(null);
        setAuthError(
          err instanceof Error
            ? err.message
            : 'Unable to authorize this account for Masud Homeo Chamber.'
        );
        return false;
      } finally {
        if (verifyingRef.current === token) {
          verifyingRef.current = null;
        }
        setLoading(false);
        setSigningIn(false);
      }
    },
    [hydrateChamberSummary]
  );

  const restoreCookieOrTokenSession = useCallback(async () => {
    try {
      const headers: Record<string, string> = { 'X-Requested-With': 'XMLHttpRequest' };
      if (accessTokenRef.current) {
        headers.Authorization = `Bearer ${accessTokenRef.current}`;
      }
      const res = await fetch('/api/auth/me', {
        credentials: 'same-origin',
        headers,
      });
      if (res.ok) {
        const data = await parseJsonResponse<{ user?: AuthUser }>(res);
        if (data.user) {
          setUser(data.user);
          await hydrateChamberSummary(accessTokenRef.current);
        }
      }
    } catch {
      // No active cookie session
    } finally {
      setLoading(false);
    }
  }, [hydrateChamberSummary]);

  const applyServerAuthPayload = useCallback(
    async (data: AuthResponsePayload): Promise<boolean> => {
      if (!data.user) return false;
      if (data.token) {
        accessTokenRef.current = data.token;
      }

      const supabase = getSupabaseClient();
      if (supabase && data.token && data.refreshToken) {
        verifyingRef.current = data.token;
        await supabase.auth
          .setSession({
            access_token: data.token,
            refresh_token: data.refreshToken,
          })
          .catch(() => undefined);
      }

      setUser(data.user);
      setAuthError(null);
      setLoading(false);
      setSigningIn(false);
      await hydrateChamberSummary(data.token ?? accessTokenRef.current);
      return true;
    },
    [hydrateChamberSummary]
  );

  useEffect(() => {
    if (typeof window !== 'undefined') {
      const searchParams = new URLSearchParams(window.location.search);
      const hashParams = new URLSearchParams(window.location.hash.replace(/^#/, ''));
      const oauthError =
        searchParams.get('error_description') ||
        hashParams.get('error_description') ||
        searchParams.get('error') ||
        hashParams.get('error');
      if (oauthError) {
        setAuthError(oauthError);
        window.history.replaceState({}, document.title, window.location.pathname);
      }
    }

    let mounted = true;
    let authSubscription: Subscription | null = null;

    const bootstrap = async () => {
      const status = await refreshStatus();
      if (!mounted) return;

      const mode = status?.authProvider ?? 'local-auth';
      const supabase = getSupabaseClient();

      if (mode === 'supabase-auth' && supabase) {
        const { data, error } = await supabase.auth.getSession();
        if (!mounted) return;
        if (error) {
          setAuthError(error.message);
          setLoading(false);
        } else {
          await verifyBackendSession(data.session);
        }

        const { data: subscriptionData } = supabase.auth.onAuthStateChange((event, session) => {
          if (!mounted) return;
          if (event === 'PASSWORD_RECOVERY') {
            setRecoveryMode(true);
            setLoading(false);
            setSigningIn(false);
            return;
          }
          if (event === 'SIGNED_OUT') {
            verifyingRef.current = null;
            accessTokenRef.current = null;
            setUser(null);
            setRecoveryMode(false);
            setLoading(false);
            setSigningIn(false);
            return;
          }
          if (event === 'SIGNED_IN' || event === 'TOKEN_REFRESHED' || event === 'INITIAL_SESSION') {
            void verifyBackendSession(session);
          }
        });
        authSubscription = subscriptionData.subscription;
        return;
      }

      if (mode === 'local-auth' || mode === 'supabase-auth') {
        await restoreCookieOrTokenSession();
        return;
      }

      setLoading(false);
    };

    void bootstrap();

    return () => {
      mounted = false;
      authSubscription?.unsubscribe();
    };
  }, [refreshStatus, restoreCookieOrTokenSession, verifyBackendSession]);

  const signInWithPassword = useCallback(
    async (email: string, password: string): Promise<boolean> => {
      setAuthError(null);
      setSigningIn(true);
      try {
        const res = await fetch('/api/auth/login', {
          method: 'POST',
          credentials: 'same-origin',
          headers: {
            'Content-Type': 'application/json',
            'X-Requested-With': 'XMLHttpRequest',
          },
          body: JSON.stringify({
            email: email.trim().toLowerCase(),
            password,
          }),
        });
        const data = await parseJsonResponse<AuthResponsePayload>(res);
        if (!res.ok || !data.user) {
          setAuthError(data.error || 'Invalid email or password.');
          setSigningIn(false);
          return false;
        }
        return await applyServerAuthPayload(data);
      } catch (err) {
        setAuthError(err instanceof Error ? err.message : 'Sign-in failed. Please try again.');
        setSigningIn(false);
        return false;
      }
    },
    [applyServerAuthPayload]
  );

  const registerDoctor = useCallback(
    async (fullName: string, email: string, password: string): Promise<boolean> => {
      setAuthError(null);
      setSigningIn(true);
      try {
        const res = await fetch('/api/auth/register-doctor', {
          method: 'POST',
          credentials: 'same-origin',
          headers: {
            'Content-Type': 'application/json',
            'X-Requested-With': 'XMLHttpRequest',
          },
          body: JSON.stringify({
            fullName: fullName.trim(),
            email: email.trim().toLowerCase(),
            password,
          }),
        });
        const data = await parseJsonResponse<AuthResponsePayload>(res);
        if (!res.ok) {
          setAuthError(data.error || 'Could not create Doctor account.');
          setSigningIn(false);
          return false;
        }

        if (data.recoveryKey) {
          setPendingRecoveryKey(data.recoveryKey);
        }
        await refreshStatus();
        if (data.user && data.token) {
          return await applyServerAuthPayload(data);
        }
        return await signInWithPassword(email, password);
      } catch (err) {
        setAuthError(err instanceof Error ? err.message : 'Doctor registration failed.');
        setSigningIn(false);
        return false;
      }
    },
    [applyServerAuthPayload, refreshStatus, signInWithPassword]
  );

  const registerAssistant = useCallback(
    async (fullName: string, email: string, password: string): Promise<boolean> => {
      setAuthError(null);
      setSigningIn(true);
      try {
        const res = await fetch('/api/auth/register-assistant', {
          method: 'POST',
          credentials: 'same-origin',
          headers: {
            'Content-Type': 'application/json',
            'X-Requested-With': 'XMLHttpRequest',
          },
          body: JSON.stringify({
            fullName: fullName.trim(),
            email: email.trim().toLowerCase(),
            password,
          }),
        });
        const data = await parseJsonResponse<AuthResponsePayload>(res);
        if (!res.ok) {
          setAuthError(data.error || 'Could not create Assistant account.');
          setSigningIn(false);
          return false;
        }

        if (data.recoveryKey) {
          setPendingRecoveryKey(data.recoveryKey);
        }
        await refreshStatus();
        if (data.user && data.token) {
          return await applyServerAuthPayload(data);
        }
        return await signInWithPassword(email, password);
      } catch (err) {
        setAuthError(err instanceof Error ? err.message : 'Assistant registration failed.');
        setSigningIn(false);
        return false;
      }
    },
    [applyServerAuthPayload, refreshStatus, signInWithPassword]
  );

  const sendPasswordResetEmail = useCallback(async (email: string): Promise<boolean> => {
    setAuthError(null);
    const supabase = getSupabaseClient();
    if (!supabase) {
      setAuthError('Email link reset requires Supabase authentication. Use your Recovery Key instead.');
      return false;
    }

    setSigningIn(true);
    try {
      const { error } = await supabase.auth.resetPasswordForEmail(email.trim().toLowerCase(), {
        redirectTo: window.location.origin,
      });
      if (error) {
        setAuthError(error.message);
        return false;
      }
      return true;
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Could not send reset email.');
      return false;
    } finally {
      setSigningIn(false);
    }
  }, []);

  const resetPasswordWithRecoveryKey = useCallback(
    async (email: string, recoveryKey: string, newPassword: string): Promise<boolean> => {
      setAuthError(null);
      setSigningIn(true);
      try {
        const res = await fetch('/api/auth/reset-password', {
          method: 'POST',
          credentials: 'same-origin',
          headers: {
            'Content-Type': 'application/json',
            'X-Requested-With': 'XMLHttpRequest',
          },
          body: JSON.stringify({
            email: email.trim().toLowerCase(),
            recoveryKey: recoveryKey.trim(),
            newPassword,
          }),
        });
        const data = await parseJsonResponse<AuthResponsePayload>(res);
        if (!res.ok) {
          setAuthError(data.error || 'Invalid email or recovery key.');
          setSigningIn(false);
          return false;
        }

        if (data.recoveryKey) {
          setPendingRecoveryKey(data.recoveryKey);
        }
        if (data.user && data.token) {
          return await applyServerAuthPayload(data);
        }
        return await signInWithPassword(email, newPassword);
      } catch (err) {
        setAuthError(err instanceof Error ? err.message : 'Password reset failed.');
        setSigningIn(false);
        return false;
      }
    },
    [applyServerAuthPayload, signInWithPassword]
  );

  const completePasswordRecovery = useCallback(
    async (newPassword: string): Promise<boolean> => {
      setAuthError(null);
      const supabase = getSupabaseClient();
      if (!supabase) return false;
      setSigningIn(true);
      try {
        const { data, error } = await supabase.auth.updateUser({ password: newPassword });
        if (error) {
          setAuthError(error.message);
          setSigningIn(false);
          return false;
        }
        setRecoveryMode(false);
        const { data: sessionData } = await supabase.auth.getSession();
        if (sessionData.session) {
          return await verifyBackendSession(sessionData.session);
        }
        setSigningIn(false);
        return Boolean(data.user);
      } catch (err) {
        setAuthError(err instanceof Error ? err.message : 'Could not update password.');
        setSigningIn(false);
        return false;
      }
    },
    [verifyBackendSession]
  );

  const signInWithGoogle = useCallback(async () => {
    setAuthError(null);
    const supabase = getSupabaseClient();
    if (!supabase) {
      setAuthError(
        'Google Sign-In is available once Supabase Authentication is connected. Please sign in or register with Email and Password.'
      );
      return;
    }

    setSigningIn(true);
    try {
      const { error } = await supabase.auth.signInWithOAuth({
        provider: 'google',
        options: {
          redirectTo: window.location.origin,
          queryParams: {
            prompt: 'select_account',
          },
        },
      });
      if (error) {
        setSigningIn(false);
        setAuthError(error.message);
      }
    } catch (err) {
      setSigningIn(false);
      setAuthError(err instanceof Error ? err.message : 'Google Sign-In failed. Please try again.');
    }
  }, []);

  const logout = useCallback(async () => {
    setAuthError(null);
    setPendingRecoveryKey(null);
    setRecoveryMode(false);
    try {
      const supabase = getSupabaseClient();
      const token =
        (await supabase?.auth.getSession())?.data.session?.access_token || accessTokenRef.current;
      const headers: Record<string, string> = { 'X-Requested-With': 'XMLHttpRequest' };
      if (token) headers.Authorization = `Bearer ${token}`;

      await fetch('/api/auth/logout', {
        method: 'POST',
        credentials: 'same-origin',
        headers,
      }).catch(() => undefined);
    } finally {
      await getSupabaseClient()?.auth.signOut().catch(() => undefined);
      verifyingRef.current = null;
      accessTokenRef.current = null;
      setUser(null);
    }
  }, []);

  const apiFetch = useCallback(async (url: string, init?: RequestInit): Promise<Response> => {
    const supabase = getSupabaseClient();
    const sessionToken = supabase
      ? (await supabase.auth.getSession())?.data.session?.access_token
      : null;
    const token = sessionToken || accessTokenRef.current;

    const headers = new Headers(init?.headers);
    headers.set('X-Requested-With', 'XMLHttpRequest');
    if (token) {
      headers.set('Authorization', `Bearer ${token}`);
    }
    if (typeof init?.body === 'string' && !headers.has('Content-Type')) {
      headers.set('Content-Type', 'application/json');
    }

    const res = await fetch(url, {
      ...init,
      credentials: 'same-origin',
      headers,
    });

    if (res.status === 401) {
      accessTokenRef.current = null;
      setUser(null);
      await supabase?.auth.signOut().catch(() => undefined);
    }

    return res;
  }, []);

  return (
    <AuthContext.Provider
      value={{
        user,
        chamber,
        hasDoctor,
        hasAssistant,
        authProvider,
        supabaseConfigured,
        missingEnvVars,
        loading,
        signingIn,
        recoveryMode,
        pendingRecoveryKey,
        authError,
        clearAuthError,
        dismissRecoveryKey,
        signInWithPassword,
        registerDoctor,
        registerAssistant,
        sendPasswordResetEmail,
        resetPasswordWithRecoveryKey,
        completePasswordRecovery,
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
