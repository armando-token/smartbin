import { useCallback, useEffect, useState } from 'react';

export type UiTheme = 'light' | 'dark';

const STORAGE_KEY = 'fs-theme';

const THEME_META_COLOR: Record<UiTheme, string> = {
  light: '#f2f2f7',
  dark: '#000000',
};

export function getInitialTheme(): UiTheme {
  if (typeof window !== 'undefined') {
    try {
      const saved = window.localStorage?.getItem(STORAGE_KEY);
      if (saved === 'dark' || saved === 'light') {
        return saved;
      }
    } catch {
      // Ignore storage access errors in restricted contexts
    }
  }
  return 'light';
}

export function applyThemeToDocument(theme: UiTheme): void {
  if (typeof document === 'undefined') return;
  document.documentElement.setAttribute('data-theme', theme);
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) {
    meta.setAttribute('content', THEME_META_COLOR[theme]);
  }
}

export function useTheme(): { theme: UiTheme; toggleTheme: () => void; setTheme: (next: UiTheme) => void } {
  const [theme, setThemeState] = useState<UiTheme>(() => getInitialTheme());

  useEffect(() => {
    applyThemeToDocument(theme);
    if (typeof window !== 'undefined') {
      try {
        window.localStorage?.setItem(STORAGE_KEY, theme);
      } catch {
        // Ignore storage write errors
      }
    }
  }, [theme]);

  const setTheme = useCallback((next: UiTheme) => {
    setThemeState(next);
  }, []);

  const toggleTheme = useCallback(() => {
    setThemeState((prev) => (prev === 'light' ? 'dark' : 'light'));
  }, []);

  return { theme, toggleTheme, setTheme };
}
