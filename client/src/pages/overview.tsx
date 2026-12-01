import { useState, useEffect, type ReactNode } from 'react';
import { Link } from 'wouter';
import {
  TIMEFRAMES,
  fetchTopVideos,
  formatViews,
  timeAgo,
  extractPostDate,
  authHeader,
  type VideoWithProduct,
  type Product,
} from '@/lib/supabase';
import { formatCompactNumber, type ProductEstimates } from '@/lib/estimates';
import { useSubscription } from '@/hooks/use-subscription';
import { LoadingBar } from '@/components/LoadingBar';
import { ConfidenceDot } from '@/components/ConfidenceDot';
import { ArrowRight, Eye, ExternalLink, Package, Play } from 'lucide-react';
import { Thumb } from '@/components/Thumb';
import { productDetailPath } from '@/components/ProductSearch';

interface EnrichedProduct extends Product {
  metrics: ProductEstimates;
  topVideos: { video_url: string; view_count: number; cover_image_url: string }[];
}

function formatRevenue(n: number): string {
  if (n >= 1_000_000) return '$' + (n / 1_000_000).toFixed(1).replace(/\.0$/, '') + 'M';
  if (n >= 1_000) return '$' + (n / 1_000).toFixed(1).replace(/\.0$/, '') + 'K';
  if (n > 0) return '$' + n.toFixed(2);
  return '--';
}

async function fetchTop5Products(niche: string, days: number): Promise<EnrichedProduct[]> {
  const params = new URLSearchParams({
    niche, days: String(days), page: '1', limit: '5', sort: 'estRevenue', dir: 'desc',
  });
  const res = await fetch(`/api/top-products?${params}`, { headers: await authHeader() });
  if (!res.ok) throw new Error('Failed to fetch products');
  const data = await res.json();
  return data.products || [];
}

function EmptyRow({ icon, text }: { icon: ReactNode; text: string }) {
  return (
    <div className="flex items-center gap-3 rounded-lg border border-border bg-card px-4 py-6">
      <div className="w-9 h-9 rounded-full bg-secondary/60 flex items-center justify-center">{icon}</div>
      <span className="text-sm text-muted-foreground">{text}</span>
    </div>
  );
}

