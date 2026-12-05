import { LockedPreview } from '@/components/UpgradeCard';
import { NA } from '@/components/NA';
import { Skeleton } from '@/components/ui/skeleton';
import { useEffect, useState } from 'react';
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { fetchTrends, TREND_RANGES, trendReason, emptyChartText, axisTitle, formatGrowth, type ProductTrend, type TrendRange } from '@/lib/trends';
import { InfoTip } from '@/components/InfoTip';

const fmtMoney = (n: number) => (n >= 1000 ? `$${(n / 1000).toFixed(1).replace(/\.0$/, '')}K` : `$${Math.round(n)}`);

/**
 * Sales over time for one product, from the daily sold_count snapshots.
 *
 * Honesty rules, all visible on screen:
 *   - bars are units per day between real snapshots; where snapshots are more
 *     than a day apart the bar is an average across the gap and says so;
 *   - "revenue" is units x the listed price on that snapshot, labelled an
 *     estimate, and absent for a snapshot with no price;
 *   - a range we do not have history for says how much history exists instead
 *     of drawing a short chart under a long label.
 */
export function ProductSalesChart({ productId, isPaid, onUpgrade }: {
  productId: string;
  isPaid: boolean;
  onUpgrade: () => void;
}) {
  const [range, setRange] = useState<TrendRange>(30);
  const [metric, setMetric] = useState<'units' | 'revenue'>('units');
  const [trend, setTrend] = useState<ProductTrend | null>(null);
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (!isPaid) return;
    let cancelled = false;
    setLoading(true); setFailed(false);
    fetchTrends([productId], range, true)
      .then(r => { if (!cancelled) setTrend(r.trends[productId] ?? null); })
      .catch(() => { if (!cancelled) { setFailed(true); setTrend(null); } })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [productId, range, isPaid]);

  const hasRevenue = !!trend?.points.some(p => p.r != null);
  const showing = metric === 'revenue' && hasRevenue ? 'revenue' : 'units';
  const data = (trend?.points ?? []).map(p => ({
    d: p.d.slice(5),
    value: showing === 'revenue' ? p.r ?? 0 : p.u,
    gap: p.gap ?? 1,
  }));

  return (
    <div className="mb-10" data-testid="product-sales-chart">
      <div className="flex flex-wrap items-center gap-2 mb-3">
        <h2 className="text-xl font-semibold tracking-tight text-foreground">Sales trend</h2>
        <InfoTip size={12}>
          Units sold per day, taken from TikTok Shop's cumulative sold count in our daily
          snapshots. Estimated revenue is those units times the listed price on the day, not
          measured payouts. Where we have no snapshot for a day, the bar averages the gap.
        </InfoTip>
        {isPaid && (
          <div className="ml-auto flex items-center gap-2">
            <div className="flex items-center gap-0.5 bg-secondary rounded-full p-1">
              {(['units', 'revenue'] as const).map(m => (
                <button key={m} onClick={() => setMetric(m)} disabled={m === 'revenue' && !hasRevenue}
                  className={`h-11 md:h-8 px-3.5 rounded-full text-xs font-medium transition-colors disabled:opacity-30 ${showing === m ? 'bg-card text-foreground shadow-soft' : 'text-muted-foreground hover:text-foreground'}`}>
                  {m === 'units' ? 'Units' : 'Est. revenue'}
                </button>
              ))}
            </div>
            <div className="flex items-center gap-0.5 bg-secondary rounded-full p-1">
              {TREND_RANGES.map(r => (
                <button key={r} onClick={() => setRange(r)}
                  className={`h-11 md:h-8 min-w-11 px-3 rounded-full text-xs font-mono font-medium transition-colors ${range === r ? 'bg-card text-foreground shadow-soft' : 'text-muted-foreground hover:text-foreground'}`}>
                  {r}d
                </button>
              ))}
            </div>
          </div>
        )}
      </div>

      <div className="surface px-5 py-4">
        {!isPaid ? (
          <LockedPreview
            testId="chart-upsell"
            minHeight={260}
            title="Unlock the daily sales chart"
            description="Daily units, growth and the prior-period comparison for this product."
            onClick={onUpgrade}
          >
            {/* Decoration only: fixed bar heights, not this product's sales. */}
            <div className="flex h-48 items-end gap-1.5 px-2">
              {[38, 52, 44, 61, 58, 72, 66, 80, 74, 90, 84, 96, 88, 70, 78, 92, 100, 86, 94, 82].map((h, i) => (
                <div key={i} className="flex-1 rounded-t-md bg-primary" style={{ height: `${h}%` }} />
              ))}
            </div>
          </LockedPreview>
        ) : loading ? (
          <Skeleton className="h-52 w-full rounded-xl" />
        ) : failed ? (
          <p className="py-8 text-center text-xs text-muted-foreground">Could not load the sales history. Try reloading.</p>
        ) : !trend || data.length < 2 ? (
          <p className="py-8 text-center text-xs text-muted-foreground" data-testid="chart-empty">
            {emptyChartText(trend, range)}
          </p>
        ) : (
          <>
            <div className="flex flex-wrap gap-x-6 gap-y-1 mb-3 text-[11px] text-muted-foreground">
              <span>Last {range}d <span className="font-mono text-foreground">{trend.units != null ? trend.units.toLocaleString() + ' units' : <NA />}</span></span>
              <span>Prior {range}d <span className="font-mono text-foreground">{trend.priorUnits != null ? trend.priorUnits.toLocaleString() + ' units' : <NA />}</span></span>
              <span title={trendReason(trend, range)}>Growth <span className="font-mono text-foreground">{trend.growth != null ? formatGrowth(trend.growth) : <NA reason={trendReason(trend, range)} />}</span></span>
              <span>History <span className="font-mono text-foreground">{trend.historyDays}d</span></span>
            </div>
            {trend.status === 'short-history' && (
              <p className="text-[11px] text-muted-foreground mb-2">
                Only {trend.historyDays} days of history, so a {range}-day growth comparison is not available.
              </p>
            )}
            <p className="mb-1 text-[11px] text-muted-foreground" data-testid="chart-axis-title">
              {axisTitle(showing)}, {data.length} {data.length === 1 ? 'bar' : 'bars'} over the last {range} days (one per snapshot interval)
            </p>
            <div className="h-48">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={data} margin={{ top: 4, right: 4, left: 8, bottom: 0 }}>
                  <CartesianGrid vertical={false} stroke="hsl(var(--border))" />
                  <XAxis dataKey="d" tick={{ fontSize: 10, fill: 'hsl(var(--muted-foreground))' }} tickLine={false} axisLine={false} minTickGap={24} />
                  <YAxis width={44} label={{ value: showing === 'revenue' ? 'USD / day' : 'units / day', angle: -90, position: 'insideLeft', offset: 14, style: { fontSize: 10, fill: 'hsl(var(--muted-foreground))', textAnchor: 'middle' } }} tick={{ fontSize: 10, fill: 'hsl(var(--muted-foreground))' }} tickLine={false} axisLine={false}
                    tickFormatter={(v: number) => (showing === 'revenue' ? fmtMoney(v) : String(Math.round(v)))} />
                  <Tooltip
                    cursor={{ fill: 'hsl(var(--secondary))' }}
                    contentStyle={{ background: 'hsl(var(--card))', border: '1px solid hsl(var(--border))', borderRadius: 12, fontSize: 12 }}
                    formatter={(v: number, _n, item: any) => [
                      (showing === 'revenue' ? '$' + Math.round(v).toLocaleString() : Math.round(v).toLocaleString() + ' units') +
                        (item?.payload?.gap > 1 ? ` (avg over ${item.payload.gap}d)` : ''),
                      showing === 'revenue' ? 'Est. revenue / day' : 'Units / day',
                    ]}
                  />
                  <Bar dataKey="value" fill="hsl(var(--primary))" radius={[6, 6, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
