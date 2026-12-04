import { Clock } from 'lucide-react';
import { lastMeasuredIsStale, lastMeasuredText } from '@/lib/last-measured';

/**
 * "Measured today" / "Measured 5d ago" / "Measured Nov 21": the date of the newest
 * snapshot behind this product's numbers. Not drawn when there is no date.
 */
export function LastMeasuredChip({ date, className = '' }: { date?: string | null; className?: string }) {
  const text = lastMeasuredText(date);
  if (!text) return null;
  const stale = lastMeasuredIsStale(date);
  return (
    <span
      className={`inline-flex items-center gap-1 whitespace-nowrap rounded-full px-2 py-0.5 text-[10px] font-medium leading-4 ${
        stale ? 'bg-warning/10 text-warning' : 'bg-muted text-muted-foreground'
      } ${className}`}
      title={`Newest snapshot of this product: ${String(date).slice(0, 10)}`}
      data-testid="last-measured-chip"
    >
      <Clock size={9} aria-hidden="true" />
      {text}
    </span>
  );
}
