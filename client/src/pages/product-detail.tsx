import { useState, useEffect } from 'react';
import { useRoute, Link } from 'wouter';
import { formatViews, authHeader } from '@/lib/supabase';
import { useSubscription } from '@/hooks/use-subscription';
import { InfoTip } from '@/components/InfoTip';
import { LoadingBar } from '@/components/LoadingBar';
import { ConfidenceDot } from '@/components/ConfidenceDot';
import { creatorProfilePath } from '@/components/CreatorSearch';
import { brandProfilePath } from '@/components/GlobalSearch';
import { ScriptButton } from '@/components/ScriptPanel';
import { ProductSalesChart } from '@/components/ProductSalesChart';
import { Thumb } from '@/components/Thumb';
import { UpgradeCard } from '@/components/UpgradeCard';
import {
  ArrowLeft, ExternalLink, Lock, PackageSearch, AlertCircle, Play,
  Video, Users, Eye, Percent, BadgeDollarSign,
} from 'lucide-react';
import { decodeRouteParam } from '@/lib/route-param';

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
  };
  windows: { 7: WindowStats | null; 30: WindowStats | null };
  totals: { videos: number; creators: number; views: number };
  gmv?: { estRevenue: number; hasRealDelta: boolean; days: number };
  videos: ProductVideoRow[];
  creators: ProductCreatorRow[] | null;
  creatorsTotal: number;
  videosTotal: number;
  videosShown: number;
  tier: 'free' | 'paid';
}

