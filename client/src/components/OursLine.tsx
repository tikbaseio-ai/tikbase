import { SourceTag } from '@/components/SourceTag';
import type { KalodataFigure } from '@/lib/source-label';

/**
 * The secondary line under a Kalodata-first headline: our own figure for the same
 * field, with its own Measured or Modeled tag. Drawn only when we have one, and
 * only in Kalodata-first mode. The two numbers are shown side by side, never
 * combined.
 */
export function OursLine({
  ours,
  format,
  className = '',
}: {
  ours: NonNullable<KalodataFigure['ours']>;
  format: (n: number) => string;
  className?: string;
}) {
  return (
    <span className={`inline-flex flex-wrap items-center gap-x-1.5 text-[11px] leading-4 text-muted-foreground ${className}`} data-testid="ours-line">
      <span>Ours</span>
      <span className="font-mono">{format(ours.value)}</span>
      <SourceTag kind={ours.kind} />
    </span>
  );
}
