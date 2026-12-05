import { Link } from 'wouter';
import { Sparkles, Lock } from 'lucide-react';
import { Thumb } from '@/components/Thumb';
import { NA } from '@/components/NA';
import { notTrackedText } from '@/lib/last-measured';
import { SaveButton } from '@/components/SaveButton';
import { ConfidenceDot } from '@/components/ConfidenceDot';
import { GrowthCell } from '@/components/GrowthCell';
import { LastMeasuredChip } from '@/components/LastMeasuredChip';
import { formatMoney, formatPrice } from '@/lib/format';
import { formatCompactNumber } from '@/lib/estimates';
import { productDetailPath } from '@/components/ProductSearch';
import { pickWindow, salesLabel, windowPhrase } from '@/lib/window-label';
import type { ProductTrend, TrendRange } from '@/lib/trends';
import type { KalodataFigure } from '@/lib/source-label';

export interface CardWindow {
  revenue: number;
  unitsSold: number;
  hasRealDelta: boolean;
  hasRealPrice: boolean;
  errorBandPct?: number | null;
  averagedOverDays?: number | null;
  trendFactor?: number | null;
  realizedPriceFactor?: number | null;
  staleSince?: string | null;
}

export interface CardProduct {
  product_id: string;
  title: string;
  seller_name?: string | null;
  sale_price?: number | null;
  windows?: Record<string, CardWindow | null>;
  opportunity?: boolean;
  /** Date of the newest snapshot behind this product's numbers, YYYY-MM-DD. */
  last_measured?: string | null;
}

/**
 * The product tile used everywhere a product is listed: a large square image,
 * two lines of title, the price, one clear "sales this week" figure and a growth
 * chip. The whole tile is the link (stretched from the title); save sits above it.
 *
 * Growth is Pro. For a free caller the chip is a lock, because the server sends
 * no growth to free callers and the tile must not look like it has an answer.
 */