// Same rule as every other surface: an absent figure is an em dash, never $0 —
// "$0" claims the product sold nothing, which is a different statement from
// "this product is not ranked, so we have no revenue model for it".
function formatGmv(n: number | undefined): string {
  if (n === undefined || !(n > 0)) return '—';
  if (n >= 1_000_000) return '$' + (n / 1_000_000).toFixed(1).replace(/\.0$/, '') + 'M';
  if (n >= 1_000) return '$' + (n / 1_000).toFixed(1).replace(/\.0$/, '') + 'K';
  return '$' + n.toFixed(0);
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

function StatCard({ label, value, icon, muted, hint }: {
  label: string; value: string; icon: React.ReactNode; muted?: boolean; hint?: React.ReactNode;
}) {
  return (
    <div className="rounded-xl border border-border bg-card px-5 py-4">
      <div className="flex items-center gap-1.5 text-xs text-muted-foreground mb-1.5">
        {icon}<span>{label}</span>{hint}
      </div>
      <div className={`font-mono text-lg font-semibold ${muted ? 'text-muted-foreground' : 'text-foreground'}`}>
        {value}
      </div>
    </div>
  );
}

export default function ProductDetailPage() {
  const [, params] = useRoute('/dashboard/product/:id');
  const { isPaid, showPaywall } = useSubscription();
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

  return (
    <div className="p-5 md:p-8 max-w-[1400px] mx-auto">
      <Link
        href="/dashboard/products"
        className="inline-flex items-center gap-1.5 h-11 -ml-1 pr-3 text-sm text-muted-foreground hover:text-foreground transition-colors mb-1"
        data-testid="product-detail-back"
      >
        <ArrowLeft size={15} /> Top Products
      </Link>

      {loading && <LoadingBar loading={loading} />}

      {!loading && notFound && (
        <div className="flex flex-col items-center text-center py-20 px-6" data-testid="product-detail-404">
          <div className="w-11 h-11 rounded-full bg-secondary/60 flex items-center justify-center mb-3">
            <PackageSearch size={20} className="text-muted-foreground" />
          </div>
          <p className="text-sm font-medium text-foreground mb-1">Product not found</p>
          <p className="text-xs text-muted-foreground max-w-xs font-mono break-all">{id}</p>
        </div>
      )}

      {!loading && error && (
        <div className="flex flex-col items-center text-center py-20 px-6" data-testid="product-detail-error">
          <div className="w-11 h-11 rounded-full bg-secondary/60 flex items-center justify-center mb-3">
            <AlertCircle size={20} className="text-muted-foreground" />
          </div>
          <p className="text-sm font-medium text-foreground mb-1">Couldn't load this product</p>
          <p className="text-xs text-muted-foreground max-w-xs">Something went wrong. Try reloading.</p>
        </div>
      )}

      {!loading && !error && !notFound && data && p && (
        <>
          {/* Identity. On a phone the product shot is the page's hero: full width,
              square, above the title. From md it sits beside the text. */}
          <div className="flex flex-col md:flex-row items-start gap-5 md:gap-8 mb-10">
            <Thumb
              src={p.image_url}
              ratio="square"
              priority
              className="w-full max-w-[560px] md:w-56 lg:w-64 flex-shrink-0 rounded-2xl"
            />
            <div className="min-w-0 flex-1 w-full">
              <h1 className="text-xl md:text-2xl font-semibold text-foreground leading-snug tracking-tight" data-testid="product-detail-title">{p.title}</h1>
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 mt-2 text-sm text-muted-foreground">
                {p.seller_name && (
                  p.seller_id ? (
                    <Link
                      href={brandProfilePath(p.seller_id)}
                      className="inline-flex items-center min-h-11 md:min-h-0 text-foreground hover:text-primary transition-colors"
                      data-testid="product-detail-brand-link"
                    >
                      {p.seller_name}
                    </Link>
                  ) : (
                    <span className="text-foreground">{p.seller_name}</span>
                  )
                )}
                {p.niche_label && <span className="text-xs">{p.niche_label}</span>}
              </div>

              {/* Price is the headline figure; the rest is supporting meta. */}
              <div className="mt-4 font-mono text-3xl font-semibold text-foreground leading-none">
                {p.sale_price != null && p.sale_price > 0 ? `$${p.sale_price.toFixed(2)}` : '—'}
              </div>
              <div className="flex flex-wrap items-center gap-x-5 gap-y-1 mt-3 text-xs text-muted-foreground">
                <span>
                  Total sold <span className="font-mono text-foreground">{p.sold_count > 0 ? compact(p.sold_count) : '—'}</span>
                </span>
                <span>
                  {/* 0 is indistinguishable from "not reported" for 96% of the
                      catalogue, so it is served as null and shown as a dash. */}
                  In stock <span className="font-mono text-foreground">{p.stock_quantity != null ? compact(p.stock_quantity) : '—'}</span>
                </span>
                {p.rating != null && p.rating > 0 && (
                  <span>Rating <span className="font-mono text-foreground">{p.rating.toFixed(1)}</span></span>
                )}
              </div>

              {p.product_url && (
                <a
                  href={isPaid ? p.product_url : undefined}
                  onClick={e => { if (!isPaid) { e.preventDefault(); showPaywall('product_detail'); } }}
                  target="_blank" rel="noopener noreferrer"
                  className="mt-5 inline-flex items-center justify-center gap-2 h-11 px-5 w-full sm:w-auto rounded-lg bg-primary text-primary-foreground text-sm font-semibold hover:bg-primary/90 transition-colors cursor-pointer no-underline"
                  data-testid="product-detail-shop-link"
                >
                  <ExternalLink size={15} /> View on TikTok Shop
                </a>
              )}
            </div>
          </div>

          {/* 30-day stats */}
          <div className="flex items-center gap-2 mb-3">
            <h2 className="text-base font-semibold text-foreground">Last 30 days</h2>
            <InfoTip size={12}>
              Computed live from this product's videos. A video counts toward a window by its
              post date; views are lifetime counts on videos posted in that window.
            </InfoTip>
          </div>
          <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-5 gap-3 md:gap-4 mb-10 [&>*:last-child]:col-span-2 md:[&>*:last-child]:col-span-1">
            <StatCard label="Videos" icon={<Video size={11} />} value={(w30?.videos ?? 0).toLocaleString()} />
            <StatCard label="Creators" icon={<Users size={11} />} value={(w30?.creators ?? 0).toLocaleString()} />
            <StatCard label="Views" icon={<Eye size={11} />} value={formatViews(w30?.views ?? 0)} />
            <StatCard
              label="Affiliate" icon={<Percent size={11} />}
              value={w30 && w30.affiliateIntensity !== null ? `${Math.round(w30.affiliateIntensity * 100)}%` : '—'}
              muted={!w30 || w30.affiliateIntensity === null}
              hint={
                <InfoTip size={11}>
                  Share of this window's videos carrying TikTok's “Creator earns commission”
                  label. A lower bound — only about half of video rows carry any ad label, and a
                  missing label is not proof a video was unpaid.
                </InfoTip>
              }
            />
            <StatCard
              label="Est. GMV" icon={<BadgeDollarSign size={11} />}
              value={formatGmv(data.gmv?.estRevenue)}
              muted={!data.gmv}
              hint={
                <InfoTip size={11}>
                  Modeled revenue for the last 30 days, read from the nightly ranking — not
                  measured payouts.{!isPaid && ' Available on Pro.'}
                  {!data.gmv && isPaid && ' This product is not ranked in the last 30 days, so there is no figure.'}
                </InfoTip>
              }
            />
          </div>

          <ProductSalesChart productId={p.product_id} isPaid={isPaid} onUpgrade={() => showPaywall('product_chart')} />

          {/* Who is promoting it. null = could not be read, so the block is
              hidden rather than claiming nobody is. */}
          {data.creators && (
            <div className="mb-10" data-testid="product-creators">
              <div className="flex flex-wrap items-center gap-2 mb-3">
                <h2 className="text-base font-semibold text-foreground">Top creators</h2>
                <span className="text-xs text-muted-foreground font-mono">
                  {data.creators.length.toLocaleString()} of {data.creatorsTotal.toLocaleString()} shown, by views driven
                </span>
              </div>
              {data.creators.length === 0 ? (
                <div className="rounded-lg border border-border px-4 py-8 text-center text-xs text-muted-foreground">
                  No creators with an identified profile have posted about this product yet.
                </div>
              ) : (
                <>
                  <div className="md:hidden rounded-xl border border-border bg-card divide-y divide-border">
                    {data.creators.map(c => (
                      <Link
                        key={c.creator_key}
                        href={creatorProfilePath(c.creator_key)}
                        className="flex items-center gap-3 px-4 py-3 min-h-16 no-underline"
                        data-testid="product-creator-card"
                      >
                        <img src={c.avatar_url} alt="" loading="lazy" className="h-11 w-11 rounded-full object-cover bg-secondary flex-shrink-0" />
                        <div className="min-w-0 flex-1">
                          <p className="text-sm font-medium text-foreground truncate">{c.author_name || c.creator_key}</p>
                          <p className="text-xs text-muted-foreground font-mono mt-0.5">
                            {c.videos.toLocaleString()} video{c.videos === 1 ? '' : 's'}
                            {c.commissioned_videos != null && ` \u00b7 ${c.commissioned_videos.toLocaleString()} affiliate`}
                          </p>
                        </div>
                        <div className="text-right flex-shrink-0">
                          {c.views != null ? (
                            <p className="font-mono text-sm font-semibold text-foreground">{formatViews(c.views)}</p>
                          ) : (
                            <Lock size={13} className="inline text-muted-foreground" aria-label="Pro" />
                          )}
                          <p className="text-[11px] text-muted-foreground">views</p>
                        </div>
                      </Link>
                    ))}
                  </div>
                <div className="hidden md:block rounded-xl border border-border bg-card overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="border-b border-border text-[11px] text-muted-foreground">
                        <th className="text-left py-3 px-4 font-medium">Creator</th>
                        <th className="text-right py-3 px-4 font-medium">Videos</th>
                        <th className="text-right py-3 px-4 font-medium">Views</th>
                        <th className="text-right py-3 px-4 font-medium" title="Videos carrying TikTok's “Creator earns commission” label">Affiliate videos</th>
                        <th className="hidden sm:table-cell text-right py-3 px-4 font-medium">Last posted</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border">
                      {data.creators.map(c => (
                        <tr key={c.creator_key} className="hover:bg-secondary/30 transition-colors" data-testid="product-creator-row">
                          <td className="py-3.5 px-4">
                            <Link href={creatorProfilePath(c.creator_key)} className="flex items-center gap-2.5 min-w-0 text-foreground hover:text-primary transition-colors">
                              <img src={c.avatar_url} alt="" loading="lazy" className="h-8 w-8 rounded-full object-cover bg-secondary flex-shrink-0" />
                              <span className="truncate text-[13px] font-medium">{c.author_name || c.creator_key}</span>
                            </Link>
                          </td>
                          <td className="py-3.5 px-4 text-right font-mono text-xs">{c.videos.toLocaleString()}</td>
                          <td className="py-3.5 px-4 text-right font-mono text-xs">{c.views != null ? formatViews(c.views) : <Lock size={12} className="inline text-muted-foreground" aria-label="Pro" />}</td>
                          <td className="py-3.5 px-4 text-right font-mono text-xs">{c.commissioned_videos != null ? c.commissioned_videos.toLocaleString() : <Lock size={12} className="inline text-muted-foreground" aria-label="Pro" />}</td>
                          <td className="hidden sm:table-cell py-3.5 px-4 text-right font-mono text-xs text-muted-foreground">{c.last_posted_at !== undefined ? (daysAgo(c.last_posted_at) || '—') : <Lock size={12} className="inline text-muted-foreground" aria-label="Pro" />}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                </>
              )}
              {!isPaid && data.creatorsTotal > data.creators.length && (
                <button onClick={() => showPaywall('product_chart')} className="mt-1 h-11 text-sm text-primary-bright hover:underline" data-testid="upsell-product-creators">
                  Unlock all {data.creatorsTotal.toLocaleString()} creators with views and affiliate counts
                </button>
              )}
            </div>
          )}

          {/* THE POINT OF THE PAGE: the videos already working for this product. */}
          <div className="flex flex-wrap items-center gap-2 mb-1">
            <h2 className="text-base font-semibold text-foreground">Videos driving this product</h2>
            <span className="text-xs text-muted-foreground font-mono">
              {data.videosTotal.toLocaleString()} total · {data.totals.creators.toLocaleString()} creators · {formatViews(data.totals.views)} views
            </span>
          </div>
          <p className="text-xs text-muted-foreground mb-4">
            Ranked by views, highest first — the formats already working. Open one to see how it's shot.
          </p>

          {data.videos.length === 0 ? (
            <div className="rounded-lg border border-border px-4 py-10 text-center" data-testid="product-detail-no-videos">
              <Play size={18} className="text-muted-foreground mx-auto mb-2" />
              <p className="text-sm text-foreground mb-1">No videos recorded for this product yet</p>
              <p className="text-xs text-muted-foreground max-w-sm mx-auto">
                We've seen the product but not yet any TikToks promoting it. Video coverage grows
                each night.
              </p>
            </div>
          ) : (
            <div
              className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 gap-3 md:gap-4"
              data-testid="product-detail-videos"
            >
              {data.videos.map((v, i) => {
                const vid = videoIdOf(v);
                return (
                  // A div, not an anchor: the footer carries a link to the
                  // creator's profile, and an <a> inside an <a> is invalid HTML
                  // that browsers silently un-nest. The thumbnail is the link
                  // out to TikTok; the creator row links to the profile.
                  <div
                    key={v.video_id || v.video_url || i}
                    className="group relative rounded-xl border border-border bg-card min-w-0"
                  >
                    <a
                      href={v.video_url || '#'}
                      target="_blank" rel="noopener noreferrer"
                      className="block rounded-t-xl overflow-hidden"
                      data-testid="product-video-tile"
                    >
                      <Thumb
                        ratio="portrait"
                        src={vid ? `/api/thumb?vid=${encodeURIComponent(vid)}` : null}
                        imgClassName="group-hover:opacity-80 transition-opacity"
                      >
                        <div className="absolute bottom-2 left-2 px-2 py-1 rounded-md bg-black/70 text-xs font-mono text-white">
                          {formatViews(v.view_count)}
                        </div>
                        {v.commissioned && (
                          <div
                            className="absolute top-2 right-2 px-1.5 py-0.5 rounded-md bg-primary text-[11px] font-bold text-primary-foreground"
                            title="This video carries TikTok's “Creator earns commission” label."
                          >
                            $
                          </div>
                        )}
                      </Thumb>
                    </a>
                    <div className="p-3">
                      {/* The other half of "copy what's already working" is
                          knowing who did it, so the whole row is the profile link. */}
                      {v.creator_key ? (
                        <Link
                          href={creatorProfilePath(v.creator_key)}
                          className="flex items-center gap-2 min-w-0 min-h-11 md:min-h-8 text-foreground hover:text-primary transition-colors"
                        >
                          {v.avatar_url && (
                            <img src={v.avatar_url} alt="" loading="lazy"
                              className="h-6 w-6 rounded-full object-cover bg-secondary flex-shrink-0" />
                          )}
                          <span className="text-xs font-medium truncate">{v.author_name || v.creator_key}</span>
                        </Link>
                      ) : (
                        <div className="flex items-center gap-2 min-w-0 min-h-8">
                          <span className="text-xs font-medium text-foreground truncate">{v.author_name || 'Unknown'}</span>
                        </div>
                      )}
                      <p className="text-[11px] text-muted-foreground font-mono mt-0.5 mb-2">
                        {daysAgo(v.posted_at) || '—'}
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
            <div className="mt-6 mb-4">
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
