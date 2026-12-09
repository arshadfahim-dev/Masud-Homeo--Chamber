import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { parseJsonResponse } from '@/src/lib/http';
import type { AuthUser, ChamberInfo } from '@/src/types/clinic';

interface StatusResponse {
  initialized?: boolean;
  hasAssistant?: boolean;
  chamber?: ChamberInfo;
}

interface AuthResponse {
  token: string;
  user: AuthUser;
  error?: string;
}

interface AuthContextValue {
  user: AuthUser | null;
  token: string | null;
  initialized: boolean | null;
  hasAssistant: boolean;
  chamber: ChamberInfo | null;
  loading: boolean;
  login: (email: string, password: string) => Promise<void>;
  registerDoctor: (payload: { fullName: string; email: string; password: string }) => Promise<void>;
  registerAssistant: (payload: { fullName: string; email: string; password: string }) => Promise<void>;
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
  const [hasAssistant, setHasAssistant] = useState<boolean>(false);
  const [chamber, setChamber] = useState<ChamberInfo | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const initialLoadDoneRef = useRef(false);

  const refreshStatus = useCallback(async () => {
    if (!initialLoadDoneRef.current) {
      setLoading(true);
    }
    try {
      const res = await fetch('/api/auth/status');
      const data = await parseJsonResponse<StatusResponse>(res);
      setInitialized(Boolean(data.initialized));
      setHasAssistant(Boolean(data.hasAssistant));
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

  const login = useCallback(async (email: string, password: string) => {
    const res = await fetch('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password }),
    });
    const data = await parseJsonResponse<Partial<AuthResponse>>(res);
    if (!res.ok) {
      throw new Error(data.error || 'Invalid email or password.');
    }
    if (!data.token || !data.user) {
      throw new Error('Incomplete sign-in response.');
    }
    setToken(data.token);
    setUser(data.user);
  }, []);

  const registerDoctor = useCallback(
    async (payload: { fullName: string; email: string; password: string }) => {
      const res = await fetch('/api/auth/register-doctor', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = await parseJsonResponse<Partial<AuthResponse>>(res);
      if (!res.ok) {
        throw new Error(data.error || 'Doctor registration failed.');
      }
      if (!data.token || !data.user) {
        throw new Error('Incomplete registration response.');
      }
      setToken(data.token);
      setUser(data.user);
      refreshStatus();
    },
    [refreshStatus]
  );

  const registerAssistant = useCallback(
    async (payload: { fullName: string; email: string; password: string }) => {
      const res = await fetch('/api/auth/register-assistant', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = await parseJsonResponse<Partial<AuthResponse>>(res);
      if (!res.ok) {
        throw new Error(data.error || 'Assistant registration failed.');
      }
      if (!data.token || !data.user) {
        throw new Error('Incomplete registration response.');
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
        hasAssistant,
        chamber,
        loading,
        login,
        registerDoctor,
        registerAssistant,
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
