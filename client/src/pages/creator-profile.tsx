import { useState, useEffect } from 'react';
import { avatarSrc } from '@/lib/images';
import { useRoute, Link } from 'wouter';
import { formatViews, authHeader } from '@/lib/supabase';
import { useSubscription } from '@/hooks/use-subscription';
import { InfoTip } from '@/components/InfoTip';
import { NA } from '@/components/NA';
import { Face, Thumb } from '@/components/Thumb';
import { Skeleton } from '@/components/ui/skeleton';
import { EmptyState } from '@/components/EmptyState';
import { LockedPreview } from '@/components/UpgradeCard';
import { affiliateText, AFFILIATE_NA_REASON } from '@/lib/measured';
import { formatMoney } from '@/lib/format';
import { productDetailPath } from '@/components/ProductSearch';
import {
  ArrowLeft, ExternalLink, Lock, UserX, AlertCircle, Video, Package, Eye, Percent, BadgeDollarSign,
} from 'lucide-react';
import { decodeRouteParam } from '@/lib/route-param';

interface WindowStats {
  videos: number;
  products: number;
  views: number;
  affiliateIntensity: number | null;
}
interface ProfileProduct {
  product_id: string;
  title: string | null;
  niche_slug: string | null;
  image_url: string | null;
  videos: number;
  views: number;
}
interface ProfileVideo {
  video_id: string | null;
  video_url: string | null;
  view_count: number;
  cover_image_url: string | null;
  posted_at: string | null;
  product_id: string | null;
}
interface ProfileData {
  creator: {
    creator_key: string;
    display_name: string | null;
    handle: string | null;
    author_id: string | null;
    tiktok_url: string | null;
    avatar_url: string;
    first_seen: string | null;
    last_seen: string | null;
    videos_count: number;
    products_count: number;
  };
  windows: { 7: WindowStats | null; 30: WindowStats | null };
  lifetimeViews: number;
  gmv?: { attributedGmv: number; gmvConfidence: number; niche: string; days: number };
  products: ProfileProduct[];
  productsTotal: number;
  productsPage: number;
  productsLimit: number;
  topVideos: ProfileVideo[];
  tier: 'free' | 'paid';
}

// product_videos.video_id is NULL on a large share of keyword-discovered rows,
// so the id has to come off the URL as a fallback. Without this the strip
// rendered <img src=""> — a broken-image glyph, not a placeholder.
function videoIdOf(v: ProfileVideo): string | null {
  if (v.video_id && /^\d{5,}$/.test(v.video_id)) return v.video_id;
  const m = v.video_url?.match(/\/video\/(\d{5,})/);
  return m ? m[1] : null;
}

function formatDate(s: string | null): string | null {
  if (!s) return null;
  const t = Date.parse(s);
  if (Number.isNaN(t)) return null;
  return new Date(t).toISOString().slice(0, 10);
}

function StatTile({ label, icon, hint, children }: { label: string; icon: React.ReactNode; hint?: React.ReactNode; children: React.ReactNode }) {
  return (
    <div className="surface px-5 py-4">
      <div className="mb-2 flex items-center gap-1.5 text-xs font-medium text-muted-foreground">{icon}<span>{label}</span>{hint}</div>
      <div className="font-mono text-[28px] font-bold leading-none tracking-tight text-foreground">{children}</div>
    </div>
  );
}

