// Names for a ranking window, so a figure is labelled with the period it covers.
// The products page ranks by 7, 14, 30, 90, 180 or 365 days; a card that always
// said "Sales this week" while showing (or failing to show) another window's
// number was the QA finding this exists to prevent.

const NAMES: Record<number, string> = {
  7: 'this week',
  14: 'last 2 weeks',
  30: 'last 30 days',
  90: 'last 3 months',
  180: 'last 6 months',
  365: 'last year',
};

/** "this week", "last 2 weeks", ... for a window length in days. */
export function windowPhrase(days: number): string {
  return NAMES[days] ?? `last ${days} days`;
}

/** Card caption: "Sales this week" for 7, "Sales, last 2 weeks" for 14. */
export function salesLabel(days: number): string {
  return days === 7 ? 'Sales this week' : `Sales, ${windowPhrase(days)}`;
}

/** The figure for the window the page is ranking by, or undefined when it is absent. */
export function pickWindow<T>(windows: Record<string, T | null> | undefined, days: number): T | null | undefined {
  return windows?.[String(days)];
}
