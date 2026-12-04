import { createContext, useContext, useLayoutEffect, useState } from 'react';
import { Sun, Moon } from 'lucide-react';
import { Button } from '@/components/ui/button';

type Mode = 'dark' | 'light';
const StaffTheme = createContext<{ mode: Mode; toggle: () => void } | null>(null);

export function StaffThemeProvider({ children }: { children: React.ReactNode }) {
  const [mode, setMode] = useState<Mode>(() => {
    try {
      const saved = localStorage.getItem('cafe.staff.appearance');
      return saved === 'dark' ? 'dark' : 'light';
    } catch {
      return 'light';
    }
  });

  useLayoutEffect(() => {
    // Sync both body staff-surface and root .dark class so Tailwind dark:* utilities
    // and Radix portals (dialogs, selects, dropdowns) share the exact active theme.
    document.body.classList.add('staff-surface');
    document.body.dataset.staffTheme = mode;
    document.documentElement.classList.toggle('dark', mode === 'dark');
    try {
      localStorage.setItem('cafe.staff.appearance', mode);
    } catch {
      /* Optional preference storage. */
    }
    return () => {
      document.body.classList.remove('staff-surface');
      delete document.body.dataset.staffTheme;
      document.documentElement.classList.remove('dark');
    };
  }, [mode]);

  return (
    <StaffTheme.Provider value={{ mode, toggle: () => setMode(m => (m === 'dark' ? 'light' : 'dark')) }}>
      {children}
    </StaffTheme.Provider>
  );
}

export function StaffThemeToggle() {
  const theme = useContext(StaffTheme);
  if (!theme) return null;
  const isDark = theme.mode === 'dark';
  return (
    <Button
      type="button"
      variant="outline"
      size="icon"
      className="staff-theme-toggle h-10 w-10 min-h-10 min-w-10 rounded-xl border-border/80 bg-card hover:bg-accent text-foreground cursor-pointer shrink-0"
      onClick={theme.toggle}
      aria-label={`Switch to ${isDark ? 'light' : 'dark'} mode`}
      title={`Switch to ${isDark ? 'light' : 'dark'} mode`}
    >
      {isDark ? <Sun className="h-4 w-4" aria-hidden="true" /> : <Moon className="h-4 w-4" aria-hidden="true" />}
    </Button>
  );
}
