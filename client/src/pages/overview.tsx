import { useState, useEffect } from 'react';
import { Link } from 'wouter';
import {
  TIMEFRAMES,
  fetchTopVideos,
  authHeader,
  type VideoWithProduct,
  type Product,
} from '@/lib/supabase';
import { type ProductEstimates } from '@/lib/estimates';
import { useSubscription } from '@/hooks/use-subscription';
import { useBookmarks } from '@/lib/bookmarks';
import { videoKey } from '@/lib/video-key';
import { ArrowRight, ShoppingBag, Play } from 'lucide-react';
import { ProductCard, ProductCardSkeleton, type CardWindow } from '@/components/ProductCard';
import { VideoCard, VideoCardSkeleton, VideoDetailSheet } from '@/components/VideoCard';
import { EmptyState } from '@/components/EmptyState';
import { PageHeader } from '@/components/PageHeader';
import { Reveal } from '@/components/Reveal';

interface EnrichedProduct extends Product {
  metrics: ProductEstimates;
  topVideos: { video_url: string; view_count: number; cover_image_url: string }[];
  windows?: Record<string, CardWindow | null>;
  opportunity?: boolean;
}

const OVERVIEW_ROWS = 5;

async function fetchTop5Products(niche: string, days: number): Promise<EnrichedProduct[]> {
  const params = new URLSearchParams({
    niche, days: String(days), page: '1', limit: '5', sort: 'estRevenue', dir: 'desc',
  });
  const res = await fetch(`/api/top-products?${params}`, { headers: await authHeader() });
  if (!res.ok) throw new Error('Failed to fetch products');
  const data = await res.json();
  // Free callers are served 10 rows whatever limit is asked; the section is
  // titled Top 5, so show 5.
  return (data.products || []).slice(0, OVERVIEW_ROWS);
}

function SectionHead({ icon, title, to, testId }: { icon: React.ReactNode; title: string; to: string; testId: string }) {
  return (
    <div className="mb-4 flex items-center justify-between">
      <h2 className="flex items-center gap-2.5 text-xl font-semibold tracking-tight text-foreground">
        <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-primary/12 text-primary-bright">{icon}</span>
        {title}
      </h2>
      <Link href={to} className="-my-3 flex h-11 items-center gap-1 pl-4 text-sm font-medium text-primary-bright no-underline hover:underline" data-testid={testId}>
        View all <ArrowRight size={14} />
      </Link>
    </div>
  );
}

export default function OverviewPage() {
  const { isPaid, showPaywall } = useSubscription();
  const { isProductBookmarked, toggleProductBookmark, isVideoBookmarked, toggleVideoBookmark } = useBookmarks();
  const [openVideo, setOpenVideo] = useState<VideoWithProduct | null>(null);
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
      fetchTopVideos('all', timeframe.days, 1, OVERVIEW_ROWS).then(r => ({ ok: true, rows: r.videos.slice(0, OVERVIEW_ROWS) })).catch(() => ({ ok: false, rows: [] as VideoWithProduct[] })),
    ]).then(([p, v]) => {
      if (!cancelled) {
        setProducts(p.rows); setProductsFailed(!p.ok);
        setVideos(v.rows); setVideosFailed(!v.ok);
        setLoading(false);
      }
    });
    return () => { cancelled = true; };
  }, [timeframe.days]);

  // A rail: one scrolling row on a phone, a grid from md. Cards keep a fixed
  // width in the rail so the next one peeks in from the edge.
  const RAIL = 'scroll-row -mx-5 px-5 md:mx-0 md:px-0 md:grid md:grid-cols-5 md:gap-4 md:overflow-visible';

  return (
    <div className="px-5 pb-10 pt-5 md:px-8 md:pt-8 max-w-[1500px] mx-auto" data-testid="overview-page">
      <PageHeader
        title="Overview"
        subtitle={<>Your top performers at a glance, for the last {timeframe.label.toLowerCase()}: the 5 highest-revenue products and the 5 videos gaining the most views per day.</>}
      />

      <div className="space-y-12">
        <section>
          <SectionHead icon={<ShoppingBag size={16} />} title="Top 5 products" to="/dashboard/products" testId="overview-view-all-products" />
          {loading ? (
            <div className={RAIL} role="status" aria-label="Loading products">
              {Array.from({ length: 5 }, (_, i) => <div key={i} className="w-[44vw] max-w-[220px] md:w-auto md:max-w-none"><ProductCardSkeleton /></div>)}
            </div>
          ) : products.length === 0 ? (
            <EmptyState icon={ShoppingBag} title={productsFailed ? "Couldn't load products" : 'No products in this view yet'}>
              {productsFailed ? 'This is a problem on our side, not an empty catalogue. Try again in a moment.' : 'Nothing has been ranked for this window yet.'}
            </EmptyState>
          ) : (
            <div className={RAIL}>
              {products.map((product, idx) => (
                <Reveal key={product.product_id} delay={idx * 0.04} className="w-[44vw] max-w-[220px] md:w-auto md:max-w-none">
                  <ProductCard
                    product={product}
                    rank={idx + 1}
                    saved={isProductBookmarked(product.product_id)}
                    onToggleSave={() => toggleProductBookmark(product)}
                    isPaid={isPaid}
                    trendRange={30}
                    onLockedGrowth={() => showPaywall('trends')}
                    priority={idx < 3}
                    days={timeframe.days}
                  />
                </Reveal>
              ))}
            </div>
          )}
        </section>

        <section>
          <SectionHead icon={<Play size={16} />} title="Top 5 videos by views per day" to="/dashboard/videos" testId="overview-view-all-videos" />
          {loading ? (
            <div className={RAIL} role="status" aria-label="Loading videos">
              {Array.from({ length: 5 }, (_, i) => <div key={i} className="w-[44vw] max-w-[220px] md:w-auto md:max-w-none"><VideoCardSkeleton /></div>)}
            </div>
          ) : videos.length === 0 ? (
            <EmptyState icon={Play} title={videosFailed ? "Couldn't load videos" : 'No videos in this view yet'}>
              {videosFailed ? 'This is a problem on our side, not an empty catalogue. Try again in a moment.' : 'Nothing has been ranked for this window yet.'}
            </EmptyState>
          ) : (
            <div className={RAIL}>
              {videos.map((video, idx) => (
                <Reveal key={videoKey(video)} delay={idx * 0.04} className="w-[44vw] max-w-[220px] md:w-auto md:max-w-none">
                  <VideoCard
                    video={video}
                    rank={idx + 1}
                    saved={isVideoBookmarked(video)}
                    onToggleSave={() => toggleVideoBookmark(video)}
                    onOpen={() => setOpenVideo(video)}
                  />
                </Reveal>
              ))}
            </div>
          )}
        </section>
      </div>

      <VideoDetailSheet
        video={openVideo}
        onClose={() => setOpenVideo(null)}
        saved={openVideo ? isVideoBookmarked(openVideo) : false}
        onToggleSave={() => openVideo && toggleVideoBookmark(openVideo)}
        isPaid={isPaid}
        onLocked={() => showPaywall('video_detail')}
      />
    </div>
  );
}
