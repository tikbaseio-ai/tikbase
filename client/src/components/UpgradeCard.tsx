import type { ReactNode } from 'react';
import { Lock, Sparkles } from 'lucide-react';

/**
 * The one place a free caller is told there is more. A card that says what is
 * behind the gate and gives one clear action, so a gated list reads as a
 * designed stopping point rather than a table that ran out.
 */
export function UpgradeCard({
  title,
  description,
  cta = 'Unlock with Pro',
  onClick,
  testId,
  compact = false,
}: {
  title: string;
  description?: string;
  cta?: string;
  onClick: () => void;
  testId?: string;
  compact?: boolean;
}) {
  return (
    <div
      className={`relative overflow-hidden rounded-2xl border border-primary/20 bg-card text-center flex flex-col items-center shadow-soft ${
        compact ? 'px-5 py-5' : 'px-6 py-9 md:px-10 md:py-12'
      }`}
      data-testid={testId}
    >
      <div className="pointer-events-none absolute inset-x-0 -top-24 h-48 bg-primary/10 blur-3xl" aria-hidden="true" />
      <div className="relative mb-3 flex h-11 w-11 items-center justify-center rounded-full bg-primary/12 text-primary-bright">
        <Lock size={18} />
      </div>
      <p className={`relative font-semibold tracking-tight text-foreground ${compact ? 'text-base' : 'text-xl'}`}>{title}</p>
      {description && <p className="relative mt-1.5 max-w-md text-sm leading-relaxed text-muted-foreground">{description}</p>}
      <button
        type="button"
        onClick={onClick}
        className="relative mt-5 inline-flex h-11 items-center justify-center rounded-full bg-primary px-7 text-sm font-semibold text-primary-foreground shadow-soft transition-transform duration-200 ease-spring active:scale-[0.97] w-full sm:w-auto"
      >
        {cta}
      </button>
    </div>
  );
}

/**
 * A gated block that still shows its shape. The preview is rendered, blurred and
 * inert behind a frosted layer, with the upgrade card on top. The blurred rows
 * are decoration, so they are aria-hidden and never carry real figures that the
 * server withheld: callers pass placeholder structure, not data.
 */
export function LockedPreview({
  children,
  title,
  description,
  cta,
  onClick,
  testId,
  minHeight = 220,
}: {
  children: ReactNode;
  title: string;
  description?: string;
  cta?: string;
  onClick: () => void;
  testId?: string;
  minHeight?: number;
}) {
  return (
    <div className="relative overflow-hidden rounded-2xl" style={{ minHeight }} data-testid={testId}>
      <div className="pointer-events-none select-none blur-[7px] opacity-60" aria-hidden="true">
        {children}
      </div>
      <div className="absolute inset-0 flex items-center justify-center bg-background/40 p-4">
        <div className="w-full max-w-sm">
          <UpgradeCard compact title={title} description={description} cta={cta} onClick={onClick} />
        </div>
      </div>
    </div>
  );
}

export function ProBadge() {
  return (
    <span className="inline-flex items-center gap-1 rounded-full bg-primary/12 px-2 py-0.5 text-[11px] font-semibold text-primary-bright">
      <Sparkles size={10} /> Pro
    </span>
  );
}
