import { useState, useEffect, type ReactNode } from 'react';
import {
  NICHES,
  TIMEFRAMES,
  formatViews,
  authHeader,
  type Product,
  type ProductVideo,
} from '@/lib/supabase';
import { formatCompactNumber, type ProductEstimates } from '@/lib/estimates';
import { InfoTip } from '@/components/InfoTip';
import { useBookmarks } from '@/lib/bookmarks';
import { useSubscription } from '@/hooks/use-subscription';
import { Bookmark, ExternalLink, ChevronUp, ChevronDown, TrendingUp, Lock, Package, Sparkles, Download } from 'lucide-react';
import { Sparkline } from '@/components/Sparkline';
import { GrowthCell } from '@/components/GrowthCell';
import { fetchTrends, TREND_RANGES, type ProductTrend, type TrendRange } from '@/lib/trends';
import { LoadingBar } from '@/components/LoadingBar';
import { ConfidenceDot } from '@/components/ConfidenceDot';
import { Link } from 'wouter';
import { Pager } from '@/components/Pager';
import { Thumb } from '@/components/Thumb';
import { UpgradeCard } from '@/components/UpgradeCard';
import { FilterSheet, FilterField, Segmented, selectClass } from '@/components/FilterSheet';
import { brandProfilePath } from '@/components/GlobalSearch';
import { productDetailPath } from '@/components/ProductSearch';

/** One window's revenue block, as merged server-side by /api/top-products. */
interface WindowRevenue {
  revenue: number;
  unitsSold: number;
  hasRealDelta: boolean;
  hasRealPrice: boolean;
  errorBandPct?: number | null;
}

interface EnrichedProduct extends Product {
  metrics: ProductEstimates;
  topVideos: { video_url: string; view_count: number; cover_image_url: string }[];
  // null when the product is not ranked in that window — rendered as an em
  // dash, never $0.
  windows?: Record<string, WindowRevenue | null>;
  distinct_creators?: number;
  window_video_count?: number;
  affiliate_intensity?: number | null;
  opportunity?: boolean;
}

type SortKey =
  | 'periodViews' | 'sold_count' | 'estRevenue' | 'stock_quantity' | 'sale_price'
  | 'revenue7d' | 'revenue30d' | 'total_sold' | 'distinct_creators';
type SortDir = 'asc' | 'desc';

// Client-side cache for product API responses
const productCache = new Map<string, { data: any; timestamp: number }>();
const PRODUCT_CACHE_TTL = 30 * 60 * 1000; // 30 minutes

// Preset views (Pro). Drawn from the stored top-400 by 30-day revenue; the
// server decides the order, so there is no sort or window to pass.
type PresetId = 'high-potential' | 'rapid-growth' | 'new';
const PRESETS: { id: PresetId; label: string; short: string }[] = [
  { id: 'high-potential', label: 'High Potential Affiliate', short: 'High potential' },
  { id: 'rapid-growth', label: 'Rapid Growth', short: 'Rapid growth' },
  { id: 'new', label: 'New to TikBase', short: 'New' },
];
interface PresetMeta {
  criteria: string | null;
  pool: number;
  evaluated: number;
  unevaluated: number;
}

async function fetchProducts(
  niche: string, days: number, page: number, limit: number, sort: string, dir: string,
  preset: PresetId | null = null, presetRange: TrendRange = 7,
): Promise<{ products: EnrichedProduct[]; total: number; meta: PresetMeta | null }> {
  const cacheKey = `${niche}:${days}:${page}:${limit}:${sort}:${dir}:${preset ?? ''}:${preset ? presetRange : ''}`;
  const cached = productCache.get(cacheKey);
  if (cached && Date.now() - cached.timestamp < PRODUCT_CACHE_TTL) return cached.data;

  let data: any;
  if (preset) {
    const params = new URLSearchParams({ preset, niche, range: String(presetRange), page: String(page), limit: String(limit) });
    const res = await fetch(`/api/product-views?${params}`, { headers: await authHeader() });
    if (!res.ok) throw new Error(res.status === 404 ? 'not-ready' : 'Failed to fetch preset');
    data = await res.json();
  } else {
    const params = new URLSearchParams({ niche, days: String(days), page: String(page), limit: String(limit), sort, dir });
    const res = await fetch(`/api/top-products?${params}`, { headers: await authHeader() });
    if (!res.ok) throw new Error('Failed to fetch products');
    data = await res.json();
  }
  const result = {
    products: data.products || [],
    total: data.total || 0,
    meta: preset
      ? { criteria: data.criteria ?? null, pool: data.coverage?.pool ?? 0, evaluated: data.coverage?.evaluated ?? 0, unevaluated: data.coverage?.unevaluated ?? 0 }
      : null,
  };
  productCache.set(cacheKey, { data: result, timestamp: Date.now() });
  return result;
}

