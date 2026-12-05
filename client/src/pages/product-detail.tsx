import { useState, useEffect } from 'react';
import { avatarSrc } from '@/lib/images';
import { useRoute, Link } from 'wouter';
import { formatViews, authHeader, type Product } from '@/lib/supabase';
import { useSubscription } from '@/hooks/use-subscription';
import { InfoTip } from '@/components/InfoTip';
import { NA } from '@/components/NA';
import { Face } from '@/components/Thumb';
import { Skeleton } from '@/components/ui/skeleton';
import { EmptyState } from '@/components/EmptyState';
import { SaveButton } from '@/components/SaveButton';
import { useBookmarks } from '@/lib/bookmarks';
import { affiliateText, AFFILIATE_NA_REASON } from '@/lib/measured';
import { formatMoney, formatPrice } from '@/lib/format';
import { formatGrowth } from '@/lib/trends';
import { ConfidenceDot } from '@/components/ConfidenceDot';
import { SourceTag } from '@/components/SourceTag';
import { OursLine } from '@/components/OursLine';
import { formatKalodataPercent, kalodataKind, kalodataNote, showsOurs, sourceKind, gmvTag, type KalodataFigure } from '@/lib/source-label';
import { creatorProfilePath } from '@/components/CreatorSearch';
import { brandProfilePath } from '@/components/GlobalSearch';
import { ScriptButton } from '@/components/ScriptPanel';
import { SCRIPT_PRODUCT_KEY, scriptsPath } from '@/lib/scripts';
import { ProductSalesChart } from '@/components/ProductSalesChart';
import { Thumb } from '@/components/Thumb';
import { UpgradeCard, LockedPreview } from '@/components/UpgradeCard';
import {
  ArrowLeft, ExternalLink, PenLine, Lock, PackageSearch, AlertCircle, Play, Flame,
  Video, Users, Eye, Percent, BadgeDollarSign, ShoppingBag,
} from 'lucide-react';
import { decodeRouteParam } from '@/lib/route-param';
import { dedupeCreators } from '@/lib/dedupe-creators';
import { LastMeasuredChip } from '@/components/LastMeasuredChip';

interface WindowStats {
  videos: number;
  creators: number;
  views: number;
  affiliateIntensity: number | null;
}
interface ProductVideoRow {
  video_id: string | null;
  video_url: string | null;
  creator_key: string | null;
  author_name: string | null;
  avatar_url: string | null;
  view_count: number;
  like_count: number;
  commissioned: boolean;
  posted_at: string | null;
}
interface ProductCreatorRow {
  creator_key: string;
  author_name: string | null;
  avatar_url: string;
  videos: number;
  // Omitted by the server for free callers.
  views?: number;
  commissioned_videos?: number;
  last_posted_at?: string | null;
}
interface DetailData {
  product: {
    product_id: string;
    title: string;
    seller_name: string | null;
    seller_id: string | null;
    seller_tiktok_url: string | null;
    product_url: string | null;
    niche_slug: string | null;
    niche_label: string | null;
    image_url: string;
    sale_price: number | null;
    original_price: number | null;
    sold_count: number;
    stock_quantity: number | null;
    rating: number | null;
    review_count: number;
    first_seen: string | null;
    last_measured?: string | null;
  };
  windows: { 7: WindowStats | null; 30: WindowStats | null };
  totals: { videos: number; creators: number; views: number };
  gmv?: { estRevenue: number; hasRealDelta: boolean; days: number; estimateBasis?: string | null; averagedOverDays?: number | null };
  /** Kalodata figures for fields we have none of. Paid only, absent unless there is one. */
  kalodata?: { commission_rate?: KalodataFigure; growth?: KalodataFigure; revenue?: KalodataFigure; units?: KalodataFigure };
  videos: ProductVideoRow[];
  creators: ProductCreatorRow[] | null;
  creatorsTotal: number;
  videosTotal: number;
  videosShown: number;
  tier: 'free' | 'paid';
}