export function ProductCard({
  product,
  rank,
  saved,
  onToggleSave,
  isPaid,
  trend,
  kalodataGrowth,
  trendLoading = false,
  trendRange,
  onLockedGrowth,
  priority = false,
  days = 7,
}: {
  product: CardProduct;
  rank?: number;
  saved: boolean;
  onToggleSave: () => void;
  isPaid: boolean;
  trend?: ProductTrend;
  kalodataGrowth?: KalodataFigure;
  trendLoading?: boolean;
  trendRange: TrendRange;
  onLockedGrowth: () => void;
  priority?: boolean;
  /** The ranking window the figure and its label describe. */
  days?: number;
}) {
  // The window the list is ranked by, not always 7: a hardcoded 7 showed N/A
  // on every timeframe whose products were not also in the 7 day payload.
  const w = pickWindow(product.windows, days);
  const price = product.sale_price || 0;
  return (
    <article
      className="group relative flex flex-col"
      data-testid={`product-card-${product.product_id}`}
    >
      {/* Through the cache-through proxy: signed CDN urls in the payload 403
          once the signature lapses. */}
      <Thumb
        src={`/api/thumb?product_id=${encodeURIComponent(product.product_id)}`}
        className="w-full rounded-2xl shadow-soft ring-1 ring-black/5 dark:ring-white/5 transition-transform duration-500 ease-spring group-hover:scale-[1.015] group-active:scale-[0.99]"
        priority={priority}
      >
        {rank != null && (
          <span
            className={`absolute left-2.5 top-2.5 inline-flex h-7 min-w-7 items-center justify-center rounded-full px-2 font-mono text-[12px] font-bold ${
              rank <= 3
                ? 'bg-primary text-primary-foreground shadow-soft'
                : 'bg-background/80 text-foreground backdrop-blur-md'
            }`}
          >
            {rank}
          </span>
        )}
        {product.opportunity && (
          <span
            className="absolute bottom-2.5 left-2.5 inline-flex items-center gap-1 rounded-full bg-background/80 px-2.5 py-1 text-[11px] font-semibold text-primary-bright backdrop-blur-md"
            title="Opportunity: measured sales in this window's top revenue quartile, promoted by fewer creators than the median product on this page. Proven demand, little competition."
            data-testid="opportunity-badge"
          >
            <Sparkles size={11} /> Opportunity
          </span>
        )}
      </Thumb>

      <div className="absolute right-0 top-0">
        <SaveButton saved={saved} onToggle={onToggleSave} overlay />
      </div>

      <div className="mt-3 flex min-w-0 flex-1 flex-col px-0.5">
        <Link
          href={productDetailPath(product.product_id)}
          className="line-clamp-2 min-h-[2.5rem] text-[14px] font-medium leading-5 text-foreground no-underline after:absolute after:inset-0 after:content-[''] after:rounded-2xl"
          data-testid={`product-link-${product.product_id}`}
        >
          {product.title}
        </Link>
        <div className="mt-1.5 flex items-center justify-between gap-2">
          {price > 0 ? (
            <span className="font-mono text-[17px] font-semibold tracking-tight text-foreground">{formatPrice(price)}</span>
          ) : (
            <NA reason="TikTok has not reported a price for this product" />
          )}
          {product.seller_name && (
            <span className="min-w-0 truncate text-xs text-muted-foreground">{product.seller_name}</span>
          )}
        </div>

        <div className="mt-3 flex items-end justify-between gap-2 border-t border-border/70 pt-3">
          <div className="min-w-0">
            <p className="text-[11px] font-medium text-muted-foreground">{salesLabel(days)}</p>
            {w && w.revenue > 0 ? (
              <p className="mt-0.5 flex items-center gap-1.5">
                <ConfidenceDot hasRealDelta={w.hasRealDelta} hasRealPrice={w.hasRealPrice} errorBandPct={w.errorBandPct} averagedOverDays={w.averagedOverDays} trendFactor={w.trendFactor} realizedPriceFactor={w.realizedPriceFactor} />
                <span className="font-mono text-xl font-bold leading-none tracking-tight text-foreground">
                  {w.hasRealPrice ? '' : '≈'}{formatMoney(w.revenue)}
                </span>
              </p>
            ) : notTrackedText(w?.staleSince) ? (
              <p className="mt-1 text-[12px] text-muted-foreground" title="Our newest sales reading is more than three weeks old, so there is no figure. That is not the same as zero sales." data-testid="not-tracked">{notTrackedText(w?.staleSince)}</p>
            ) : (
              <p className="mt-1"><NA reason={`Not ranked ${windowPhrase(days)}, so there is no figure. That is not the same as zero sales.`} /></p>
            )}
            {w && w.unitsSold > 0 && (
              <p className="mt-0.5 font-mono text-[11px] text-muted-foreground">{formatCompactNumber(w.unitsSold)} units</p>
            )}
            <LastMeasuredChip date={product.last_measured} className="mt-1.5" />
          </div>
          <div className="relative z-10 flex-shrink-0">
            {!isPaid ? (
              <button
                type="button"
                onClick={onLockedGrowth}
                className="relative inline-flex h-7 items-center gap-1 rounded-full bg-secondary px-2.5 text-[11px] font-semibold text-muted-foreground before:absolute before:-inset-x-1 before:-inset-y-2 before:content-['']"
                aria-label="Unlock growth"
              >
                <Lock size={10} /> Growth
              </button>
            ) : trendLoading && !trend ? (
              <span className="inline-block h-6 w-14 rounded-full bg-muted shimmer" aria-hidden="true" />
            ) : (
              <GrowthCell trend={trend} range={trendRange} kalodata={kalodataGrowth} />
            )}
          </div>
        </div>
      </div>
    </article>
  );
}

export function ProductCardSkeleton() {
  return (
    <div className="flex flex-col" aria-hidden="true">
      <div className="aspect-square w-full rounded-2xl bg-muted shimmer" />
      <div className="mt-3 space-y-2 px-0.5">
        <div className="h-3.5 w-11/12 rounded-full bg-muted shimmer" />
        <div className="h-3.5 w-7/12 rounded-full bg-muted shimmer" />
        <div className="h-5 w-16 rounded-full bg-muted shimmer" />
        <div className="mt-3 h-8 w-24 rounded-xl bg-muted shimmer" />
      </div>
    </div>
  );
}