export default function CreatorProfilePage() {
  const [, params] = useRoute('/dashboard/creator/:key');
  const { isPaid, showPaywall } = useSubscription();
  const [data, setData] = useState<ProfileData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [notFound, setNotFound] = useState(false);
  const [page, setPage] = useState(1);

  // The route param is URL-encoded because half of all keys are 'id:<digits>'.
  const key = decodeRouteParam(params?.key);

  useEffect(() => {
    if (!key) return;
    let cancelled = false;
    setLoading(true);
    setError(false);
    setNotFound(false);

    (async () => {
      try {
        const res = await fetch(
          `/api/creator-profile?key=${encodeURIComponent(key)}&page=${page}`,
          { headers: await authHeader() },
        );
        if (cancelled) return;
        if (res.status === 404) {
          setNotFound(true);
          return;
        }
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
  }, [key, page]);

  const w30 = data?.windows?.[30] ?? null;
  const name = data?.creator.display_name || data?.creator.handle || key;
  const totalPages = data
    ? Math.max(1, Math.ceil(data.productsTotal / Math.max(1, data.productsLimit)))
    : 1;

  return (
    <div className="px-5 pb-12 pt-4 md:px-8 md:pt-6 max-w-[1280px] mx-auto">
      <Link
        href="/dashboard/creators"
        className="inline-flex h-11 -ml-1 items-center gap-1.5 pr-3 text-sm font-medium text-muted-foreground no-underline transition-colors hover:text-foreground"
        data-testid="creator-profile-back"
      >
        <ArrowLeft size={16} />
        Top Creators
      </Link>

      {loading && (
        <div className="mt-2 space-y-6" role="status" aria-label="Loading creator">
          <div className="flex items-center gap-5"><Skeleton className="h-24 w-24 rounded-full" /><div className="space-y-3"><Skeleton className="h-8 w-56 rounded-full" /><Skeleton className="h-4 w-32 rounded-full" /></div></div>
          <div className="grid grid-cols-2 gap-4 lg:grid-cols-5">{Array.from({ length: 5 }, (_, i) => <Skeleton key={i} className="h-24 rounded-2xl" />)}</div>
        </div>
      )}

      {!loading && notFound && (
        <div data-testid="creator-profile-404">
          <EmptyState icon={UserX} title="Creator not found"><span className="font-mono break-all">{key}</span></EmptyState>
        </div>
      )}

      {!loading && error && (
        <div data-testid="creator-profile-error">
          <EmptyState icon={AlertCircle} title="Couldn't load this creator">
            This is a problem reaching our servers, not a missing creator. Try reloading.
          </EmptyState>
        </div>
      )}

      {!loading && !error && !notFound && data && (
        <>
          {/* Identity */}
          <div className="mt-2 mb-10 flex items-center gap-5 md:gap-7">
            <Face
              src={avatarSrc(data.creator.creator_key) ?? data.creator.avatar_url}
              name={name}
              className="h-24 w-24 flex-shrink-0 text-3xl shadow-lift ring-4 ring-card md:h-32 md:w-32"
            />
            <div className="min-w-0 flex-1">
              <h1 className="title-lg truncate text-foreground" data-testid="creator-profile-avatar">{name}</h1>
              {/* Numeric-key creators have no handle and therefore no profile to
                  link to: show the key rather than inventing an @id URL. */}
              {data.creator.tiktok_url ? (
                <a
                  href={data.creator.tiktok_url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex min-h-11 items-center gap-1 font-mono text-sm text-muted-foreground no-underline hover:text-foreground md:min-h-0"
                  data-testid="creator-profile-tiktok"
                >
                  @{data.creator.handle}
                  <ExternalLink size={12} />
                </a>
              ) : (
                <span className="block font-mono text-sm text-muted-foreground" data-testid="creator-profile-nohandle">
                  {data.creator.creator_key}
                </span>
              )}
              <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
                <span>First seen <span className="font-mono text-foreground">{formatDate(data.creator.first_seen) ?? 'unknown'}</span></span>
                <span>Last seen <span className="font-mono text-foreground">{formatDate(data.creator.last_seen) ?? 'unknown'}</span></span>
                <span><span className="font-mono text-foreground">{data.creator.videos_count.toLocaleString()}</span> videos all time</span>
                <span><span className="font-mono text-foreground">{formatViews(data.lifetimeViews)}</span> lifetime views</span>
              </div>
            </div>
          </div>

          {/* 30-day stat cards */}
          <div className="mb-4 flex items-center gap-2">
            <h2 className="text-xl font-semibold tracking-tight text-foreground">Last 30 days</h2>
            <InfoTip size={12}>
              Computed live from this creator&apos;s videos. A video counts toward a window by
              its post date; views are lifetime counts on videos posted in that window. The
              leaderboard is computed nightly, so its 30 day counts can include a video that has
              since aged out of the window.
            </InfoTip>
          </div>
          <div className="mb-12 grid grid-cols-2 gap-3 md:gap-4 lg:grid-cols-5 [&>*:last-child]:col-span-2 lg:[&>*:last-child]:col-span-1">
            <StatTile label="Est. GMV" icon={<BadgeDollarSign size={13} />}
              hint={
                <InfoTip size={11}>
                  Modeled attribution, not measured payouts: the product&apos;s estimated
                  revenue split across the creators who posted about it.
                  {!isPaid && ' Available on Pro.'}
                  {data.gmv?.gmvConfidence !== undefined && (
                    <> Confidence {Math.round(data.gmv.gmvConfidence * 100)}%: the share
                    backed by measured sales deltas.</>
                  )}
                </InfoTip>
              }
            >
              {data.gmv && data.gmv.attributedGmv > 0 ? formatMoney(data.gmv.attributedGmv) : !isPaid ? (
                <button type="button" onClick={() => showPaywall('creator_profile_products')} className="inline-flex items-center gap-1.5 text-base font-semibold text-muted-foreground" aria-label="Unlock GMV">
                  <Lock size={14} /> Pro
                </button>
              ) : (
                <NA reason="No modeled figure: this creator promotes products we do not rank." />
              )}
            </StatTile>
            <StatTile label="Videos, 30d" icon={<Video size={13} />}>{(w30?.videos ?? 0).toLocaleString()}</StatTile>
            <StatTile label="Products, 30d" icon={<Package size={13} />}>{(w30?.products ?? 0).toLocaleString()}</StatTile>
            <StatTile label="Views, 30d" icon={<Eye size={13} />}>{formatViews(w30?.views ?? 0)}</StatTile>
            <StatTile label="Affiliate, 30d" icon={<Percent size={13} />}>
              {affiliateText(w30?.affiliateIntensity) ?? <NA reason={w30 && w30.videos > 0 ? AFFILIATE_NA_REASON : 'No videos in this window to measure'} />}
            </StatTile>
          </div>

          {/* Products: pictures first */}
          <div className="mb-4 flex flex-wrap items-baseline gap-x-3">
            <h2 className="text-xl font-semibold tracking-tight text-foreground">Products promoted</h2>
            <span className="font-mono text-xs text-muted-foreground">{data.productsTotal.toLocaleString()} total</span>
          </div>
          {data.products.length === 0 ? (
            <div className="surface mb-6 px-4 py-8 text-center text-sm text-muted-foreground">
              No products recorded for this creator.
            </div>
          ) : (
            <div className="mb-4 grid grid-cols-2 gap-x-3 gap-y-6 sm:grid-cols-3 md:gap-x-4 lg:grid-cols-4 xl:grid-cols-5" data-testid="creator-profile-products">
              {data.products.map(p => (
                <Link key={p.product_id} href={productDetailPath(p.product_id)} className="group block min-w-0 no-underline">
                  <Thumb
                    src={`/api/thumb?product_id=${encodeURIComponent(p.product_id)}`}
                    className="w-full rounded-2xl shadow-soft ring-1 ring-black/5 transition-transform duration-500 ease-spring group-hover:scale-[1.015] dark:ring-white/5"
                  />
                  {/* Bounded so a 200-character product title cannot push the stats out. */}
                  <p className="mt-3 line-clamp-2 min-h-[2.5rem] text-[14px] font-medium leading-5 text-foreground">{p.title || p.product_id}</p>
                  <p className="mt-1 font-mono text-xs text-muted-foreground">
                    {p.videos.toLocaleString()} video{p.videos === 1 ? '' : 's'} &middot; {formatViews(p.views)} views
                  </p>
                </Link>
              ))}
            </div>
          )}

          {/* Free tier is served the first 3 products by the API; the upsell
              promises only what Pro can actually deliver. */}
          {!isPaid && data.productsTotal > data.products.length ? (
            <button
              onClick={() => showPaywall('creator_profile_products')}
              className="mb-12 flex w-full cursor-pointer items-center justify-center gap-3 rounded-2xl border border-primary/25 bg-primary/8 px-6 py-5 transition-colors hover:bg-primary/12"
              data-testid="upsell-creator-products"
            >
              <Lock size={16} className="text-primary-bright" />
              <span className="text-sm font-semibold text-foreground">
                Unlock all {data.productsTotal.toLocaleString()} products and this creator&apos;s modeled GMV
              </span>
            </button>
          ) : isPaid && totalPages > 1 ? (
            <div className="mb-12 flex items-center justify-center gap-3">
              <button
                onClick={() => setPage(p => Math.max(1, p - 1))}
                disabled={page === 1}
                className="h-11 rounded-full border border-card-border bg-card px-5 text-sm font-medium shadow-soft disabled:pointer-events-none disabled:opacity-30"
              >
                Previous
              </button>
              <span className="px-2 font-mono text-sm text-muted-foreground">{page} / {totalPages}</span>
              <button
                onClick={() => setPage(p => Math.min(totalPages, p + 1))}
                disabled={page === totalPages}
                className="h-11 rounded-full border border-card-border bg-card px-5 text-sm font-medium shadow-soft disabled:pointer-events-none disabled:opacity-30"
              >
                Next
              </button>
            </div>
          ) : <div className="mb-12" />}

          {/* Top videos. Free callers are served the first 3 by the API. */}
          {data.topVideos.length > 0 && (
            <>
              <h2 className="mb-4 text-xl font-semibold tracking-tight text-foreground">Top videos</h2>
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:gap-4 lg:grid-cols-5" data-testid="creator-profile-videos">
                {data.topVideos.map((v, i) => {
                  const vid = videoIdOf(v);
                  return (
                    <a
                      key={v.video_id || v.video_url || i}
                      href={v.video_url || undefined}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="group block min-w-0"
                    >
                      <Thumb
                        ratio="portrait"
                        src={vid ? `/api/thumb?vid=${encodeURIComponent(vid)}` : null}
                        className="w-full rounded-2xl shadow-soft ring-1 ring-black/5 transition-transform duration-500 ease-spring group-hover:scale-[1.015] dark:ring-white/5"
                      >
                        <div className="pointer-events-none absolute inset-x-0 bottom-0 h-1/2 bg-gradient-to-t from-scrim/80 to-transparent" aria-hidden="true" />
                        <p className="absolute bottom-3 left-3 flex items-center gap-1.5 font-mono text-xl font-bold leading-none tracking-tight text-on-media">
                          <Eye size={15} className="opacity-90" />{formatViews(v.view_count)}
                        </p>
                      </Thumb>
                    </a>
                  );
                })}
              </div>
              {!isPaid && (
                <div className="mt-6">
                  <LockedPreview
                    testId="upsell-creator-videos"
                    minHeight={260}
                    title="See every top video from this creator"
                    description="Free shows the first three. Pro shows the full strip."
                    onClick={() => showPaywall('creator_profile_products')}
                  >
                    <div className="grid grid-cols-3 gap-3 lg:grid-cols-5">
                      {Array.from({ length: 5 }, (_, i) => <div key={i} className="aspect-[9/16] rounded-2xl bg-muted" />)}
                    </div>
                  </LockedPreview>
                </div>
              )}
            </>
          )}
        </>
      )}
    </div>
  );
}
