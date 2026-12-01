import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { apiRequest } from '@/lib/api';

export interface UserProfile {
  id: string;
  fullName: string;
  email: string;
  phone: string;
  company: string;
  role: string;
  category: 'residential' | 'commercial';
  stateDiscom: string;
  city: string;
  preferences: {
    areaUnit?: 'sqft' | 'sqm';
    defaultProjectionYears?: number;
    [key: string]: unknown;
  };
  createdAt: string;
}

interface AuthContextValue {
  user: UserProfile | null;
  loading: boolean;
  login: (email: string, password: string) => Promise<void>;
  register: (payload: {
    fullName: string;
    email: string;
    phone?: string;
    company?: string;
    category: 'residential' | 'commercial';
    stateDiscom?: string;
    city?: string;
    password: string;
  }) => Promise<void>;
  logout: () => Promise<void>;
  updateProfile: (payload: Partial<UserProfile>) => Promise<void>;
  refreshUser: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | undefined>(undefined);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<UserProfile | null>(null);
  const [loading, setLoading] = useState(true);

  const refreshUser = useCallback(async () => {
    try {
      const data = await apiRequest<{ user: UserProfile | null }>('/auth/me');
      setUser(data.user);
    } catch {
      setUser(null);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refreshUser();
  }, [refreshUser]);

  const login = async (email: string, password: string) => {
    const data = await apiRequest<{ user: UserProfile }>('/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email, password }),
    });
    setUser(data.user);
  };

  const register = async (payload: {
    fullName: string;
    email: string;
    phone?: string;
    company?: string;
    category: 'residential' | 'commercial';
    stateDiscom?: string;
    city?: string;
    password: string;
  }) => {
    const data = await apiRequest<{ user: UserProfile }>('/auth/register', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    setUser(data.user);
  };

  const logout = async () => {
    await apiRequest('/auth/logout', { method: 'POST' });
    setUser(null);
  };

  const updateProfile = async (payload: Partial<UserProfile>) => {
    const data = await apiRequest<{ user: UserProfile }>('/auth/profile', {
      method: 'PATCH',
      body: JSON.stringify(payload),
    });
    setUser(data.user);
  };

  return (
    <AuthContext.Provider
      value={{ user, loading, login, register, logout, updateProfile, refreshUser }}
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
