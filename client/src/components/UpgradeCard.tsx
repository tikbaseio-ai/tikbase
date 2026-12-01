import { Lock } from 'lucide-react';

/**
 * The one place a free caller is told there is more. It replaces the old
 * full-width banner-button: a card that says what is behind the gate and gives
 * one clear action, so a gated list reads as a designed stopping point rather
 * than a table that ran out.
 */
export function UpgradeCard({
  title,
  description,
  cta = 'Unlock with Pro',
  onClick,
  testId,
}: {
  title: string;
  description?: string;
  cta?: string;
  onClick: () => void;
  testId?: string;
}) {
  return (
    <div
      className="rounded-xl border border-primary/30 bg-primary/5 px-5 py-6 md:px-8 text-center flex flex-col items-center"
      data-testid={testId}
    >
      <div className="h-10 w-10 rounded-full bg-primary/15 flex items-center justify-center mb-3">
        <Lock size={16} className="text-primary-bright" />
      </div>
      <p className="text-base font-semibold text-foreground">{title}</p>
      {description && <p className="text-sm text-muted-foreground mt-1 max-w-md">{description}</p>}
      <button
        type="button"
        onClick={onClick}
        className="mt-4 h-11 px-6 rounded-lg bg-primary text-primary-foreground text-sm font-semibold hover:bg-primary/90 transition-colors w-full sm:w-auto"
      >
        {cta}
      </button>
    </div>
  );
}