function formatRevenue(n: number): string {
  if (n >= 1_000_000) return '$' + (n / 1_000_000).toFixed(1).replace(/\.0$/, '') + 'M';
  if (n >= 1_000) return '$' + (n / 1_000).toFixed(1).replace(/\.0$/, '') + 'K';
  if (n > 0) return '$' + n.toFixed(2);
  return '--';
}

// Windows that are always columns, whatever the ranking window is.
const BASE_WINDOWS = [7, 30];

/**
 * One window's GMV cell.
 *
 * null window => the product is not in that window's ranked payload. That means
 * "not ranked", NOT "sold nothing", so it renders an em dash. Printing $0 would
 * assert a fact we do not have.
 */
function GmvCell({ w }: { w: WindowRevenue | null | undefined }) {
  if (!w) {
    return (
      <span
        className="text-muted-foreground text-xs font-mono"
        title="Not ranked in this window — no figure, which is not the same as zero sales."
      >
        —
      </span>
    );
  }
  return (
    <div
      className="flex items-center justify-end gap-1.5"
      title={
        `${w.unitsSold.toLocaleString()} units in window` +
        (w.hasRealPrice ? '' : ' · price estimated from category median')
      }
    >
      <ConfidenceDot hasRealDelta={w.hasRealDelta} hasRealPrice={w.hasRealPrice} errorBandPct={w.errorBandPct} />
      <span className="font-mono text-xs font-semibold text-foreground">
        {w.revenue > 0 ? `${w.hasRealPrice ? '' : '≈'}${formatRevenue(w.revenue)}` : '—'}
      </span>
    </div>
  );
}



