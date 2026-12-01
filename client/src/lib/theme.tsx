import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';

/**
 * Dark by default; light, dark or follow-the-OS when the visitor picks one. The
 * class is applied before first paint by the inline script in index.html; this
 * provider keeps it in step afterwards and stores every explicit choice
 * (including 'system'). Nothing stored means a new visitor, who gets dark.
 */
import { isDark, parseStored, type ThemeChoice } from './theme-resolve';
export type { ThemeChoice };
const KEY = 'tikbase-theme';

function readChoice(): ThemeChoice {
  try {
    return parseStored(localStorage.getItem(KEY));
  } catch {
    return 'dark';
  }
}

function systemDark(): boolean {
  return typeof window !== 'undefined' && window.matchMedia('(prefers-color-scheme: dark)').matches;
}

function apply(choice: ThemeChoice) {
  document.documentElement.classList.toggle('dark', isDark(choice, systemDark()));
}

interface ThemeState {
  choice: ThemeChoice;
  resolved: 'light' | 'dark';
  setChoice: (c: ThemeChoice) => void;
}

const ThemeContext = createContext<ThemeState>({ choice: 'dark', resolved: 'dark', setChoice: () => {} });

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [choice, setChoiceState] = useState<ThemeChoice>(readChoice);
  const [resolved, setResolved] = useState<'light' | 'dark'>(() =>
    document.documentElement.classList.contains('dark') ? 'dark' : 'light',
  );

  const setChoice = useCallback((c: ThemeChoice) => {
    setChoiceState(c);
    try {
      localStorage.setItem(KEY, c);
    } catch {
      /* private mode: the choice lasts for this tab only */
    }
  }, []);

  useEffect(() => {
    apply(choice);
    setResolved(document.documentElement.classList.contains('dark') ? 'dark' : 'light');
    if (choice !== 'system') return;
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const onChange = () => {
      apply('system');
      setResolved(mq.matches ? 'dark' : 'light');
    };
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, [choice]);

  return <ThemeContext.Provider value={{ choice, resolved, setChoice }}>{children}</ThemeContext.Provider>;
}

export function useTheme() {
  return useContext(ThemeContext);
}
