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
import { Bookmark, ExternalLink, ChevronUp, ChevronDown, Lock, ShoppingBag, Sparkles, Download, LayoutGrid, List } from 'lucide-react';
import { Sparkline } from '@/components/Sparkline';
import { GrowthCell } from '@/components/GrowthCell';
import { fetchTrends, TREND_RANGES, type ProductTrend, type TrendRange } from '@/lib/trends';
import type { KalodataFigure } from '@/lib/source-label';
import { NA } from '@/components/NA';
import { notTrackedText } from '@/lib/last-measured';
import { ChipRow } from '@/components/ChipRow';
import { SortMenu } from '@/components/SortMenu';
import { EmptyState } from '@/components/EmptyState';
import { LoadFailed } from '@/components/LoadFailed';
import { PageHeader } from '@/components/PageHeader';
import { coverageText } from '@/lib/coverage';
import { ProductCard, ProductCardSkeleton } from '@/components/ProductCard';
import { LockedPreview } from '@/components/UpgradeCard';
import { formatMoney, formatPrice } from '@/lib/format';
import { motion } from 'framer-motion';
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
  averagedOverDays?: number | null;
  trendFactor?: number | null;
  realizedPriceFactor?: number | null;
  staleSince?: string | null;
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
): Promise<{ products: EnrichedProduct[]; total: number; rankedCount: number | null; meta: PresetMeta | null }> {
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
    rankedCount: preset ? null : (data.rankedCount ?? null),
    meta: preset
      ? { criteria: data.criteria ?? null, pool: data.coverage?.pool ?? 0, evaluated: data.coverage?.evaluated ?? 0, unevaluated: data.coverage?.unevaluated ?? 0 }
      : null,
  };
  productCache.set(cacheKey, { data: result, timestamp: Date.now() });
  return result;
}

const formatRevenue = formatMoney;

// Windows that are always columns, whatever the ranking window is.
const BASE_WINDOWS = [7, 30];
// Presets are served from the 30 day ranking (api/_lib/product-views.ts PRESET_WINDOW).
const PRESET_DAYS = 30;

/**
 * One window's GMV cell.
 *
 * null window => the product is not in that window's ranked payload. That means
 * "not ranked", NOT "sold nothing", so it renders an em dash. Printing $0 would
 * assert a fact we do not have.
 */
function GmvCell({ w }: { w: WindowRevenue | null | undefined }) {
  const notTracked = notTrackedText(w?.staleSince);
  if (notTracked) {
    return (
      <span
        className="text-[12px] text-muted-foreground"
        title="Our newest sales reading for this product is more than three weeks old and nothing else says how it is selling, so there is no figure. That is not the same as zero sales."
        data-testid="not-tracked"
      >
        {notTracked}
      </span>
    );
  }
  if (!w || !(w.revenue > 0)) {
    return (
      <NA reason="Not in the modelled top 400 for this window, so there is no figure. That is not the same as zero sales." />
    );
  }
  return (
    <div
      className="flex items-center justify-end gap-1.5"
      title={
        `${w.unitsSold.toLocaleString()} units in window` +
        (w.hasRealPrice ? '' : ' \u00b7 price estimated from category median')
      }
    >
      <ConfidenceDot hasRealDelta={w.hasRealDelta} hasRealPrice={w.hasRealPrice} errorBandPct={w.errorBandPct} averagedOverDays={w.averagedOverDays} trendFactor={w.trendFactor} realizedPriceFactor={w.realizedPriceFactor} />
      <span className="font-mono text-[13px] font-semibold text-foreground">
        {w.hasRealPrice ? '' : '\u2248'}{formatRevenue(w.revenue)}
      </span>
    </div>
  );
}

// Sort choices for the compact menu. Each maps to a column key and direction.
const SORT_CHOICES: { id: string; label: string; key: SortKey; dir: SortDir; proOnly?: boolean }[] = [
  { id: 'rev-desc', label: 'Top sales in window', key: 'estRevenue', dir: 'desc' },
  { id: 'rev7-desc', label: 'Sales this week', key: 'revenue7d', dir: 'desc' },
  { id: 'rev30-desc', label: 'Sales this month', key: 'revenue30d', dir: 'desc' },
  { id: 'sold-desc', label: 'Most sold, lifetime', key: 'total_sold', dir: 'desc' },
  { id: 'views-desc', label: 'Most video views', key: 'periodViews', dir: 'desc' },
  { id: 'creators-asc', label: 'Fewest creators', key: 'distinct_creators', dir: 'asc' },
  { id: 'price-asc', label: 'Price: low to high', key: 'sale_price', dir: 'asc' },
  { id: 'price-desc', label: 'Price: high to low', key: 'sale_price', dir: 'desc' },
];