function compact(n: number): string {
  if (n >= 1_000_000) return (n / 1_000_000).toFixed(1).replace(/\.0$/, '') + 'M';
  if (n >= 1_000) return (n / 1_000).toFixed(1).replace(/\.0$/, '') + 'K';
  return String(n);
}

function daysAgo(s: string | null): string {
  if (!s) return '';
  const t = Date.parse(s);
  if (Number.isNaN(t)) return '';
  const d = Math.floor((Date.now() - t) / 86400000);
  if (d < 1) return 'today';
  if (d === 1) return '1d ago';
  if (d < 30) return `${d}d ago`;
  return `${Math.floor(d / 30)}mo ago`;
}

/** video_id is null on many keyword-discovered rows; recover it from the URL. */
function videoIdOf(v: ProductVideoRow): string | null {
  if (v.video_id && /^\d{5,}$/.test(v.video_id)) return v.video_id;
  const m = v.video_url?.match(/\/video\/(\d{5,})/);
  return m ? m[1] : null;
}

function StatTile({ label, icon, hint, children }: {
  label: string; icon: React.ReactNode; hint?: React.ReactNode; children: React.ReactNode;
}) {
  return (
    <div className="surface px-5 py-4">
      <div className="mb-2 flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
        {icon}<span>{label}</span>{hint}
      </div>
      <div className="font-mono text-[28px] font-bold leading-none tracking-tight text-foreground">{children}</div>
    </div>
  );
}

function SectionTitle({ children, meta }: { children: React.ReactNode; meta?: React.ReactNode }) {
  return (
    <div className="mb-4 flex flex-wrap items-baseline gap-x-3 gap-y-1">
      <h2 className="text-xl font-semibold tracking-tight text-foreground">{children}</h2>
      {meta && <span className="font-mono text-xs text-muted-foreground">{meta}</span>}
    </div>
  );
}

