import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { parseJsonResponse } from '@/src/lib/http';
import type { AuthUser, ChamberInfo } from '@/src/types/clinic';

export interface VerificationChallenge {
  email: string;
  deliveryMode: 'email' | 'preview';
  previewCode?: string;
}

interface StatusResponse {
  initialized?: boolean;
  hasPendingDoctor?: boolean;
  hasAssistant?: boolean;
  hasPendingAssistant?: boolean;
  doctorEmailHint?: string | null;
  assistantEmailHint?: string | null;
  emailProviderConfigured?: boolean;
  chamber?: ChamberInfo;
}

interface AuthResponse {
  token: string;
  user: AuthUser;
  error?: string;
}

interface ChallengeResponse {
  email?: string;
  deliveryMode?: 'email' | 'preview';
  previewCode?: string;
  message?: string;
  code?: string;
  error?: string;
}

interface AuthContextValue {
  user: AuthUser | null;
  token: string | null;
  initialized: boolean | null;
  hasPendingDoctor: boolean;
  hasAssistant: boolean;
  hasPendingAssistant: boolean;
  doctorEmailHint: string | null;
  assistantEmailHint: string | null;
  emailProviderConfigured: boolean;
  chamber: ChamberInfo | null;
  loading: boolean;
  login: (email: string, password: string) => Promise<VerificationChallenge | null>;
  registerDoctor: (payload: {
    fullName: string;
    email: string;
    password: string;
    currentDoctorPassword?: string;
  }) => Promise<VerificationChallenge>;
  registerAssistant: (payload: { fullName: string; email: string; password: string }) => Promise<VerificationChallenge>;
  setup: (payload: {
    fullName: string;
    email: string;
    password: string;
    receptionistName?: string;
    receptionistEmail?: string;
    receptionistPassword?: string;
  }) => Promise<VerificationChallenge>;
  verifyEmail: (email: string, code: string) => Promise<void>;
  resendVerification: (email: string) => Promise<VerificationChallenge & { message?: string }>;
  forgotPassword: (email: string) => Promise<VerificationChallenge & { message?: string }>;
  resetPassword: (payload: { email: string; code: string; newPassword: string }) => Promise<void>;
  logout: () => Promise<void>;
  apiFetch: (url: string, init?: RequestInit) => Promise<Response>;
  refreshStatus: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  // Token kept strictly in React memory (never persisted to localStorage/sessionStorage)
  const [token, setToken] = useState<string | null>(null);
  const [user, setUser] = useState<AuthUser | null>(null);
  const [initialized, setInitialized] = useState<boolean | null>(null);
  const [hasPendingDoctor, setHasPendingDoctor] = useState<boolean>(false);
  const [hasAssistant, setHasAssistant] = useState<boolean>(false);
  const [hasPendingAssistant, setHasPendingAssistant] = useState<boolean>(false);
  const [doctorEmailHint, setDoctorEmailHint] = useState<string | null>(null);
  const [assistantEmailHint, setAssistantEmailHint] = useState<string | null>(null);
  const [emailProviderConfigured, setEmailProviderConfigured] = useState<boolean>(false);
  const [chamber, setChamber] = useState<ChamberInfo | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const initialLoadDoneRef = useRef(false);

  const refreshStatus = useCallback(async () => {
    // Only show full-page boot skeleton before the first status fetch completes;
    // subsequent refreshes must stay silent so AuthScreen does not unmount mid-OTP flow.
    if (!initialLoadDoneRef.current) {
      setLoading(true);
    }
    try {
      const res = await fetch('/api/auth/status');
      const data = await parseJsonResponse<StatusResponse>(res);
      setInitialized(Boolean(data.initialized));
      setHasPendingDoctor(Boolean(data.hasPendingDoctor));
      setHasAssistant(Boolean(data.hasAssistant));
      setHasPendingAssistant(Boolean(data.hasPendingAssistant));
      setDoctorEmailHint(typeof data.doctorEmailHint === 'string' ? data.doctorEmailHint : null);
      setAssistantEmailHint(typeof data.assistantEmailHint === 'string' ? data.assistantEmailHint : null);
      setEmailProviderConfigured(Boolean(data.emailProviderConfigured));
      if (data.chamber) setChamber(data.chamber);
    } catch {
      if (!initialLoadDoneRef.current) {
        setInitialized(true);
      }
    } finally {
      initialLoadDoneRef.current = true;
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    refreshStatus();
  }, [refreshStatus]);

  const login = useCallback(async (email: string, password: string): Promise<VerificationChallenge | null> => {
    const res = await fetch('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password }),
    });
    const data = await parseJsonResponse<ChallengeResponse & Partial<AuthResponse>>(res);
    if (res.status === 403 && data.code === 'EMAIL_NOT_VERIFIED') {
      return {
        email: data.email || email,
        deliveryMode: data.deliveryMode === 'preview' ? 'preview' : 'email',
        previewCode: data.previewCode,
      };
    }
    if (!res.ok) {
      throw new Error(data.error || 'Login failed.');
    }
    if (!data.token || !data.user) {
      throw new Error('Incomplete sign-in response.');
    }
    setToken(data.token);
    setUser(data.user);
    return null;
  }, []);

