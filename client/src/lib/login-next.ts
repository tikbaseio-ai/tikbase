// Where a logged-out visitor was trying to go. Kept in sessionStorage because
// the hash router has no query string to carry it, and a Google sign-in leaves
// the page and comes back to the root.
const KEY = 'tikbase-login-next';

export function rememberNext(path: string): void {
  try {
    if (path.startsWith('/dashboard')) sessionStorage.setItem(KEY, path);
  } catch {
    /* storage blocked: the visitor lands on the dashboard after login instead */
  }
}

export function peekNext(): string | null {
  try {
    const v = sessionStorage.getItem(KEY);
    return v && v.startsWith('/dashboard') ? v : null;
  } catch {
    return null;
  }
}

export function clearNext(): void {
  try {
    sessionStorage.removeItem(KEY);
  } catch {
    /* nothing to clear */
  }
}
