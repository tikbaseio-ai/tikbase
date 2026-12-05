/**
 * Whether moving between two locations should put the page back at the top.
 * The dashboard is one window-scrolling document, so without this a long list
 * scrolled to row 40 leaves the next tab opening 40 rows down.
 */
export function shouldResetScroll(prev: string | null, next: string): boolean {
  return prev !== next;
}

/** The breakpoint where the phone tab bar (and its More sheet) stops existing. Matches Tailwind md. */
export const WIDE_QUERY = '(min-width: 768px)';
