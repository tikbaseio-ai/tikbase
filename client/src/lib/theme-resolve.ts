/**
 * Which theme a visitor gets. Pure, so the rule is tested. The inline script in
 * index.html repeats this logic (it must run before the bundle loads); keep the
 * two in step.
 *
 * - nothing stored (a new visitor): dark, whatever the OS says
 * - 'light' or 'dark' stored: that choice
 * - 'system' stored (picked explicitly in the toggle): follow the OS
 */
export type ThemeChoice = 'system' | 'light' | 'dark';

export function parseStored(v: string | null | undefined): ThemeChoice {
  return v === 'light' || v === 'dark' || v === 'system' ? v : 'dark';
}

export function isDark(choice: ThemeChoice, osDark: boolean): boolean {
  return choice === 'dark' || (choice === 'system' && osDark);
}