export default function OverviewPage() {
  const { isPaid, showPaywall } = useSubscription();
  // Match the other pages' defaults: paid -> 2 Weeks, free -> 1 Week
  // (free is server-pinned to all/7d; the overview mirrors that window).
  const timeframe = isPaid
    ? TIMEFRAMES[1]
    : (TIMEFRAMES.find(t => t.label === '1 Week') || TIMEFRAMES[0]);

  const [products, setProducts] = useState<EnrichedProduct[]>([]);
  const [videos, setVideos] = useState<VideoWithProduct[]>([]);
  const [loading, setLoading] = useState(true);
  // A failed half is remembered as failed, not swallowed into an empty list
  // that then renders as "No products in this view yet".
  const [productsFailed, setProductsFailed] = useState(false);
  const [videosFailed, setVideosFailed] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    Promise.all([
      fetchTop5Products('all', timeframe.days).then(p => ({ ok: true, rows: p })).catch(() => ({ ok: false, rows: [] as EnrichedProduct[] })),
      fetchTopVideos('all', timeframe.days, 1, 5).then(r => ({ ok: true, rows: r.videos })).catch(() => ({ ok: false, rows: [] as VideoWithProduct[] })),
    ]).then(([p, v]) => {
      if (!cancelled) {
        setProducts(p.rows); setProductsFailed(!p.ok);
        setVideos(v.rows); setVideosFailed(!v.ok);
        setLoading(false);
      }
    });
    return () => { cancelled = true; };
  }, [timeframe.days]);

  return (
    <div className="p-5 md:p-8" data-testid="overview-page">
      <div className="mb-8">
        <h1 className="text-xl font-semibold text-foreground mb-1">Overview</h1>
        <p className="text-sm text-muted-foreground">
          Your top performers at a glance — the 5 highest-revenue products and the 5 most-viewed videos{' '}
          <span>({timeframe.label.toLowerCase()})</span>.
        </p>
      </div>

      {loading && <LoadingBar loading={loading} />}

      {!loading && (
        <div className="space-y-10">
          {/* Top 5 Products */}
          <section>
            <div className="flex items-center justify-between mb-3">
              <h2 className="flex items-center gap-2 text-sm font-semibold text-foreground">
                <Package size={15} className="text-primary" /> Top 5 Products
              </h2>
              <Link href="/dashboard/products" className="flex items-center gap-1 h-11 -my-3 pl-4 text-sm text-primary-bright hover:underline no-underline" data-testid="overview-view-all-products">
                View all <ArrowRight size={12} />
              </Link>
            </div>

            {products.length === 0 ? (
              <EmptyRow icon={<Package size={18} className="text-muted-foreground" />} text={productsFailed ? "Couldn't load products. This is a problem on our side, not an empty result." : "No products in this view yet"} />
            ) : (
              <>
                <div className="md:hidden grid grid-cols-1 gap-3">
                  {products.map((product, idx) => {
                    const rank = idx + 1;
                    const m = product.metrics;
                    return (
                      <Link
                        key={product.product_id}
                        href={productDetailPath(product.product_id)}
                        className="flex gap-4 rounded-xl border border-border bg-card p-3 no-underline active:bg-secondary/30 transition-colors"
                        data-testid={`overview-product-card-${rank}`}
                      >
                        <Thumb
                          src={`/api/thumb?product_id=${encodeURIComponent(product.product_id)}`}
                          className="w-24 h-24 flex-shrink-0 rounded-lg"
                        >
                          <span className={`absolute top-1.5 left-1.5 inline-flex items-center justify-center min-w-6 h-6 px-1.5 rounded-md text-[11px] font-mono font-bold ${
                            rank <= 3 ? 'bg-primary text-primary-foreground' : 'bg-background/80 text-foreground'}`}>
                            {rank}
                          </span>
                        </Thumb>
                        <div className="min-w-0 flex-1 flex flex-col">
                          <p className="text-sm font-medium text-foreground leading-snug line-clamp-2">{product.title}</p>
                          <div className="mt-auto pt-2">
                            {(m.estRevenue ?? 0) > 0 ? (
                              <span className="inline-flex items-center gap-1.5">
                                <ConfidenceDot hasRealDelta={m.hasRealDelta} hasRealPrice={m.hasRealPrice} errorBandPct={m.errorBandPct} />
                                <span className="font-mono text-xl font-semibold text-foreground leading-none">{!m.hasRealPrice ? '≈ ' : ''}{formatRevenue(m.estRevenue!)}</span>
                              </span>
                            ) : (
                              <span className="font-mono text-xl text-muted-foreground leading-none">—</span>
                            )}
                            <p className="text-xs text-muted-foreground font-mono mt-1.5 flex flex-wrap gap-x-3">
                              <span>{m.estPeriodUnitsSold == null ? '—' : `${m.hasRealDelta ? '' : '≈ '}${m.estPeriodUnitsSold.toLocaleString()}`} units</span>
                              <span>{(m.periodViews ?? 0) > 0 ? formatCompactNumber(m.periodViews!) : ((m.totalViews ?? 0) > 0 ? formatCompactNumber(m.totalViews!) : '--')} views</span>
                            </p>
                          </div>
                        </div>
                      </Link>
                    );
                  })}
                </div>
              <div className="hidden md:block rounded-xl border border-border bg-card overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b border-border text-[11px] text-muted-foreground">
                      <th className="text-left py-3.5 px-4 w-10">#</th>
                      <th className="text-left py-3.5 px-4 min-w-[220px]">Product</th>
                      <th className="text-right py-3.5 px-4">Revenue</th>
                      <th className="text-right py-3.5 px-4">Units</th>
                      <th className="text-right py-3.5 px-4">Views</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {products.map((product, idx) => {
                      const rank = idx + 1;
                      const m = product.metrics;
                      return (
                        <tr key={product.product_id} className="hover:bg-secondary/30 transition-colors" data-testid={`overview-product-${rank}`}>
                          <td className="py-3.5 px-4">
                            <span
                              className={`inline-flex items-center justify-center w-6 h-6 rounded text-[10px] font-mono font-bold ${
                                rank <= 3 ? 'bg-primary text-primary-foreground' : 'bg-muted text-muted-foreground'}`}
                            >
                              {rank}
                            </span>
                          </td>
                          <td className="py-3.5 px-4">
                            <div className="flex items-center gap-3">
                              {/* Proxied, same reason as the products table. */}
                              <Thumb
                                src={`/api/thumb?product_id=${encodeURIComponent(product.product_id)}`}
                                className="w-14 h-14 rounded-lg flex-shrink-0"
                              />
                              <div className="min-w-0">
                                <p className="text-xs font-medium text-foreground line-clamp-2 leading-snug">{product.title}</p>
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
                          <td className="py-3.5 px-4 text-right">
                            {(m.estRevenue ?? 0) > 0 ? (
                              // Same confidence marker as the products table, so
                              // a number does not look more solid here than it
                              // does there.
                              <span className="inline-flex items-center justify-end gap-1.5">
                                <ConfidenceDot hasRealDelta={m.hasRealDelta} hasRealPrice={m.hasRealPrice} errorBandPct={m.errorBandPct} />
                                <span className="font-mono text-xs font-semibold text-primary">{!m.hasRealPrice ? '≈ ' : ''}{formatRevenue(m.estRevenue!)}</span>
                              </span>
                            ) : (
                              <span className="text-muted-foreground text-xs">—</span>
                            )}
                          </td>
                          <td className="py-3.5 px-4 text-right">
                            <span className="font-mono text-xs text-foreground">{m.estPeriodUnitsSold == null ? '—' : `${m.hasRealDelta ? '' : '≈ '}${m.estPeriodUnitsSold.toLocaleString()}`}</span>
                          </td>
                          <td className="py-3.5 px-4 text-right">
                            <span className="font-mono text-xs text-foreground">
                              {(m.periodViews ?? 0) > 0 ? formatCompactNumber(m.periodViews!) : ((m.totalViews ?? 0) > 0 ? formatCompactNumber(m.totalViews!) : '--')}
                            </span>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              </>
            )}
          </section>

          {/* Top 5 Videos */}
          <section>
            <div className="flex items-center justify-between mb-3">
              <h2 className="flex items-center gap-2 text-sm font-semibold text-foreground">
                <Play size={15} className="text-primary" /> Top 5 Videos
              </h2>
              <Link href="/dashboard" className="flex items-center gap-1 h-11 -my-3 pl-4 text-sm text-primary-bright hover:underline no-underline" data-testid="overview-view-all-videos">
                View all <ArrowRight size={12} />
              </Link>
            </div>

            {videos.length === 0 ? (
              <EmptyRow icon={<Eye size={18} className="text-muted-foreground" />} text={videosFailed ? "Couldn't load videos. This is a problem on our side, not an empty result." : "No videos in this view yet"} />
            ) : (
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
                {videos.map((video, idx) => {
                  const rank = idx + 1;
                  const postDate = extractPostDate(video.video_url);
                  const vidId = video.video_url?.match(/video\/(\d+)/)?.[1];
                  return (
                    <div key={vidId ?? `rank-${rank}`} className="rounded-lg border border-border bg-card overflow-hidden" data-testid={`overview-video-${rank}`}>
                      <Thumb ratio="portrait" src={vidId ? `/api/thumb?vid=${vidId}` : video.cover_image_url}>
                        <span className="absolute top-2 left-2 px-2 py-0.5 rounded-md font-mono text-[11px] font-bold bg-primary text-primary-foreground">{rank}</span>
                        <div className="absolute bottom-2 left-2 flex items-center gap-1 px-2 py-1 rounded-md bg-black/70">
                          <Eye size={12} className="text-white/80" />
                          <span className="text-xs font-mono font-medium text-white">{formatViews(video.view_count || 0)}</span>
                        </div>
                        {video.video_url && (
                          <a
                            href={isPaid ? video.video_url : undefined}
                            onClick={e => { if (!isPaid) { e.preventDefault(); showPaywall('video_detail'); } }}
                            target="_blank" rel="noopener noreferrer"
                            aria-label="Open on TikTok"
                            className="absolute bottom-0 right-0 h-11 w-11 flex items-center justify-center cursor-pointer"
                          >
                            <span className="h-8 w-8 rounded-full flex items-center justify-center bg-black/55">
                              <ExternalLink size={14} className="text-white" />
                            </span>
                          </a>
                        )}
                      </Thumb>
                      <div className="p-3">
                        <div className="flex items-center gap-2 mb-1.5">
                          {video.creator_key ? (
                            /* Proxied: the payload's author_avatar_url is a signed
                               CDN link that 403s within a day — 20 of 20 measured
                               dead. A stored avatar always renders. */
                            <img src={`/api/avatar?key=${encodeURIComponent(video.creator_key)}`} alt="" loading="lazy" className="w-6 h-6 rounded-full object-cover flex-shrink-0 bg-muted" />
                          ) : (
                            <div className="w-6 h-6 rounded-full bg-muted flex-shrink-0" />
                          )}
                          <span className="text-xs font-medium text-foreground truncate">{video.author_name || 'Unknown'}</span>
                        </div>
                        {video.product && (
                          <p className="text-xs text-muted-foreground line-clamp-1">{video.product.title}</p>
                        )}
                        <span className="text-[11px] text-muted-foreground font-mono">
                          {postDate ? timeAgo(postDate.toISOString()) : timeAgo(video.created_at)}
                        </span>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        </div>
      )}
    </div>
  );
}