export default function ProductsPage() {
  const [niche, setNiche] = useState(NICHES[0].slug);
  const { isPaid, showPaywall } = useSubscription();
  const [timeframe, setTimeframe] = useState(TIMEFRAMES[1]); // "2 Weeks"
  const [pageProducts, setPageProducts] = useState<EnrichedProduct[]>([]);
  const [total, setTotal] = useState(0);
  const [rankedCount, setRankedCount] = useState<number | null>(null);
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
  const [kalodataGrowth, setKalodataGrowth] = useState<Record<string, { growth: KalodataFigure }>>({});
  const [trendsLoading, setTrendsLoading] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [retry, setRetry] = useState(0);
  const [view, setView] = useState<'grid' | 'list'>(() => {
    try { return localStorage.getItem('tikbase-products-view') === 'list' ? 'list' : 'grid'; } catch { return 'grid'; }
  });
  function chooseView(v: 'grid' | 'list') {
    setView(v);
    try { localStorage.setItem('tikbase-products-view', v); } catch { /* choice lasts for this visit */ }
  }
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
          setRankedCount(res.rankedCount);
          setPresetMeta(res.meta);
          setLoading(false);
        }
      })
      .catch((e: Error) => {
        if (cancelled) return;
        // A failed request is not an empty result: the page says it could not
        // load, and never leaves the previous view on screen under a new name.
        setPageProducts([]);
        setTotal(0);
        setRankedCount(null);
        setPresetMeta(null);
        setFetchFailed(preset && e.message === 'not-ready'
          ? 'Rankings for this category are not ready yet. Try All, or check back after the next refresh.'
          : 'load-failed');
        setLoading(false);
      });
    return () => { cancelled = true; };
  }, [niche, timeframe, page, sortKey, sortDir, preset, effectiveRange, retry]);

  // Trend + growth for the rows on screen. Pro only: the server omits them for
  // free callers, so a free user is never asked and the cells show a lock.
  useEffect(() => {
    if (!isPaid || pageProducts.length === 0) { setTrends({}); setKalodataGrowth({}); return; }
    let cancelled = false;
    setTrendsLoading(true);
    fetchTrends(pageProducts.map(p => p.product_id), effectiveRange)
      .then(r => { if (!cancelled) { setTrends(r.trends); setKalodataGrowth(r.kalodata ?? {}); } })
      .catch(() => { if (!cancelled) { setTrends({}); setKalodataGrowth({}); } })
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
  const filterSummary = [nicheLabel, preset ? '30 Days' : timeframe.label, ...(mode === 'trending' ? ['Trending'] : [])].join(' · ');
  const sortId = SORT_CHOICES.find(c => c.key === sortKey && c.dir === sortDir)?.id ?? 'rev-desc';
  const showGrid = view === 'grid';

  return (
    <div className="px-5 pb-10 pt-5 md:px-8 md:pt-8 max-w-[1500px] mx-auto" data-testid="products-page">
      <PageHeader
        title="Top Products"
        subtitle={
          preset
            ? 'Opportunity view over the top 400 products by 30-day revenue.'
            : mode === 'bestsellers'
              ? 'What is selling on TikTok Shop, ranked by revenue from units sold.'
              : 'Products with the fastest-rising TikTok video attention.'
        }
      />

      {/* Categories, Amazon and TikTok style: one scrolling row. Pinned under the
          top bar so the filter is never more than a thumb away. Free callers see
          the same chips; a locked one opens the upgrade sheet. */}
      <div className="sticky top-[calc(4rem+env(safe-area-inset-top))] z-20 -mx-5 px-5 md:-mx-8 md:px-8 py-2 glass border-b glass-hairline" data-testid="category-chips">
        <ChipRow
          ariaLabel="Category"
          value={niche}
          onChange={slug => {
            if (!isPaid && slug !== 'all') { showPaywall('category_filter'); return; }
            setNiche(slug);
          }}
          chips={NICHES.map(n => ({
            value: n.slug,
            label: n.slug === 'all' ? 'All' : n.label,
            locked: !isPaid && n.slug !== 'all',
            testId: `chip-${n.slug}`,
          }))}
        />
      </div>

      <div className="mt-4" />
      <FilterSheet
        summary={filterSummary}
        right={
          <div className="flex items-center gap-2 md:ml-auto">
            <SortMenu
              value={sortId}
              onChange={id => {
                const c = SORT_CHOICES.find(x => x.id === id)!;
                if (preset) return; // the preset fixes the order
                setSortKey(c.key); setSortDir(c.dir);
              }}
              options={SORT_CHOICES.map(c => ({ value: c.id, label: c.label }))}
            />
            <button
              onClick={exportCsv}
              disabled={exporting || loading}
              className="h-11 md:h-10 w-11 md:w-auto md:px-4 rounded-full text-sm font-medium border border-card-border bg-card text-foreground shadow-soft inline-flex items-center justify-center gap-2 disabled:opacity-50 flex-shrink-0 transition-transform duration-200 ease-spring active:scale-[0.97]"
              data-testid="export-csv"
              aria-label="Export CSV"
              title={isPaid ? 'Download this view as CSV' : 'CSV export is a Pro feature'}
            >
              {isPaid ? <Download size={15} /> : <Lock size={14} />}
              <span className="hidden md:inline">{exporting ? 'Exporting...' : 'Export CSV'}</span>
            </button>
            <div role="group" aria-label="Layout" className="hidden xl:flex items-center gap-0.5 rounded-full bg-secondary p-1">
              {([['grid', LayoutGrid, 'Grid'], ['list', List, 'List']] as const).map(([v, Icon, label]) => (
                <button
                  key={v}
                  type="button"
                  onClick={() => chooseView(v)}
                  aria-pressed={view === v}
                  aria-label={`${label} view`}
                  data-testid={`view-${v}`}
                  className={`flex h-8 w-9 items-center justify-center rounded-full transition-[background-color,color,box-shadow] duration-200 ${
                    view === v ? 'bg-card text-foreground shadow-soft' : 'text-muted-foreground hover:text-foreground'
                  }`}
                >
                  <Icon size={15} />
                </button>
              ))}
            </div>
          </div>
        }
      >
        {/* Opportunity presets (Pro). Locked for free, with the paywall on click;
            the server refuses them for free callers regardless. */}
        <FilterField label="View">
          <div data-testid="preset-bar">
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
        </FilterField>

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
              revenue from units sold in the window (real sales when available,
              otherwise estimated). <span className="font-semibold text-foreground">Trending</span> ranks
              by fastest-rising video views.
            </InfoTip>
          </div>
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

        {/* Range the growth figure is measured over: units sold in the last N
            days against the N days before. */}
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

      <p className="mb-5 text-[13px] leading-relaxed text-muted-foreground" data-testid="view-banner">
        <span className="font-mono font-semibold text-foreground mr-2">{loading ? '' : coverageText(isPaid ? total : Math.min(total, pageProducts.length), rankedCount, 'products')}</span>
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
          ? 'Rows marked with a violet dot use real day-over-day sales; amber dots are modeled from views until more sales history accrues.'
          : 'Ranked by views from TikTok videos posted within the selected timeframe.'}
      </p>

      {loading && (
        <div className="grid grid-cols-2 gap-x-3 gap-y-7 sm:gap-x-4 md:grid-cols-3 xl:grid-cols-4 2xl:grid-cols-5" role="status" aria-label="Loading products" data-testid="products-skeleton">
          {Array.from({ length: 10 }, (_, i) => <ProductCardSkeleton key={i} />)}
        </div>
      )}

      {!loading && fetchFailed === 'load-failed' && (
        <LoadFailed what="products" onRetry={() => setRetry(n => n + 1)} />
      )}

      {!loading && fetchFailed && fetchFailed !== 'load-failed' && (
        <div data-testid="view-error">
          <EmptyState icon={ShoppingBag} title="Not ready yet">{fetchFailed}</EmptyState>
        </div>
      )}

      {!loading && !fetchFailed && total === 0 && preset && (
        <EmptyState icon={Sparkles} title="No products meet this view today" testId="preset-empty">
          Nothing in the top 400 for this category passes the criteria above. Try All categories or a different growth range.
        </EmptyState>
      )}

      {!loading && !fetchFailed && total === 0 && !preset && (
        <EmptyState icon={ShoppingBag} title="No products in this view yet">
          No products have recent video activity for this category and timeframe. Try a broader timeframe, or switch to All.
        </EmptyState>
      )}

      {!loading && pageProducts.length > 0 && (
        <>
          {/* Grid: two columns on a phone, up to five on a wide screen. Always
              used below xl, where a twelve-column metrics table cannot fit
              beside the sidebar; at xl and up it is the default and the list
              view is one toggle away. */}
          <div className={`${showGrid ? '' : 'xl:hidden'} grid grid-cols-2 gap-x-3 gap-y-7 sm:gap-x-4 md:grid-cols-3 xl:grid-cols-4 2xl:grid-cols-5`}>
            {pageProducts.map((product, idx) => {
              const rank = (page - 1) * limit + idx + 1;
              return (
                <motion.div
                  key={product.product_id}
                  initial={{ opacity: 0, y: 12 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ delay: Math.min(idx, 11) * 0.025 }}
                >
                  <ProductCard
                    product={product}
                    rank={rank}
                    saved={isProductBookmarked(product.product_id)}
                    onToggleSave={() => toggleProductBookmark(product)}
                    isPaid={isPaid}
                    trend={trends[product.product_id]}
                    kalodataGrowth={kalodataGrowth[product.product_id]?.growth}
                    trendLoading={trendsLoading}
                    trendRange={effectiveRange}
                    onLockedGrowth={() => showPaywall('trends')}
                    priority={idx < 4}
                    days={preset ? PRESET_DAYS : timeframe.days}
                  />
                </motion.div>
              );
            })}
          </div>

          {!showGrid && (
          <div className="hidden xl:block surface overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-border">
                  <th className="text-left py-3 px-4 font-medium text-[11px] text-muted-foreground w-12">#</th>
                  <th className="text-left py-3 px-4 font-medium text-[11px] text-muted-foreground min-w-[260px]">Product</th>
                  <SortHeader
                    label="Price"
                    sortKeyVal="sale_price"
                    tip="Current listed sale price on TikTok Shop (US region)."
                  />
                  <SortHeader
                    label="7d GMV"
                    sortKeyVal="revenue7d"
                    tip={<>Revenue from units sold in the last 7 days. The dot is confidence:
                      <span className="text-primary-bright"> violet</span> = measured from a real
                      sales snapshot, <span className="text-warning">amber</span> = modeled from views.
                      N/A means the product is outside the modelled top 400 for that window, which is not the same as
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
                      tip={`Revenue from units sold in the last ${extraWindow} days. This is the window you have selected, and what the ranking uses.`}
                    />
                  )}
                  <th className="py-3 px-3 font-medium text-[11px] text-muted-foreground">
                    <div className="flex items-center gap-1 justify-end">
                      Growth {effectiveRange}d
                      <InfoTip size={11}>
                        Units sold in the last {effectiveRange} days against the {effectiveRange} days
                        before, from our daily sales snapshots. N/A means we cannot measure it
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
                    tip="Lifetime units sold as reported by TikTok Shop, not the window figure."
                  />
                  <SortHeader
                    className="hidden 2xl:table-cell"
                    label="In Stock"
                    sortKeyVal="stock_quantity"
                    tip={<>Units currently in stock, when TikTok reports them. Mostly it does not:
                      46,195 of 47,962 products report 0, which is indistinguishable from not
                      reported, so 0 renders as N/A rather than claiming the item is sold out.
                      Treat a present number as a signal and an absent one as no information.</>}
                  />
                  <SortHeader
                    className="hidden md:table-cell"
                    label="Creators"
                    sortKeyVal="distinct_creators"
                    tip="Distinct creators who posted about this product inside the ranking window (at 30 days this is creators per month). Low creators against proven sales is the opportunity signal."
                  />
                  <th className="hidden 2xl:table-cell py-3 px-3 font-medium text-[11px] text-muted-foreground">
                    <div className="flex items-center gap-1 justify-end">
                      Affiliate&nbsp;%
                      <InfoTip size={11}>
                        Share of this window&rsquo;s videos carrying TikTok&rsquo;s &ldquo;Creator earns commission&rdquo;
                        label. It replaces commission rate, which TikTok does not populate: of
                        47,837 products, zero carry a commission rate above zero.
                        <span className="block mt-1">
                          A LOWER BOUND: only 53.5% of video rows carry any ad label, and a missing
                          label is not proof a video was unpaid. N/A means no videos in the window.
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
                  <th className="py-3 px-4 w-12"></th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {pageProducts.map((product, idx) => {
                  const rank = (page - 1) * limit + idx + 1;
                  const m = product.metrics;
                  const price = product.sale_price || 0;
                  const bookmarked = isProductBookmarked(product.product_id);

                  return (
                    <tr key={product.product_id} className="hover:bg-secondary/50 transition-colors">
                      <td className="py-3.5 px-4">
                        <span className={`inline-flex items-center justify-center min-w-6 h-6 px-1.5 rounded-full text-[11px] font-mono font-bold ${
                          rank <= 3 ? 'bg-primary text-primary-foreground' : 'bg-muted text-muted-foreground'}`}>
                          {rank}
                        </span>
                      </td>

                      <td className="py-3.5 px-4">
                        <div className="flex items-center gap-3">
                          <Thumb
                            src={`/api/thumb?product_id=${encodeURIComponent(product.product_id)}`}
                            className="w-14 h-14 rounded-xl flex-shrink-0"
                          />
                          <div className="min-w-0">
                            <div className="flex items-start gap-1.5">
                              <Link
                                href={productDetailPath(product.product_id)}
                                className="text-[13px] font-medium text-foreground line-clamp-2 leading-snug hover:text-primary-bright transition-colors no-underline"
                                data-testid={`product-link-${product.product_id}`}
                              >
                                {product.title}
                              </Link>
                              {/* Inline with the name, because it is a property
                                  of the product, not another metric column. */}
                              {product.opportunity && (
                                <span
                                  className="inline-flex items-center gap-0.5 flex-shrink-0 mt-px px-2 py-0.5 rounded-full text-[10px] font-semibold bg-primary/12 text-primary-bright"
                                  title="Opportunity: measured sales in this window's top revenue quartile, promoted by fewer creators than the median product on this page. Proven demand, little competition."
                                  data-testid="opportunity-badge"
                                >
                                  <Sparkles size={9} /> Opportunity
                                </span>
                              )}
                            </div>
                            {product.seller_name && (
                              <p className="text-[11px] text-muted-foreground truncate mt-0.5">
                                {/* Addressed by name: these rows come from the
                                    precomputed payload, which carries the shop
                                    name but not its id. The API resolves it. */}
                                <Link
                                  href={brandProfilePath(`name:${product.seller_name}`)}
                                  className="hover:text-foreground transition-colors no-underline"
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
                                className="inline-flex items-center gap-1 text-[11px] text-primary-bright hover:underline mt-0.5 cursor-pointer"
                              >
                                <ExternalLink size={10} /> View on TikTok Shop
                              </a>
                            )}
                          </div>
                        </div>
                      </td>

                      <td className="py-3.5 px-4 text-right">
                        {price > 0 ? (
                          <span className="font-mono text-[13px] font-medium text-foreground">{formatPrice(price)}</span>
                        ) : (
                          <NA reason="TikTok has not reported a price for this product" />
                        )}
                      </td>

                      {/* 7d / 30d GMV: always both, whatever the ranking window */}
                      <td className="py-3.5 px-4 text-right"><GmvCell w={product.windows?.['7']} /></td>
                      <td className="py-3.5 px-4 text-right"><GmvCell w={product.windows?.['30']} /></td>
                      {extraWindow && (
                        <td className="py-3.5 px-4 text-right"><GmvCell w={product.windows?.[String(extraWindow)]} /></td>
                      )}

                      {/* Growth and trend. Free: a lock (the server sends none).
                          Pro: the measured figure or N/A, never 0%. */}
                      <td className="py-3.5 px-3 text-right">
                        {!isPaid ? (
                          <button onClick={() => showPaywall('trends')} aria-label="Unlock growth" className="inline-flex h-8 w-8 items-center justify-center rounded-full hover:bg-secondary">
                            <Lock size={12} className="text-muted-foreground" />
                          </button>
                        ) : trendsLoading && !trends[product.product_id] ? (
                          <span className="inline-block h-5 w-12 rounded-full bg-muted shimmer" aria-hidden="true" />
                        ) : (
                          <GrowthCell trend={trends[product.product_id]} range={effectiveRange} kalodata={kalodataGrowth[product.product_id]?.growth} />
                        )}
                      </td>
                      <td className="py-3.5 px-3 text-right">
                        {!isPaid ? (
                          <button onClick={() => showPaywall('trends')} aria-label="Unlock trend" className="inline-flex h-8 w-8 items-center justify-center rounded-full hover:bg-secondary">
                            <Lock size={12} className="text-muted-foreground" />
                          </button>
                        ) : trends[product.product_id] ? (
                          <Sparkline points={trends[product.product_id].points} />
                        ) : trendsLoading ? (
                          <span className="inline-block h-5 w-16 rounded-full bg-muted shimmer" aria-hidden="true" />
                        ) : (
                          <NA />
                        )}
                      </td>

                      {/* Total sold (lifetime) */}
                      <td className="py-3.5 px-4 text-right">
                        {product.sold_count > 0 ? (
                          <span className="font-mono text-[13px] text-foreground">{formatCompactNumber(product.sold_count)}</span>
                        ) : (
                          <NA reason="TikTok reports no lifetime sales count for this product" />
                        )}
                      </td>

                      {/* In stock */}
                      <td className="hidden 2xl:table-cell py-3.5 px-4 text-right">
                        {product.stock_quantity != null && product.stock_quantity > 0 ? (
                          <span className="font-mono text-[13px] text-foreground">{formatCompactNumber(product.stock_quantity)}</span>
                        ) : (
                          <NA reason="TikTok does not report stock for this product" />
                        )}
                      </td>

                      {/* Creators in window. ZERO IS A REAL VALUE here and is
                          printed as 0: "nobody is posting about a product that
                          is measurably selling" is precisely the opportunity
                          signal, and N/A would read as "unknown" and hide it.
                          Only a missing field is N/A. */}
                      <td className="hidden md:table-cell py-3.5 px-4 text-right">
                        {product.distinct_creators == null ? (
                          <NA reason="We could not count creators for this product on the last refresh" />
                        ) : (
                          <span
                            className="font-mono text-[13px] text-foreground"
                            title={
                              (product.window_video_count ?? 0) +
                              ' video(s) in the ranking window from ' +
                              product.distinct_creators + ' distinct creator(s)'
                            }
                          >
                            {product.distinct_creators.toLocaleString()}
                          </span>
                        )}
                      </td>

                      {/* Affiliate intensity: null (no window videos) is N/A, never 0%, which would claim nobody was paid. */}
                      <td className="hidden 2xl:table-cell py-3.5 px-4 text-right">
                        {product.affiliate_intensity == null ? (
                          <NA reason="No videos in this window to measure" />
                        ) : (
                          <span className="font-mono text-[13px] text-muted-foreground">{Math.round(product.affiliate_intensity * 100)}%</span>
                        )}
                      </td>

                      {/* Views: the Trending ranking signal. N/A covers both "no
                          views" and "could not read them"; the tooltip tells
                          them apart, because a zero and an unknown must not
                          look alike. */}
                      <td className="hidden md:table-cell py-3.5 px-4 text-right">
                        {(m.periodViews ?? 0) > 0 ? (
                          <span
                            className="font-mono text-[13px] text-foreground"
                            title={(m.periodViews ?? 0).toLocaleString() + ' views from ' + (m.periodVideoCount ?? 0) + ' videos posted in this window'}
                          >
                            {formatCompactNumber(m.periodViews!)}
                          </span>
                        ) : (m.totalViews ?? 0) > 0 ? (
                          <span className="font-mono text-[13px] text-muted-foreground" title={(m.totalViews ?? 0).toLocaleString() + ' total views all-time; none from videos posted in this window'}>
                            {formatCompactNumber(m.totalViews!)}
                          </span>
                        ) : (
                          <NA reason={m.viewsUnknown
                            ? 'View stats could not be read for this product on the last refresh. This is not zero views.'
                            : 'No videos found for this product yet'} />
                        )}
                      </td>

                      <td className="py-3.5 px-4">
                        <button onClick={() => toggleProductBookmark(product)} className="w-11 h-11 -my-2 rounded-full flex items-center justify-center hover:bg-secondary transition-colors" aria-label="Save product">
                          <Bookmark size={16} className={bookmarked ? 'text-primary fill-primary' : 'text-muted-foreground'} />
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          )}

          {/* Free tier sees the real top 10, then a blurred glimpse of what
              follows and one upsell to the full list. The blurred tiles are
              empty structure, never rows the server withheld. Paid tier keeps
              normal pagination. */}
          {!isPaid ? (
            <div className="mt-8 mb-4">
              <LockedPreview
                testId="upsell-products"
                minHeight={320}
                title={`Unlock ${Math.max(0, total - pageProducts.length).toLocaleString()}+ more products`}
                description="See everything selling right now, with every category and timeframe."
                onClick={() => showPaywall('top_products')}
              >
                <div className="grid grid-cols-2 gap-x-3 gap-y-7 md:grid-cols-4">
                  {Array.from({ length: 4 }, (_, i) => <ProductCardSkeleton key={i} />)}
                </div>
              </LockedPreview>
            </div>
          ) : totalPages > 1 ? (
            <Pager page={page} totalPages={totalPages} onPage={setPage} />
          ) : null}
        </>
      )}
    </div>
  );
}