export default function ProductsPage() {
  const [niche, setNiche] = useState(NICHES[0].slug);
  const { isPaid, showPaywall } = useSubscription();
  const [timeframe, setTimeframe] = useState(TIMEFRAMES[1]); // "2 Weeks"
  const [pageProducts, setPageProducts] = useState<EnrichedProduct[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [sortKey, setSortKey] = useState<SortKey>('estRevenue');
  const [sortDir, setSortDir] = useState<SortDir>('desc');
  const [mode, setMode] = useState<'bestsellers' | 'trending'>('bestsellers');
  const [page, setPage] = useState(1);
  // Preset view (Pro) and the range the trend columns are measured over.
  const [preset, setPreset] = useState<PresetId | null>(null);
  const [presetMeta, setPresetMeta] = useState<PresetMeta | null>(null);
  const [fetchFailed, setFetchFailed] = useState<string | null>(null);
  const [trendRange, setTrendRange] = useState<TrendRange>(30);
  const [trends, setTrends] = useState<Record<string, ProductTrend>>({});
  const [trendsLoading, setTrendsLoading] = useState(false);
  const [exporting, setExporting] = useState(false);
  // Presets compare equal windows over at most 30 days (the server rejects 90).
  const effectiveRange: TrendRange = preset && trendRange === 90 ? 30 : trendRange;

  // Ranking presets. Best Sellers = actual performance (revenue from real/
  // estimated units sold in the window). Trending = fastest-rising video
  // attention. Both are just a default sort over the same data; users can
  // still click any column to re-sort.
  function applyMode(next: 'bestsellers' | 'trending') {
    setMode(next);
    setPreset(null);
    setSortKey(next === 'bestsellers' ? 'estRevenue' : 'periodViews');
    setSortDir('desc');
  }
  const { isProductBookmarked, toggleProductBookmark } = useBookmarks();

  const limit = 50;
  const totalPages = Math.ceil(total / limit);

  // 7d and 30d are permanent columns. Any other selected timeframe earns an
  // extra column after 30d rather than replacing one, so switching the ranking
  // window never hides the two windows the hierarchy is built around.
  const extraWindow = preset || BASE_WINDOWS.includes(timeframe.days) ? null : timeframe.days;

  // Free users get the real top 10 on the 1 Week window (server enforces
  // all/7d/top-10; align the UI so the active pill matches what's returned).
  useEffect(() => {
    if (!isPaid) {
      const oneWeek = TIMEFRAMES.find(t => t.label === '1 Week');
      if (oneWeek) setTimeframe(oneWeek);
    }
  }, [isPaid]);

  useEffect(() => { setPage(1); }, [timeframe, sortKey, sortDir, preset, trendRange]);

  // Fetch products from server-side endpoint
  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setFetchFailed(null);
    fetchProducts(niche, timeframe.days, page, limit, sortKey, sortDir, preset, effectiveRange)
      .then(res => {
        if (!cancelled) {
          setPageProducts(res.products);
          setTotal(res.total);
          setPresetMeta(res.meta);
          setLoading(false);
        }
      })
      .catch((e: Error) => {
        if (cancelled) return;
        // A failed preset must not leave the previous view on screen under the
        // new preset's name.
        if (preset) {
          setPageProducts([]);
          setTotal(0);
          setPresetMeta(null);
          setFetchFailed(e.message === 'not-ready'
            ? 'Rankings for this category are not ready yet. Try All, or check back after the next refresh.'
            : 'Could not load this view. Try again in a moment.');
        }
        setLoading(false);
      });
    return () => { cancelled = true; };
  }, [niche, timeframe, page, sortKey, sortDir, preset, effectiveRange]);

  // Trend + growth for the rows on screen. Pro only: the server omits them for
  // free callers, so a free user is never asked and the cells show a lock.
  useEffect(() => {
    if (!isPaid || pageProducts.length === 0) { setTrends({}); return; }
    let cancelled = false;
    setTrendsLoading(true);
    fetchTrends(pageProducts.map(p => p.product_id), effectiveRange)
      .then(r => { if (!cancelled) setTrends(r.trends); })
      .catch(() => { if (!cancelled) setTrends({}); })
      .finally(() => { if (!cancelled) setTrendsLoading(false); });
    return () => { cancelled = true; };
  }, [pageProducts, effectiveRange, isPaid]);

  async function exportCsv() {
    if (!isPaid) { showPaywall('export'); return; }
    setExporting(true);
    try {
      const params = new URLSearchParams({ niche, days: String(timeframe.days), range: String(effectiveRange) });
      if (preset) params.set('preset', preset);
      const res = await fetch(`/api/export-products?${params}`, { headers: await authHeader() });
      if (!res.ok) throw new Error('export failed');
      const blob = await res.blob();
      const name = /filename="([^"]+)"/.exec(res.headers.get('Content-Disposition') || '')?.[1] || 'tikbase-products.csv';
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url; a.download = name;
      document.body.appendChild(a); a.click(); a.remove();
      URL.revokeObjectURL(url);
    } catch {
      setFetchFailed('Export failed. Try again in a moment.');
    } finally {
      setExporting(false);
    }
  }

  // Pre-fetch the OTHER timeframes for snappier tab switching — but only after
  // the current view has loaded, and sequentially, so we don't fire several
  // heavy uncached computations at once and starve the foreground request.
  useEffect(() => {
    if (loading || preset) return;
    let cancelled = false;
    const others = TIMEFRAMES.filter(t => t.days !== timeframe.days);
    (async () => {
      for (const t of others) {
        if (cancelled) return;
        await fetchProducts(niche, t.days, 1, limit, sortKey, sortDir).catch(() => {});
      }
    })();
    return () => { cancelled = true; };
  }, [niche, loading, preset]);

  function toggleSort(key: SortKey) {
    if (preset) return; // the preset fixes the order
    if (sortKey === key) setSortDir(d => d === 'desc' ? 'asc' : 'desc');
    else { setSortKey(key); setSortDir('desc'); }
  }

  function SortHeader({ label, sortKeyVal, tip, className = '' }: { label: string; sortKeyVal: SortKey; tip?: ReactNode; className?: string }) {
    const active = sortKey === sortKeyVal;
    return (
      <th
        className={`py-3 px-3 font-medium text-[11px] cursor-pointer select-none hover:text-foreground transition-colors ${active ? 'text-primary' : 'text-muted-foreground'} ${className}`}
        onClick={() => toggleSort(sortKeyVal)}
      >
        <div className={`flex items-center gap-1 ${className.includes('text-left') ? '' : 'justify-end'}`}>
          {label}
          {tip && <InfoTip size={11}>{tip}</InfoTip>}
          {active && (sortDir === 'desc' ? <ChevronDown size={12} className="text-primary" /> : <ChevronUp size={12} className="text-primary" />)}
        </div>
      </th>
    );
  }

  const nicheLabel = NICHES.find(n => n.slug === niche)?.label ?? 'All Categories';
  const filterSummary = [nicheLabel, preset ? '30 Days' : timeframe.label, ...(mode === 'trending' ? ['Trending'] : [])].join(' \u00b7 ');

  return (
    <div className="p-5 md:p-8" data-testid="products-page">
      <div className="mb-5">
        <h1 className="text-xl font-semibold text-foreground mb-1">Top Products</h1>
        <p className="text-sm text-muted-foreground">
          {preset
            ? 'Opportunity view over the top 400 products by 30-day revenue.'
            : mode === 'bestsellers'
              ? 'The best-performing products in your selected timeframe, ranked by revenue from units sold.'
              : 'Products with the fastest-rising TikTok video attention in your selected timeframe.'}
        </p>
      </div>

      {/* Opportunity presets (Pro). Locked for free, with the paywall on click;
          the server refuses them for free callers regardless. */}
      <div className="mb-4 -mx-5 px-5 md:mx-0 md:px-0 overflow-x-auto" data-testid="preset-bar">
        <Segmented<string>
          ariaLabel="View"
          value={preset ?? 'all'}
          onChange={v => {
            if (v === 'all') { setPreset(null); return; }
            if (!isPaid) { showPaywall('presets'); return; }
            setPreset(v as PresetId);
          }}
          options={[
            { value: 'all', label: 'All', testId: 'preset-all' },
            ...PRESETS.map(pr => ({ value: pr.id, label: pr.short, locked: !isPaid, testId: `preset-${pr.id}`, title: pr.label })),
          ]}
        />
      </div>

      <FilterSheet
        summary={filterSummary}
        right={
          <button
            onClick={exportCsv}
            disabled={exporting || loading}
            className="h-11 md:h-9 px-3.5 md:px-3 rounded-lg md:rounded-md text-xs font-medium border border-border bg-card text-muted-foreground hover:text-foreground inline-flex items-center justify-center gap-1.5 disabled:opacity-50 flex-shrink-0"
            data-testid="export-csv"
            aria-label="Export CSV"
            title={isPaid ? 'Download this view as CSV' : 'CSV export is a Pro feature'}
          >
            {isPaid ? <Download size={15} /> : <Lock size={13} />}
            <span>{exporting ? 'Exporting...' : 'Export CSV'}</span>
          </button>
        }
      >
        <FilterField label="Ranking">
          <div className="flex items-center gap-1">
            <Segmented<'bestsellers' | 'trending'>
              ariaLabel="Ranking"
              value={mode}
              onChange={applyMode}
              options={[
                { value: 'bestsellers', label: 'Best Sellers', testId: 'mode-bestsellers' },
                { value: 'trending', label: 'Trending', testId: 'mode-trending' },
              ]}
            />
            <InfoTip size={14} className="mx-1.5">
              <span className="font-semibold text-foreground">Best Sellers</span> ranks by
              actual revenue from units sold in the window (real sales when available,
              otherwise estimated). <span className="font-semibold text-foreground">Trending</span> ranks
              by fastest-rising video views. Click any column to re-sort.
            </InfoTip>
          </div>
        </FilterField>

        <FilterField label="Category">
          <select value={niche} aria-label="Category" onChange={e => {
              if (!isPaid && e.target.value !== 'all') {
                e.target.value = 'all';
                showPaywall('category_filter');
                return;
              }
              setNiche(e.target.value);
            }}
            className={selectClass}>
            {NICHES.map(n => (
              <option key={n.slug} value={n.slug} disabled={!isPaid && n.slug !== 'all'}>
                {n.label}{!isPaid && n.slug !== 'all' ? ' (Pro)' : ''}
              </option>
            ))}
          </select>
        </FilterField>

        <FilterField label="Timeframe">
          <Segmented<string>
            ariaLabel="Timeframe"
            value={preset ? null : timeframe.label}
            onChange={label => {
              const tf = TIMEFRAMES.find(t => t.label === label)!;
              if (!isPaid && tf.label !== '1 Week') { showPaywall('timeframe'); return; }
              setPreset(null); // presets are fixed to the 30-day ranking
              setTimeframe(tf);
            }}
            options={TIMEFRAMES.map(tf => ({ value: tf.label, label: tf.label, locked: !isPaid && tf.label !== '1 Week' }))}
          />
        </FilterField>

        {/* Range the Trend and Growth columns are measured over: units sold in
            the last N days against the N days before. */}
        <FilterField label="Growth range" inlineLabel>
          <div data-testid="trend-range">
            <Segmented<string>
              ariaLabel="Growth range"
              value={String(effectiveRange)}
              onChange={v => { if (!isPaid) { showPaywall('trends'); return; } setTrendRange(Number(v) as TrendRange); }}
              options={TREND_RANGES.map(r => ({
                value: String(r), label: `${r}d`, mono: true, locked: !isPaid,
                disabled: !!preset && r === 90,
                title: !!preset && r === 90 ? 'Presets compare up to 30 days.' : undefined,
              }))}
            />
          </div>
        </FilterField>
      </FilterSheet>

      <div className="flex items-start gap-2 mb-5 text-xs text-muted-foreground leading-relaxed" data-testid="view-banner">
        <TrendingUp size={14} className="text-muted-foreground/70 flex-shrink-0 mt-0.5" />
        <span className="min-w-0">
          <span className="font-mono text-foreground mr-2">{loading ? '...' : `${total.toLocaleString()} products`}</span>
          {preset && presetMeta
            ? <>
                {presetMeta.criteria}{' '}
                {presetMeta.unevaluated > 0 && preset !== 'new' && (
                  <>
                    {presetMeta.evaluated.toLocaleString()} of {presetMeta.pool.toLocaleString()} products
                    had enough sales history to evaluate; the other {presetMeta.unevaluated.toLocaleString()} are
                    not shown because we cannot measure them, not because they failed.
                  </>
                )}
              </>
            : mode === 'bestsellers'
            ? 'Ranked by revenue from units sold in the selected timeframe. Rows marked “in period” use real day-over-day sales; “estimated” rows are modeled from views until more sales history accrues.'
            : 'Ranked by views from TikTok videos posted within the selected timeframe. Products with no recent video activity rank lower.'}
        </span>
      </div>

      {loading && <LoadingBar loading={loading} />}

      {!loading && fetchFailed && (
        <div className="rounded-lg border border-border px-4 py-10 text-center text-sm text-muted-foreground mb-4" data-testid="view-error">
          {fetchFailed}
        </div>
      )}

      {!loading && !fetchFailed && total === 0 && preset && (
        <div className="flex flex-col items-center text-center py-20 px-6" data-testid="preset-empty">
          <div className="w-11 h-11 rounded-full bg-secondary/60 flex items-center justify-center mb-3">
            <Package size={20} className="text-muted-foreground" />
          </div>
          <p className="text-sm font-medium text-foreground mb-1">No products meet this preset today</p>
          <p className="text-xs text-muted-foreground max-w-sm">
            Nothing in the top 400 for this category passes the criteria above. Try All
            categories or a different growth range.
          </p>
        </div>
      )}

      {!loading && !fetchFailed && total === 0 && !preset && (
        <div className="flex flex-col items-center text-center py-20 px-6">
          <div className="w-11 h-11 rounded-full bg-secondary/60 flex items-center justify-center mb-3">
            <Package size={20} className="text-muted-foreground" />
          </div>
          <p className="text-sm font-medium text-foreground mb-1">No products in this view yet</p>
          <p className="text-xs text-muted-foreground max-w-xs">
            No products have recent video activity for this niche and timeframe. Try a
            broader timeframe (like 1 Year) or switch niche to <span className="text-foreground">All</span>.
          </p>
        </div>
      )}

      {!loading && pageProducts.length > 0 && (
        <>
          {/* Below xl a metrics table cannot fit beside the sidebar, so rows render
              as cards: a large square thumbnail, the name, and the one number that
              matters (30d revenue). One column on phones, two on tablets. The
              whole card is the link (stretched from the title); the bookmark sits
              above it. */}
          <div className="xl:hidden grid grid-cols-1 gap-3 lg:grid-cols-2">
            {pageProducts.map((product, idx) => {
              const rank = (page - 1) * limit + idx + 1;
              const price = product.sale_price || 0;
              const w30 = product.windows?.['30'];
              const w7 = product.windows?.['7'];
              const bookmarked = isProductBookmarked(product.product_id);
              return (
                <div
                  key={product.product_id}
                  className="relative flex gap-4 rounded-xl border border-border bg-card p-3 active:bg-secondary/30 transition-colors"
                  data-testid={`product-card-${product.product_id}`}
                >
                  {/* Through the cache-through proxy: signed CDN urls in the
                      payload 403 once the signature lapses. */}
                  <Thumb
                    src={`/api/thumb?product_id=${encodeURIComponent(product.product_id)}`}
                    className="w-28 h-28 sm:w-32 sm:h-32 flex-shrink-0 rounded-lg"
                  >
                    <span className={`absolute top-1.5 left-1.5 inline-flex items-center justify-center min-w-6 h-6 px-1.5 rounded-md text-[11px] font-mono font-bold ${
                      rank <= 3 ? 'bg-primary text-primary-foreground' : 'bg-background/80 text-foreground'}`}>
                      {rank}
                    </span>
                  </Thumb>
                  <div className="min-w-0 flex-1 flex flex-col">
                    <Link
                      href={productDetailPath(product.product_id)}
                      className="text-sm font-medium text-foreground leading-snug line-clamp-2 pr-9 no-underline after:absolute after:inset-0 after:content-['']"
                    >
                      {product.title}
                    </Link>
                    {product.seller_name && (
                      <p className="text-xs text-muted-foreground truncate mt-1">{product.seller_name}</p>
                    )}
                    <div className="mt-auto pt-2">
                      <div className="flex items-baseline gap-2 flex-wrap">
                        {w30 ? (
                          <span className="inline-flex items-center gap-1.5">
                            <ConfidenceDot hasRealDelta={w30.hasRealDelta} hasRealPrice={w30.hasRealPrice} errorBandPct={w30.errorBandPct} />
                            <span className="font-mono text-xl font-semibold text-foreground leading-none">
                              {w30.revenue > 0 ? `${w30.hasRealPrice ? '' : '≈'}${formatRevenue(w30.revenue)}` : '—'}
                            </span>
                          </span>
                        ) : (
                          <span className="font-mono text-xl text-muted-foreground leading-none">—</span>
                        )}
                        <span className="text-xs text-muted-foreground">30d</span>
                        {product.opportunity && (
                          <span className="inline-flex items-center gap-1 text-xs font-medium text-primary-bright">
                            <Sparkles size={11} /> Opportunity
                          </span>
                        )}
                      </div>
                      <p className="text-xs text-muted-foreground mt-1.5 font-mono flex flex-wrap gap-x-3">
                        <span>{price > 0 ? `$${price.toFixed(2)}` : '—'}</span>
                        <span>7d {w7 && w7.revenue > 0 ? formatRevenue(w7.revenue) : '—'}</span>
                        <span>{product.distinct_creators == null ? '—' : product.distinct_creators.toLocaleString()} creators</span>
                      </p>
                      {isPaid && (
                        <p className="text-xs text-muted-foreground mt-1 inline-flex items-center gap-1.5">
                          {effectiveRange}d growth <GrowthCell trend={trends[product.product_id]} range={effectiveRange} />
                        </p>
                      )}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => toggleProductBookmark(product)}
                    aria-label={bookmarked ? 'Remove from saved' : 'Save product'}
                    aria-pressed={bookmarked}
                    className="absolute top-1 right-1 z-10 h-11 w-11 flex items-center justify-center rounded-lg"
                  >
                    <Bookmark size={18} className={bookmarked ? 'text-primary fill-primary' : 'text-muted-foreground'} />
                  </button>
                </div>
              );
            })}
          </div>

          <div className="hidden xl:block rounded-xl border border-border bg-card overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-border">
                  <th className="text-left py-3.5 px-4 font-medium text-[11px] text-muted-foreground w-12">#</th>
                  <th className="text-left py-3.5 px-4 font-medium text-[11px] text-muted-foreground min-w-[260px]">Product</th>
                  <SortHeader
                    label="Price"
                    sortKeyVal="sale_price"
                    tip="Current listed sale price on TikTok Shop (US region)."
                  />
                  <SortHeader
                    label="7d GMV"
                    sortKeyVal="revenue7d"
                    tip={<>Revenue from units sold in the last 7 days. The dot is confidence:
                      <span className="text-primary-bright">violet</span> = measured from a real
                      sales snapshot, <span className="text-warning">amber</span> = modeled from views.
                      “—” means the product isn’t ranked in that window, which is not the same as
                      zero sales.</>}
                  />
                  <SortHeader
                    label="30d GMV"
                    sortKeyVal="revenue30d"
                    tip="Revenue from units sold in the last 30 days, same confidence rules as 7d."
                  />
                  {/* A ranking window outside 7/30 earns its own column, after
                      30d, so the selected timeframe is never invisible. */}
                  {extraWindow && (
                    <SortHeader
                      label={`${extraWindow}d GMV`}
                      sortKeyVal="estRevenue"
                      tip={`Revenue from units sold in the last ${extraWindow} days — the window you have selected, which is also what the ranking uses.`}
                    />
                  )}
                  <th className="py-3 px-3 font-medium text-[11px] text-muted-foreground">
                    <div className="flex items-center gap-1 justify-end">
                      Growth {effectiveRange}d
                      <InfoTip size={11}>
                        Units sold in the last {effectiveRange} days against the {effectiveRange} days
                        before, from our daily sales snapshots. “—” means we cannot measure it
                        (no history, history shorter than {effectiveRange * 2} days, or under 10 units in
                        the earlier window). It never means 0%. Pro.
                      </InfoTip>
                    </div>
                  </th>
                  <th className="py-3 px-3 font-medium text-[11px] text-muted-foreground">
                    <div className="flex items-center gap-1 justify-end">
                      Trend
                      <InfoTip size={11}>
                        Units sold per day over the last {effectiveRange} days, one point per daily
                        snapshot. Products we snapshot less often show fewer points. Pro.
                      </InfoTip>
                    </div>
                  </th>
                  <SortHeader
                    label="Total Sold"
                    sortKeyVal="total_sold"
                    tip="Lifetime units sold as reported by TikTok Shop — not the window figure."
                  />
                  <SortHeader
                    className="hidden 2xl:table-cell"
                    label="In Stock"
                    sortKeyVal="stock_quantity"
                    tip={<>Units currently in stock, when TikTok reports them. Mostly it does not:
                      46,195 of 47,962 products report 0, which is indistinguishable from “not
                      reported”, so 0 renders as “—” rather than claiming the item is sold out.
                      Treat a present number as a signal and an absent one as no information.</>}
                  />
                  <SortHeader
                    className="hidden md:table-cell"
                    label="Creators"
                    sortKeyVal="distinct_creators"
                    tip="Distinct creators who posted about this product inside the ranking window — at 30 days this is creators per month. Low creators against proven sales is the opportunity signal."
                  />
                  <th className="hidden 2xl:table-cell py-3 px-3 font-medium text-[11px] text-muted-foreground">
                    <div className="flex items-center gap-1 justify-end">
                      Affiliate&nbsp;%
                      <InfoTip size={11}>
                        Share of this window’s videos carrying TikTok’s “Creator earns commission”
                        label. It replaces commission rate, which TikTok does not populate — of
                        47,837 products, zero carry a commission rate above zero.
                        <span className="block mt-1">
                          A LOWER BOUND: only 53.5% of video rows carry any ad label, and a missing
                          label is not proof a video was unpaid. “—” means no videos in the window.
                        </span>
                      </InfoTip>
                    </div>
                  </th>
                  <SortHeader
                    className="hidden md:table-cell"
                    label="Views"
                    sortKeyVal="periodViews"
                    tip="TikTok views from videos posted within the ranking window. This is what the Trending mode sorts by."
                  />
                  <th className="py-3.5 px-4 w-10"></th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {pageProducts.map((product, idx) => {
                  const rank = (page - 1) * limit + idx + 1;
                  const m = product.metrics;
                  const price = product.sale_price || 0;
                  const bookmarked = isProductBookmarked(product.product_id);

                  // Top 5 videos pre-sorted by server
                  const displayVideos = product.topVideos || [];

                  return (
                    <tr key={product.product_id} className="hover:bg-secondary/30 transition-colors">
                      <td className="py-3.5 px-4">
                        <span className={`inline-flex items-center justify-center w-6 h-6 rounded text-[10px] font-mono font-bold ${
                          rank <= 3 ? 'bg-primary text-primary-foreground' : 'bg-muted text-muted-foreground'}`}>
                          {rank}
                        </span>
                      </td>

                      <td className="py-3.5 px-4">
                        <div className="flex items-center gap-3">
                          <Thumb
                            src={`/api/thumb?product_id=${encodeURIComponent(product.product_id)}`}
                            className="w-14 h-14 rounded-lg flex-shrink-0"
                          />
                          <div className="min-w-0">
                            <div className="flex items-start gap-1.5">
                              <Link
                                href={productDetailPath(product.product_id)}
                                className="text-[13px] font-medium text-foreground line-clamp-2 leading-snug hover:text-primary transition-colors"
                                data-testid={`product-link-${product.product_id}`}
                              >
                                {product.title}
                              </Link>
                              {/* Inline with the name, because it is a property
                                  of the product, not another metric column. */}
                              {product.opportunity && (
                                <span
                                  className="inline-flex items-center gap-0.5 flex-shrink-0 mt-px px-1.5 py-0.5 rounded text-[9px] font-semibold uppercase tracking-wide border border-primary/40 text-primary-bright bg-primary/10"
                                  title="Opportunity: measured sales in this window's top revenue quartile, promoted by fewer creators than the median product on this page. Proven demand, little competition."
                                  data-testid="opportunity-badge"
                                >
                                  <Sparkles size={8} /> Opportunity
                                </span>
                              )}
                            </div>
                            {/* Shop name — the pro's hierarchy leads with who is
                                selling, not just what. 77% of products carry it. */}
                            {product.seller_name && (
                              <p className="text-[10px] text-muted-foreground truncate mt-0.5">
                                {/* Addressed by name: these rows come from the
                                    precomputed payload, which carries the shop
                                    name but not its id. The API resolves it. */}
                                <Link
                                  href={brandProfilePath(`name:${product.seller_name}`)}
                                  className="hover:text-primary transition-colors"
                                  data-testid="product-row-brand-link"
                                >
                                  {product.seller_name}
                                </Link>
                              </p>
                            )}
                            {product.product_url && (
                              <a
                                href={isPaid ? product.product_url : undefined}
                                onClick={e => { if (!isPaid) { e.preventDefault(); showPaywall('product_detail'); } }}
                                target="_blank" rel="noopener noreferrer"
                                className="inline-flex items-center gap-1 text-[10px] text-primary hover:underline mt-0.5 cursor-pointer"
                              >
                                <ExternalLink size={9} /> View
                              </a>
                            )}
                          </div>
                        </div>
                      </td>

                      {/* Price */}
                      <td className="py-3.5 px-4 text-right">
                        <span className="font-mono text-xs font-medium text-foreground">
                          {price > 0 ? `$${price.toFixed(2)}` : '—'}
                        </span>
                      </td>

                      {/* 7d / 30d GMV — always both, whatever the ranking window */}
                      <td className="py-3.5 px-4 text-right">
                        <GmvCell w={product.windows?.['7']} />
                      </td>
                      <td className="py-3.5 px-4 text-right">
                        <GmvCell w={product.windows?.['30']} />
                      </td>
                      {extraWindow && (
                        <td className="py-3.5 px-4 text-right">
                          <GmvCell w={product.windows?.[String(extraWindow)]} />
                        </td>
                      )}

                      {/* Growth and trend. Free: a lock (the server sends none).
                          Pro: the measured figure or an em dash, never 0%. */}
                      <td className="py-3.5 px-3 text-right">
                        {!isPaid ? (
                          <button onClick={() => showPaywall('trends')} aria-label="Unlock growth">
                            <Lock size={11} className="text-muted-foreground" />
                          </button>
                        ) : trendsLoading && !trends[product.product_id] ? (
                          <span className="text-muted-foreground text-xs font-mono">…</span>
                        ) : (
                          <GrowthCell trend={trends[product.product_id]} range={effectiveRange} />
                        )}
                      </td>
                      <td className="py-3.5 px-3 text-right">
                        {!isPaid ? (
                          <button onClick={() => showPaywall('trends')} aria-label="Unlock trend">
                            <Lock size={11} className="text-muted-foreground" />
                          </button>
                        ) : trends[product.product_id] ? (
                          <Sparkline points={trends[product.product_id].points} />
                        ) : (
                          <span className="text-muted-foreground text-xs font-mono">{trendsLoading ? '…' : '—'}</span>
                        )}
                      </td>

                      {/* Total sold (lifetime) */}
                      <td className="py-3.5 px-4 text-right">
                        <span className="font-mono text-xs text-foreground">
                          {product.sold_count > 0 ? formatCompactNumber(product.sold_count) : '—'}
                        </span>
                      </td>

                      {/* In stock */}
                      <td className="hidden 2xl:table-cell py-3.5 px-4 text-right">
                        <span className="font-mono text-xs text-foreground">
                          {product.stock_quantity != null && product.stock_quantity > 0
                            ? formatCompactNumber(product.stock_quantity)
                            : '—'}
                        </span>
                      </td>

                      {/* Creators in window. ZERO IS A REAL VALUE here and is
                          printed as 0, not a dash: "nobody is posting about a
                          product that is measurably selling" is precisely the
                          opportunity signal, and a dash would read as "unknown"
                          and hide it. Only a missing field dashes. */}
                      <td className="hidden md:table-cell py-3.5 px-4 text-right">
                        <span
                          className="font-mono text-xs text-foreground"
                          title={
                            (product.window_video_count ?? 0) +
                            ' video(s) in the ranking window from ' +
                            (product.distinct_creators ?? 0) + ' distinct creator(s)'
                          }
                        >
                          {product.distinct_creators == null
                            ? '—'
                            : product.distinct_creators.toLocaleString()}
                        </span>
                      </td>

                      {/* Affiliate intensity — null (no window videos) shows a
                          dash, never 0%, which would claim nobody was paid. */}
                      <td className="hidden 2xl:table-cell py-3.5 px-4 text-right">
                        <span className="font-mono text-xs text-muted-foreground">
                          {product.affiliate_intensity == null
                            ? '—'
                            : `${Math.round(product.affiliate_intensity * 100)}%`}
                        </span>
                      </td>

                      {/* Views — the Trending ranking signal */}
                      <td className="hidden md:table-cell py-3.5 px-4 text-right">
                        {/* An em dash covers both "no views" and "we could not
                            read them"; the tooltip is what tells them apart,
                            because a zero and an unknown must not look alike. */}
                        <div title={m.viewsUnknown
                          ? 'View stats could not be read for this product on the last refresh — this is not zero views'
                          : (m.periodViews ?? 0).toLocaleString() + ' views from ' + (m.periodVideoCount ?? 0) + ' videos posted in this window\n' + (m.totalViews ?? 0).toLocaleString() + ' total views all-time'}>
                          <span className="font-mono text-xs text-foreground">
                            {(m.periodViews ?? 0) > 0 ? formatCompactNumber(m.periodViews!) : (
                              (m.totalViews ?? 0) > 0 ? <span className="text-zinc-500">{formatCompactNumber(m.totalViews!)}</span> : <span className="text-zinc-500">—</span>
                            )}
                          </span>
                        </div>
                      </td>

                      <td className="py-3.5 px-4">
                        <button onClick={() => toggleProductBookmark(product)} className="w-9 h-9 rounded-md flex items-center justify-center hover:bg-secondary transition-colors" aria-label="Save product">
                          <Bookmark size={14} className={bookmarked ? 'text-primary fill-primary' : 'text-muted-foreground'} />
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {/* Free tier sees the real top 10, then one upsell to the full list.
              Paid tier keeps normal pagination. */}
          {!isPaid ? (
            <div className="mt-6 mb-4">
              <UpgradeCard
                testId="upsell-products"
                title={`Unlock ${Math.max(0, total - pageProducts.length).toLocaleString()}+ more products`}
                description="See everything selling right now, with every category and timeframe."
                onClick={() => showPaywall('top_products')}
              />
            </div>
          ) : totalPages > 1 ? (
            <Pager page={page} totalPages={totalPages} onPage={setPage} />
          ) : null}
        </>
      )}
    </div>
  );
}
