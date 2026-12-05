import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { api, refreshSession, setAccessToken } from '@/lib/api';
import type { User } from '@/types/api';

export type LoginOutcome =
  | { status: 'authenticated'; user: User }
  | { status: 'two_factor_required'; challengeToken: string; email: string };

interface LoginResponse {
  twoFactorRequired?: boolean;
  challengeToken?: string;
  email?: string;
  accessToken?: string;
  user?: User;
}

interface AuthState {
  user: User | null;
  loading: boolean;
  login: (email: string, password: string) => Promise<LoginOutcome>;
  verifyTwoFactor: (challengeToken: string, code: string) => Promise<User>;
  register: (input: { email: string; fullName: string; password: string }) => Promise<{
    user: User;
    devVerificationToken?: string;
    verificationEmailDelivered?: boolean;
  }>;
  logout: () => Promise<void>;
  refreshUser: () => Promise<void>;
  setUser: (user: User | null) => void;
}

const AuthContext = createContext<AuthState | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);
  const queryClient = useQueryClient();

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const token = await refreshSession();
      if (!token) {
        if (!cancelled) setLoading(false);
        return;
      }
      try {
        const profile = await api<User>('/auth/me');
        if (!cancelled) setUser(profile);
      } catch {
        setAccessToken(null);
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const loadProfile = useCallback(async () => {
    const profile = await api<User>('/auth/me');
    setUser(profile);
    return profile;
  }, []);

  const login = useCallback(
    async (email: string, password: string): Promise<LoginOutcome> => {
      const data = await api<LoginResponse>('/auth/login', {
        method: 'POST',
        json: { email, password },
        auth: false,
      });

      if (data.twoFactorRequired) {
        return {
          status: 'two_factor_required',
          challengeToken: data.challengeToken ?? '',
          email: data.email ?? email,
        };
      }

      if (!data.accessToken) throw new Error('The server did not return an access token');
      setAccessToken(data.accessToken);
      const profile = await loadProfile();
      return { status: 'authenticated', user: profile };
    },
    [loadProfile],
  );

  const verifyTwoFactor = useCallback(
    async (challengeToken: string, code: string) => {
      const data = await api<{ accessToken?: string }>('/auth/2fa/verify', {
        method: 'POST',
        json: { challengeToken, code },
        auth: false,
      });
      if (!data.accessToken) throw new Error('The server did not return an access token');
      setAccessToken(data.accessToken);
      return loadProfile();
    },
    [loadProfile],
  );

  const register = useCallback(
    async (input: { email: string; fullName: string; password: string }) => {
      const data = await api<{
        user: User;
        accessToken: string;
        devVerificationToken?: string;
        verificationEmailDelivered?: boolean;
      }>('/auth/register', {
        method: 'POST',
        json: input,
        auth: false,
      });
      setAccessToken(data.accessToken);
      const profile = await loadProfile();
      return {
        user: profile,
        devVerificationToken: data.devVerificationToken,
        verificationEmailDelivered: data.verificationEmailDelivered,
      };
    },
    [loadProfile],
  );

  const logout = useCallback(async () => {
    try {
      await api('/auth/logout', { method: 'POST', auth: false });
    } finally {
      setAccessToken(null);
      setUser(null);
      queryClient.clear();
    }
  }, [queryClient]);

  const refreshUser = useCallback(async () => {
    try {
      const profile = await api<User>('/auth/me');
      setUser(profile);
    } catch {
      setUser(null);
    }
  }, []);

  const value = useMemo(
    () => ({ user, loading, login, verifyTwoFactor, register, logout, refreshUser, setUser }),
    [user, loading, login, verifyTwoFactor, register, logout, refreshUser],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (!context) throw new Error('useAuth must be used inside AuthProvider');
  return context;
}

export function useIsAdmin() {
  const { user } = useAuth();
  return user?.role === 'ADMIN' || user?.role === 'SUPER_ADMIN';
}
