import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { apiRequest } from '@/lib/api';

export type ThemeMode = 'light' | 'dark';

interface ThemeContextValue {
  theme: ThemeMode;
  isDark: boolean;
  setTheme: (next: ThemeMode) => void;
  toggleTheme: () => void;
}

const STORAGE_KEY = 'solariq_theme';
const ThemeContext = createContext<ThemeContextValue | null>(null);

function readInitialTheme(): ThemeMode {
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    return saved === 'dark' ? 'dark' : 'light';
  } catch {
    return 'light';
  }
}

function applyThemeToDom(theme: ThemeMode) {
  document.documentElement.setAttribute('data-theme', theme);
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) {
    meta.setAttribute('content', theme === 'dark' ? '#0B1120' : '#F8FAFC');
  }
}

export function ThemeProvider({
  children,
  authenticatedTheme,
  isAuthenticated,
}: {
  children: React.ReactNode;
  authenticatedTheme?: ThemeMode;
  isAuthenticated?: boolean;
}) {
  const [theme, setThemeState] = useState<ThemeMode>(readInitialTheme);

  useEffect(() => {
    applyThemeToDom(theme);
  }, [theme]);

  // If user logs in on a fresh browser without local override and backend profile stores a theme, apply it
  useEffect(() => {
    try {
      const hasLocal = localStorage.getItem(STORAGE_KEY);
      if (!hasLocal && (authenticatedTheme === 'light' || authenticatedTheme === 'dark')) {
        setThemeState(authenticatedTheme);
        localStorage.setItem(STORAGE_KEY, authenticatedTheme);
      }
    } catch {
      // ignore storage errors
    }
  }, [authenticatedTheme]);

  const setTheme = useCallback(
    (next: ThemeMode) => {
      setThemeState(next);
      try {
        localStorage.setItem(STORAGE_KEY, next);
      } catch {
        // ignore
      }
      if (isAuthenticated) {
        apiRequest('/auth/profile', {
          method: 'PATCH',
          body: JSON.stringify({ preferences: { theme: next } }),
        }).catch(() => {});
      }
    },
    [isAuthenticated],
  );

  const toggleTheme = useCallback(() => {
    setTheme(theme === 'dark' ? 'light' : 'dark');
  }, [theme, setTheme]);

  return (
    <ThemeContext.Provider value={{ theme, isDark: theme === 'dark', setTheme, toggleTheme }}>
      {children}
    </ThemeContext.Provider>
  );
}

export function useTheme() {
  const ctx = useContext(ThemeContext);
  if (!ctx) throw new Error('useTheme must be used inside ThemeProvider');
  return ctx;
}
