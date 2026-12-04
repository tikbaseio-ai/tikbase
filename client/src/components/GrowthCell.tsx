import { TrendingUp, TrendingDown } from 'lucide-react';
import { formatGrowth, trendReason, type ProductTrend, type TrendRange } from '@/lib/trends';
import { NA } from '@/components/NA';
import { SourceTag } from '@/components/SourceTag';
import { OursLine } from '@/components/OursLine';
import { formatKalodataPercent, kalodataKind, kalodataNote, showsOurs, type KalodataFigure } from '@/lib/source-label';

/** Growth % as a small chip with its direction. A growth we cannot measure is
 *  N/A with the reason on hover, never 0%. */
export function GrowthCell({
  trend,
  range,
  kalodata,
}: {
  trend: ProductTrend | undefined;
  range: TrendRange;
  /** Shown only when we hold no growth of our own, and always labelled as Kalodata's. */
  kalodata?: KalodataFigure;
}) {
  // Kalodata-first mode: Kalodata leads, and our own growth (when we have one)
  // sits under it. Nothing is combined.
  if (kalodata?.primary) {
    return (
      <span className="inline-flex flex-col items-end gap-1" data-testid="growth-kalodata-primary">
        <span className="inline-flex items-center rounded-full bg-muted px-2 py-0.5 font-mono text-[12px] font-semibold leading-4 text-foreground" title={kalodataNote(kalodata)}>
          {kalodata.value >= 0 && !kalodata.text?.startsWith('>') ? '+' : ''}{formatKalodataPercent(kalodata)}
        </span>
        <SourceTag kind={kalodataKind(kalodata)} url={kalodata.url} title={kalodataNote(kalodata)} />
        {showsOurs(kalodata) && (
          <OursLine ours={kalodata.ours} format={(n) => formatGrowth(n)} />
        )}
      </span>
    );
  }
  if (!trend || trend.growth == null) {
    if (kalodata) {
      return (
        <span className="inline-flex flex-col items-end gap-1" data-testid="growth-kalodata">
          <span className="inline-flex items-center rounded-full bg-muted px-2 py-0.5 font-mono text-[12px] font-semibold leading-4 text-foreground" title={kalodataNote(kalodata)}>
            {kalodata.value >= 0 && !kalodata.text?.startsWith('>') ? '+' : ''}{formatKalodataPercent(kalodata)}
          </span>
          <SourceTag kind={kalodataKind(kalodata)} url={kalodata.url} title={kalodataNote(kalodata)} />
        </span>
      );
    }
    return <NA reason={trendReason(trend, range)} />;
  }
  const up = trend.growth >= 0;
  return (
    <span
      className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 font-mono text-[12px] font-semibold leading-4 ${
        up ? 'bg-primary/12 text-primary-bright' : 'bg-destructive/10 text-destructive'
      }`}
      title={trendReason(trend, range)}
      data-testid="growth-chip"
    >
      {up ? <TrendingUp size={11} /> : <TrendingDown size={11} />}
      {formatGrowth(trend.growth)}
    </span>
  );
}
