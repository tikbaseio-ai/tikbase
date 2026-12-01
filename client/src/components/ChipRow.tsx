import { useEffect, useRef } from 'react';
import { Lock } from 'lucide-react';

export interface Chip<T extends string> {
  value: T;
  label: string;
  /** Shown with a lock. The tap still fires: the page decides what happens. */
  locked?: boolean;
  testId?: string;
}

/**
 * Horizontally scrolling category chips (the Amazon and TikTok pattern). Edge to
 * edge on a phone, the active chip scrolls itself into view, and each chip is a
 * 44px target on touch.
 */
export function ChipRow<T extends string>({
  chips,
  value,
  onChange,
  ariaLabel,
  className = '',
}: {
  chips: Chip<T>[];
  value: T | null;
  onChange: (v: T) => void;
  ariaLabel: string;
  className?: string;
}) {
  const activeRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    // Scroll the row, never the page: scrollIntoView would also move the document.
    const el = activeRef.current;
    const row = el?.parentElement;
    if (el && row) row.scrollTo({ left: el.offsetLeft - row.clientWidth / 2 + el.clientWidth / 2, behavior: 'smooth' });
  }, [value]);

  return (
    <div
      role="group"
      aria-label={ariaLabel}
      className={`scroll-row -mx-5 px-5 md:mx-0 md:px-0 py-1 ${className}`}
    >
      {chips.map(c => {
        const active = value === c.value;
        return (
          <button
            key={c.value}
            ref={active ? activeRef : undefined}
            type="button"
            aria-pressed={active}
            onClick={() => onChange(c.value)}
            data-testid={c.testId}
            className={`inline-flex h-11 md:h-9 items-center gap-1.5 whitespace-nowrap rounded-full px-4 text-sm font-medium transition-[background-color,color,transform] duration-200 ease-spring active:scale-[0.96] ${
              active
                ? 'bg-foreground text-background shadow-soft'
                : 'bg-card text-foreground/80 border border-card-border hover:bg-secondary'
            }`}
          >
            {c.label}
            {c.locked && <Lock size={11} className="opacity-60" aria-label="Pro" />}
          </button>
        );
      })}
    </div>
  );
}