export default function ProductDetailPage() {
  const [, params] = useRoute('/dashboard/product/:id');
  const { isPaid, showPaywall } = useSubscription();
  const { isProductBookmarked, toggleProductBookmark } = useBookmarks();
  const [data, setData] = useState<DetailData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [notFound, setNotFound] = useState(false);

  const id = decodeRouteParam(params?.id);

  useEffect(() => {
    if (!id) return;
    let cancelled = false;
    setLoading(true); setError(false); setNotFound(false);
    (async () => {
      try {
        const res = await fetch(`/api/product-detail?id=${encodeURIComponent(id)}`, {
          headers: await authHeader(),
        });
        if (cancelled) return;
        if (res.status === 404) { setNotFound(true); return; }
        if (!res.ok) throw new Error('failed');
        const json = await res.json();
        if (!cancelled) setData(json);
      } catch {
        if (!cancelled) setError(true);
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, [id]);

  const w30 = data?.windows?.[30] ?? null;
  const p = data?.product;
  const saved = p ? isProductBookmarked(p.product_id) : false;

  return (
    <div className="px-5 pb-12 pt-4 md:px-8 md:pt-6 max-w-[1280px] mx-auto">
      <Link
        href="/dashboard/products"
        className="inline-flex items-center gap-1.5 h-11 -ml-1 pr-3 text-sm font-medium text-muted-foreground hover:text-foreground transition-colors no-underline"
        data-testid="product-detail-back"
      >
        <ArrowLeft size={16} /> Top Products
      </Link>

      {loading && (
        <div className="mt-2 grid gap-8 lg:grid-cols-2" role="status" aria-label="Loading product">
          <Skeleton className="aspect-square w-full rounded-3xl" />
          <div className="space-y-4 pt-2">
            <Skeleton className="h-8 w-11/12 rounded-full" />
            <Skeleton className="h-8 w-7/12 rounded-full" />
            <Skeleton className="h-14 w-40 rounded-2xl" />
            <Skeleton className="h-24 w-full rounded-2xl" />
          </div>
        </div>
      )}

      {!loading && notFound && (
        <div data-testid="product-detail-404">
          <EmptyState icon={PackageSearch} title="Product not found">
            <span className="font-mono break-all">{id}</span>
          </EmptyState>
        </div>
      )}

      {!loading && error && (
        <div data-testid="product-detail-error">
          <EmptyState icon={AlertCircle} title="Couldn't load this product">
            This is a problem reaching our servers, not a missing product. Try reloading.
          </EmptyState>
        </div>
      )}

      {!loading && !error && !notFound && data && p && (
        <>
          {/* Hero. The product shot is the page: large and square, with the
              price as the headline beside it. On a phone it runs full width
              above the title. */}
          <div className="mt-2 grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] lg:gap-12 mb-10">
            <Thumb
              src={`/api/thumb?product_id=${encodeURIComponent(p.product_id)}`}
              fallbackSrc={p.image_url}
              ratio="square"
              priority
              className="w-full rounded-3xl shadow-lift ring-1 ring-black/5 dark:ring-white/5"
            />
            <div className="min-w-0 lg:pt-4">
              <div className="flex flex-wrap items-center gap-2">
                {p.niche_label && (
                  <span className="rounded-full bg-secondary px-3 py-1 text-xs font-medium text-muted-foreground">{p.niche_label}</span>
                )}
                {p.seller_name && (
                  p.seller_id ? (
                    <Link
                      href={brandProfilePath(p.seller_id)}
                      className="inline-flex min-h-11 md:min-h-0 items-center text-sm font-medium text-muted-foreground no-underline hover:text-foreground"
                      data-testid="product-detail-brand-link"
                    >
                      {p.seller_name}
                    </Link>
                  ) : (
                    <span className="text-sm font-medium text-muted-foreground">{p.seller_name}</span>
                  )
                )}
              </div>
              <h1 className="mt-3 text-[26px] font-semibold leading-tight tracking-[-0.025em] text-foreground lg:text-[32px]" data-testid="product-detail-title">{p.title}</h1>

              {/* Price is the headline figure. */}
              <div className="mt-5 flex items-end gap-3">
                {p.sale_price != null && p.sale_price > 0 ? (
                  <span className="font-mono text-[44px] font-bold leading-none tracking-[-0.035em] text-foreground lg:text-[56px]">{formatPrice(p.sale_price)}</span>
                ) : (
                  <NA reason="TikTok has not reported a price for this product" className="!text-sm !px-3 !py-1" />
                )}
                {p.original_price != null && p.sale_price != null && p.original_price > p.sale_price && (
                  <span className="pb-1 font-mono text-base text-muted-foreground line-through">{formatPrice(p.original_price)}</span>
                )}
                <LastMeasuredChip date={p.last_measured} className="mb-1.5" />
              </div>

              <dl className="mt-6 grid grid-cols-3 gap-3">
                <div className="rounded-2xl bg-secondary px-4 py-3">
                  <dt className="text-[11px] font-medium text-muted-foreground">Total sold</dt>
                  <dd className="mt-1 font-mono text-lg font-semibold tracking-tight">{p.sold_count > 0 ? compact(p.sold_count) : <NA reason="TikTok reports no lifetime sales count for this product" />}</dd>
                </div>
                <div className="rounded-2xl bg-secondary px-4 py-3">
                  <dt className="text-[11px] font-medium text-muted-foreground">In stock</dt>
                  {/* 0 is indistinguishable from "not reported" for 96% of the
                      catalogue, so it is served as null and shown as N/A. */}
                  <dd className="mt-1 font-mono text-lg font-semibold tracking-tight">{p.stock_quantity != null ? compact(p.stock_quantity) : <NA reason="TikTok does not report stock for this product" />}</dd>
                </div>
                <div className="rounded-2xl bg-secondary px-4 py-3">
                  <dt className="text-[11px] font-medium text-muted-foreground">Rating</dt>
                  <dd className="mt-1 font-mono text-lg font-semibold tracking-tight">{p.rating != null && p.rating > 0 ? p.rating.toFixed(1) : <NA reason="No rating reported yet" />}</dd>
                </div>
              </dl>

              <div className="mt-6 flex flex-wrap items-center gap-3">
                {p.product_url && (
                  <a
                    href={isPaid ? p.product_url : undefined}
                    onClick={e => { if (!isPaid) { e.preventDefault(); showPaywall('product_detail'); } }}
                    target="_blank" rel="noopener noreferrer"
                    className="inline-flex h-12 flex-1 sm:flex-none sm:px-8 items-center justify-center gap-2 rounded-full bg-primary text-[15px] font-semibold text-primary-foreground no-underline shadow-soft transition-transform duration-200 ease-spring active:scale-[0.98]"
                    data-testid="product-detail-shop-link"
                  >
                    {isPaid ? <ExternalLink size={16} /> : <Lock size={15} />} View on TikTok Shop
                  </a>
                )}
                <Link
                  href={scriptsPath(p.product_id)}
                  onClick={() => { try { sessionStorage.setItem(SCRIPT_PRODUCT_KEY, JSON.stringify({ id: p.product_id, title: p.title })); } catch { /* private mode */ } }}
                  className="inline-flex h-12 items-center justify-center gap-2 rounded-full border border-card-border bg-card px-5 text-[15px] font-semibold text-foreground no-underline shadow-soft"
                  data-testid="product-detail-write-script"
                >
                  <PenLine size={16} /> Write a script
                </Link>
                <div className="rounded-full border border-card-border bg-card shadow-soft">
                  <SaveButton
                    saved={saved}
                    onToggle={() => toggleProductBookmark(productForSave(p))}
                  />
                </div>
              </div>
            </div>
          </div>

          {/* Key stats */}
          <SectionTitle meta="videos, creators and views count only videos posted in the last 30 days; all-time totals are under Top videos">Last 30 days</SectionTitle>
          <div className="mb-12 grid grid-cols-2 gap-3 md:grid-cols-3 md:gap-4 lg:grid-cols-5 [&>*:last-child]:col-span-2 md:[&>*:last-child]:col-span-1">
            <StatTile label="Est. GMV" icon={<BadgeDollarSign size={13} />}
              hint={
                <InfoTip size={11}>
                  Estimated revenue for the last 30 days, read from the nightly ranking, not
                  measured payouts.{!isPaid && ' Available on Pro.'}
                  {!data.gmv && isPaid && ' This product is not ranked in the last 30 days, so there is no figure.'}
                </InfoTip>
              }
            >
              {data.kalodata?.revenue?.primary ? (
                <>
                  <span data-testid="gmv-kalodata-primary">{formatMoney(data.kalodata.revenue.value)}</span>
                  <div className="mt-2 font-sans"><SourceTag kind={kalodataKind(data.kalodata.revenue)} url={data.kalodata.revenue.url} title={kalodataNote(data.kalodata.revenue)} /></div>
                  {showsOurs(data.kalodata.revenue) && (
                    <div className="mt-1 font-sans"><OursLine ours={data.kalodata.revenue.ours} format={formatMoney} /></div>
                  )}
                </>
              ) : data.gmv && data.gmv.estRevenue > 0 ? (
                <>
                  {formatMoney(data.gmv.estRevenue)}
                  <div className="mt-2 font-sans">{(() => { const t = gmvTag(data.gmv); return <SourceTag kind={t.kind} label={t.label} title={t.note} />; })()}</div>
                </>
              ) : !isPaid ? (
                <button type="button" onClick={() => showPaywall('product_detail')} className="inline-flex items-center gap-1.5 text-base font-semibold text-muted-foreground" aria-label="Unlock GMV">
                  <Lock size={14} /> Pro
                </button>
              ) : (
                <NA reason="This product is not ranked in the last 30 days, so there is no figure." />
              )}
            </StatTile>
            <StatTile label="Videos, 30d" icon={<Video size={13} />}>{(w30?.videos ?? 0).toLocaleString()}</StatTile>
            <StatTile label="Creators, 30d" icon={<Users size={13} />}>{(w30?.creators ?? 0).toLocaleString()}</StatTile>
            <StatTile label="Views, 30d" icon={<Eye size={13} />}>{formatViews(w30?.views ?? 0)}</StatTile>
            <StatTile label="Affiliate" icon={<Percent size={13} />}
              hint={
                <InfoTip size={11}>
                  Share of this window&rsquo;s videos carrying TikTok&rsquo;s &ldquo;Creator earns commission&rdquo;
                  label. A lower bound: only about half of video rows carry any ad label, and a
                  missing label is not proof a video was unpaid.
                </InfoTip>
              }
            >
              {affiliateText(w30?.affiliateIntensity) ?? <NA reason={w30 && w30.videos > 0 ? AFFILIATE_NA_REASON : 'No videos in this window to measure'} />}
            </StatTile>
          </div>

          {/* Fields we hold no figure for, filled from Kalodata and labelled as
              theirs. Absent entirely when there is nothing to fill. */}
          {data.kalodata && (data.kalodata.commission_rate || data.kalodata.growth || data.kalodata.units) && (
            <div className="-mt-6 mb-12" data-testid="product-kalodata">
              <div className="grid grid-cols-2 gap-3 md:grid-cols-3 md:gap-4 lg:grid-cols-5">
                {data.kalodata.commission_rate && (
                  <StatTile label="Commission rate" icon={<Percent size={13} />}>
                    {formatKalodataPercent(data.kalodata.commission_rate)}
                    <div className="mt-2 font-sans">
                      <SourceTag kind={kalodataKind(data.kalodata.commission_rate)} url={data.kalodata.commission_rate.url} title={kalodataNote(data.kalodata.commission_rate)} />
                    </div>
                    {showsOurs(data.kalodata.commission_rate) && (
                      <div className="mt-1 font-sans"><OursLine ours={data.kalodata.commission_rate.ours} format={(n) => `${Math.round(n * 1000) / 10}%`} /></div>
                    )}
                  </StatTile>
                )}
                {data.kalodata.units && (
                  <StatTile label="Units sold, 30d" icon={<BadgeDollarSign size={13} />}>
                    {compact(data.kalodata.units.value)}
                    <div className="mt-2 font-sans">
                      <SourceTag kind={kalodataKind(data.kalodata.units)} url={data.kalodata.units.url} title={kalodataNote(data.kalodata.units)} />
                    </div>
                    {showsOurs(data.kalodata.units) && (
                      <div className="mt-1 font-sans"><OursLine ours={data.kalodata.units.ours} format={compact} /></div>
                    )}
                  </StatTile>
                )}
                {data.kalodata.growth && (
                  <StatTile label="Revenue growth, 30d" icon={<Flame size={13} />}
                    hint={<InfoTip size={11}>Taken from the source tagged below, not from our own snapshots. The sales trend chart is ours and needs enough daily snapshots in two consecutive periods, so the two can differ or one can be absent.</InfoTip>}>
                    {data.kalodata.growth.value >= 0 && !data.kalodata.growth.text?.startsWith('>') ? '+' : ''}
                    {formatKalodataPercent(data.kalodata.growth)}
                    <div className="mt-2 font-sans">
                      <SourceTag kind={kalodataKind(data.kalodata.growth)} url={data.kalodata.growth.url} title={kalodataNote(data.kalodata.growth)} />
                    </div>
                    {showsOurs(data.kalodata.growth) && (
                      <div className="mt-1 font-sans"><OursLine ours={data.kalodata.growth.ours} format={formatGrowth} /></div>
                    )}
                  </StatTile>
                )}
              </div>
            </div>
          )}

          <ProductSalesChart productId={p.product_id} isPaid={isPaid} onUpgrade={() => showPaywall('product_chart')} />

          {/* Who is promoting it. null = could not be read, so the block is
              hidden rather than claiming nobody is. */}
          {data.creators && (
            <div className="mb-12" data-testid="product-creators">
              <SectionTitle meta={`${data.creators.length.toLocaleString()} of ${data.creatorsTotal.toLocaleString()} shown, all-time, by views driven`}>Top creators</SectionTitle>
              {data.creators.length === 0 ? (
                <div className="surface px-4 py-8 text-center text-sm text-muted-foreground">
                  No creators with an identified profile have posted about this product yet.
                </div>
              ) : (
                <div className="surface divide-y divide-border overflow-hidden">
                  {dedupeCreators(data.creators).map(c => (
                    <Link
                      key={c.creator_key}
                      href={creatorProfilePath(c.creator_key)}
                      className="flex min-h-[68px] items-center gap-3.5 px-4 py-3 no-underline transition-colors hover:bg-secondary/60 md:px-5"
                      data-testid="product-creator-card"
                    >
                      <Face src={avatarSrc(c.creator_key) ?? c.avatar_url} name={c.author_name || c.creator_key} className="h-11 w-11" />
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-[15px] font-medium text-foreground">{c.author_name || c.creator_key}</p>
                        <p className="mt-0.5 font-mono text-xs text-muted-foreground">
                          {c.videos.toLocaleString()} video{c.videos === 1 ? '' : 's'}
                          {c.commissioned_videos != null && ` \u00b7 ${c.commissioned_videos.toLocaleString()} affiliate`}
                          {c.last_posted_at ? ` \u00b7 last posted ${daysAgo(c.last_posted_at)}` : ''}
                        </p>
                      </div>
                      <div className="flex-shrink-0 text-right">
                        {c.views != null ? (
                          <p className="font-mono text-base font-semibold tracking-tight text-foreground">{formatViews(c.views)}</p>
                        ) : (
                          <Lock size={14} className="ml-auto text-muted-foreground" aria-label="Pro" />
                        )}
                        <p className="text-[11px] text-muted-foreground">views</p>
                      </div>
                    </Link>
                  ))}
                </div>
              )}
              {!isPaid && data.creatorsTotal > data.creators.length && (
                <button onClick={() => showPaywall('product_chart')} className="mt-2 min-h-11 text-sm font-medium text-primary-bright hover:underline" data-testid="upsell-product-creators">
                  Unlock all {data.creatorsTotal.toLocaleString()} creators with views and affiliate counts
                </button>
              )}
            </div>
          )}

          {/* THE POINT OF THE PAGE: the videos already working for this product. */}
          <SectionTitle meta={`all-time: ${data.videosTotal.toLocaleString()} videos \u00b7 ${data.totals.creators.toLocaleString()} creators \u00b7 ${formatViews(data.totals.views)} views`}>
            Top videos
          </SectionTitle>
          <p className="-mt-2 mb-5 text-sm text-muted-foreground">
            Ranked by views, highest first: the formats already working. Open one to see how it is shot.
          </p>

          {data.videos.length === 0 ? (
            <EmptyState icon={Play} title="No videos recorded for this product yet" testId="product-detail-no-videos">
              We have seen the product but not yet any TikToks promoting it. Video coverage grows each night.
            </EmptyState>
          ) : (
            <div
              className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:gap-4 lg:grid-cols-4 xl:grid-cols-5"
              data-testid="product-detail-videos"
            >
              {data.videos.map((v, i) => {
                const vid = videoIdOf(v);
                return (
                  // A div, not an anchor: the footer carries a link to the
                  // creator's profile, and an <a> inside an <a> is invalid HTML.
                  <div key={v.video_id || v.video_url || i} className="group min-w-0">
                    <a
                      href={v.video_url || undefined}
                      target="_blank" rel="noopener noreferrer"
                      className="relative block"
                      data-testid="product-video-tile"
                    >
                      <Thumb
                        ratio="portrait"
                        src={vid ? `/api/thumb?vid=${encodeURIComponent(vid)}` : null}
                        className="w-full rounded-2xl shadow-soft ring-1 ring-black/5 dark:ring-white/5 transition-transform duration-500 ease-spring group-hover:scale-[1.015]"
                      >
                        <div className="pointer-events-none absolute inset-x-0 bottom-0 h-1/2 bg-gradient-to-t from-scrim/80 to-transparent" aria-hidden="true" />
                        <p className="absolute bottom-3 left-3 flex items-center gap-1.5 font-mono text-xl font-bold leading-none tracking-tight text-on-media">
                          <Eye size={15} className="opacity-90" />{formatViews(v.view_count)}
                        </p>
                        {v.commissioned && (
                          <div
                            className="absolute right-2.5 top-2.5 flex h-6 min-w-6 items-center justify-center rounded-full bg-primary px-1.5 text-[11px] font-bold text-primary-foreground"
                            title="This video carries TikTok's &ldquo;Creator earns commission&rdquo; label."
                          >
                            $
                          </div>
                        )}
                      </Thumb>
                    </a>
                    <div className="px-0.5 pt-2.5">
                      {/* The other half of "copy what's already working" is
                          knowing who did it, so the whole row is the profile link. */}
                      {v.creator_key ? (
                        <Link
                          href={creatorProfilePath(v.creator_key)}
                          className="flex min-h-11 md:min-h-8 min-w-0 items-center gap-2 text-foreground no-underline hover:text-primary-bright"
                        >
                          <Face src={avatarSrc(v.creator_key) ?? v.avatar_url} name={v.author_name || v.creator_key} className="h-6 w-6" />
                          <span className="truncate text-[13px] font-medium">{v.author_name || v.creator_key}</span>
                        </Link>
                      ) : (
                        <div className="flex min-h-8 min-w-0 items-center gap-2">
                          <span className="truncate text-[13px] font-medium text-foreground">{v.author_name || 'Unknown creator'}</span>
                        </div>
                      )}
                      <p className="mb-2 mt-0.5 font-mono text-[11px] text-muted-foreground">
                        {daysAgo(v.posted_at) ? `Posted ${daysAgo(v.posted_at)}` : ''}
                      </p>
                      <ScriptButton videoId={vid} videoUrl={v.video_url} />
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {/* Free tier is served three videos by the API; the upsell promises
              only what Pro can actually deliver. */}
          {!isPaid && data.videosTotal > data.videosShown && (
            <div className="mb-4 mt-8">
              <UpgradeCard
                testId="upsell-product-videos"
                title={`Unlock all ${data.videosTotal.toLocaleString()} videos for this product`}
                description="Includes the modeled GMV and the full creator list."
                onClick={() => showPaywall('product_videos')}
              />
            </div>
          )}
        </>
      )}
    </div>
  );
}

/** Saved items are stored as the list row shape; the detail payload carries the subset a card needs. */
function productForSave(p: DetailData['product']): Product {
  return {
    product_id: p.product_id,
    title: p.title,
    niche_slug: p.niche_slug ?? '',
    niche_label: p.niche_label ?? '',
    image_url: p.image_url,
    sale_price: p.sale_price ?? 0,
    original_price: p.original_price ?? 0,
    sold_count: p.sold_count,
    stock_quantity: p.stock_quantity ?? 0,
    rating: p.rating ?? 0,
    review_count: p.review_count,
    seller_name: p.seller_name ?? '',
    seller_id: p.seller_id ?? '',
    seller_tiktok_url: p.seller_tiktok_url ?? '',
    product_url: p.product_url ?? '',
  } as Product;
}