  const registerDoctor = useCallback(
    async (payload: {
      fullName: string;
      email: string;
      password: string;
      currentDoctorPassword?: string;
    }): Promise<VerificationChallenge> => {
      const res = await fetch('/api/auth/register-doctor', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = await parseJsonResponse<ChallengeResponse>(res);
      if (!res.ok) {
        throw new Error(data.error || 'Doctor registration failed.');
      }
      refreshStatus();
      return {
        email: data.email || payload.email,
        deliveryMode: data.deliveryMode === 'preview' ? 'preview' : 'email',
        previewCode: data.previewCode,
      };
    },
    [refreshStatus]
  );

  const registerAssistant = useCallback(
    async (payload: { fullName: string; email: string; password: string }): Promise<VerificationChallenge> => {
      const res = await fetch('/api/auth/register-assistant', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = await parseJsonResponse<ChallengeResponse>(res);
      if (!res.ok) {
        throw new Error(data.error || 'Registration failed.');
      }
      refreshStatus();
      return {
        email: data.email || payload.email,
        deliveryMode: data.deliveryMode === 'preview' ? 'preview' : 'email',
        previewCode: data.previewCode,
      };
    },
    [refreshStatus]
  );

  const setup = useCallback(
    async (payload: {
      fullName: string;
      email: string;
      password: string;
      receptionistName?: string;
      receptionistEmail?: string;
      receptionistPassword?: string;
    }): Promise<VerificationChallenge> => {
      const res = await fetch('/api/auth/setup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = await parseJsonResponse<ChallengeResponse>(res);
      if (!res.ok) {
        throw new Error(data.error || 'Setup failed.');
      }
      refreshStatus();
      return {
        email: data.email || payload.email,
        deliveryMode: data.deliveryMode === 'preview' ? 'preview' : 'email',
        previewCode: data.previewCode,
      };
    },
    [refreshStatus]
  );

  const verifyEmail = useCallback(
    async (email: string, code: string) => {
      const res = await fetch('/api/auth/verify-email', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, code }),
      });
      const data = await parseJsonResponse<AuthResponse>(res);
      if (!res.ok) {
        throw new Error(data.error || 'Verification failed.');
      }
      setToken(data.token);
      setUser(data.user);
      refreshStatus();
    },
    [refreshStatus]
  );

  const resendVerification = useCallback(
    async (email: string): Promise<VerificationChallenge & { message?: string }> => {
      const res = await fetch('/api/auth/resend-verification', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email }),
      });
      const data = await parseJsonResponse<ChallengeResponse>(res);
      if (!res.ok) {
        throw new Error(data.error || 'Could not resend verification code.');
      }
      return {
        email,
        deliveryMode: data.deliveryMode === 'preview' ? 'preview' : 'email',
        previewCode: data.previewCode,
        message: data.message,
      };
    },
    []
  );

  const forgotPassword = useCallback(
    async (email: string): Promise<VerificationChallenge & { message?: string }> => {
      const res = await fetch('/api/auth/forgot-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email }),
      });
      const data = await parseJsonResponse<ChallengeResponse>(res);
      if (!res.ok) {
        throw new Error(data.error || 'Could not initiate password reset.');
      }
      return {
        email: data.email || email,
        deliveryMode: data.deliveryMode === 'preview' ? 'preview' : 'email',
        previewCode: data.previewCode,
        message: data.message,
      };
    },
    []
  );

  const resetPassword = useCallback(
    async (payload: { email: string; code: string; newPassword: string }) => {
      const res = await fetch('/api/auth/reset-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = await parseJsonResponse<AuthResponse>(res);
      if (!res.ok) {
        throw new Error(data.error || 'Could not reset password.');
      }
      setToken(data.token);
      setUser(data.user);
      refreshStatus();
    },
    [refreshStatus]
  );

  const logout = useCallback(async () => {
    if (token) {
      try {
        await fetch('/api/auth/logout', {
          method: 'POST',
          headers: { Authorization: `Bearer ${token}` },
        });
      } catch {
        // ignore network error on logout
      }
    }
    setToken(null);
    setUser(null);
    refreshStatus();
  }, [refreshStatus, token]);

  const apiFetch = useCallback(
    async (url: string, init: RequestInit = {}) => {
      const headers = new Headers(init.headers);
      if (token) {
        headers.set('Authorization', `Bearer ${token}`);
      }
      if (init.body && !headers.has('Content-Type')) {
        headers.set('Content-Type', 'application/json');
      }
      const res = await fetch(url, { ...init, headers });
      if (res.status === 401) {
        setToken(null);
        setUser(null);
      }
      return res;
    },
    [token]
  );

  return (
    <AuthContext.Provider
      value={{
        user,
        token,
        initialized,
        hasPendingDoctor,
        hasAssistant,
        hasPendingAssistant,
        doctorEmailHint,
        assistantEmailHint,
        emailProviderConfigured,
        chamber,
        loading,
        login,
        registerDoctor,
        registerAssistant,
        setup,
        verifyEmail,
        resendVerification,
        forgotPassword,
        resetPassword,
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
