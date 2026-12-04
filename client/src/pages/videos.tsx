import { useState, useEffect } from 'react';
import {
  NICHES,
  TIMEFRAMES,
  fetchTopVideos,
  type VideoWithProduct,
} from '@/lib/supabase';
import { useBookmarks } from '@/lib/bookmarks';
import { videoKey } from '@/lib/video-key';
import { useSubscription } from '@/hooks/use-subscription';
import { Eye } from 'lucide-react';
import { VideoCard, VideoCardSkeleton, VideoDetailSheet } from '@/components/VideoCard';
import { ChipRow } from '@/components/ChipRow';
import { EmptyState } from '@/components/EmptyState';
import { PageHeader } from '@/components/PageHeader';
import { LockedPreview } from '@/components/UpgradeCard';
import { Pager } from '@/components/Pager';
import { FilterSheet, FilterField, Segmented } from '@/components/FilterSheet';
import { LoadFailed } from '@/components/LoadFailed';
import { InfoTip } from '@/components/InfoTip';
import { OnboardingBanner } from '@/components/OnboardingBanner';

export default function VideosPage() {
  const [niche, setNiche] = useState(NICHES[0].slug);
  // Default to 2 Weeks always, upgrade to 1 Month once we confirm paid status
  const [timeframe, setTimeframe] = useState(TIMEFRAMES[1]); // "2 Weeks"
  const [videos, setVideos] = useState<VideoWithProduct[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const { isVideoBookmarked, toggleVideoBookmark } = useBookmarks();
  const [openVideo, setOpenVideo] = useState<VideoWithProduct | null>(null);
  const { isPaid, showPaywall } = useSubscription();

  const limit = 50;
  const totalPages = Math.ceil(total / limit);

  // Free users get the real top 10 on the 1 Week window (server enforces
  // all/7d/top-10; align the UI so the active pill matches what's returned).
  useEffect(() => {
    if (!isPaid) {
      const oneWeek = TIMEFRAMES.find(t => t.label === '1 Week');
      if (oneWeek) setTimeframe(oneWeek);
    }
  }, [isPaid]);

  useEffect(() => {
    setPage(1);
  }, [niche, timeframe]);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setFailed(false);
    fetchTopVideos(niche, timeframe.days, page, limit)
      .then(res => {
        if (!cancelled) {
          setVideos(res.videos);
          setTotal(res.total);
          setLoading(false);
        }
      })
      .catch(() => {
        // Not "no videos": the previous page's rows must not stay up under a
        // new filter either, so clear them and say the load failed.
        if (!cancelled) { setVideos([]); setTotal(0); setFailed(true); setLoading(false); }
      });
    return () => { cancelled = true; };
  }, [niche, timeframe, page, attempt]);

  // Pre-fetch the OTHER timeframes for snappier tab switching — but only after
  // the current view has loaded, and sequentially, so we don't fire 5 heavy
  // uncached computations at once and starve the foreground request. Disabled
  // while the current view is still loading.
  //
  // Pro only. The server pins a free caller to one window whatever is asked
  // for, so for them this was five more requests for the same ten rows on
  // every visit — read volume on a project that has already hit its cap once.
  useEffect(() => {
    if (loading || !isPaid) return;
    let cancelled = false;
    const others = TIMEFRAMES.filter(t => t.days !== timeframe.days);
    (async () => {
      for (const t of others) {
        if (cancelled) return;
        await fetchTopVideos(niche, t.days, 1, limit).catch(() => {});
      }
    })();
    return () => { cancelled = true; };
  }, [niche, loading, isPaid]);

  const nicheLabel = NICHES.find(n => n.slug === niche)?.label || niche;
  const filterSummary = [nicheLabel, timeframe.label].join(' \u00b7 ');
  const GRID = 'grid grid-cols-2 gap-3 sm:grid-cols-3 sm:gap-4 lg:grid-cols-4 2xl:grid-cols-6';

  return (
    <div className="px-5 pb-10 pt-5 md:px-8 md:pt-8 max-w-[1600px] mx-auto" data-testid="videos-page">
      {/* First-run "how it works" strip (dismissible) */}
      <OnboardingBanner />

      <PageHeader
        title="Top Videos"
        subtitle={
          <span className="inline-flex items-center gap-1.5">
            TikTok Shop videos ranked by views per day, refreshed nightly
            <InfoTip size={14}>
              Ranked by views per day, for videos selling a product, within your chosen
              category and timeframe. Tap a video for the creator, the product and
              the numbers. Save any video to your shortlist.
            </InfoTip>
          </span>
        }
      />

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
      <FilterSheet summary={filterSummary}>
        <FilterField label="Timeframe">
          <Segmented<string>
            ariaLabel="Timeframe"
            value={timeframe.label}
            onChange={label => {
              const tf = TIMEFRAMES.find(t => t.label === label)!;
              if (!isPaid && tf.label !== '1 Week') { showPaywall('timeframe'); return; }
              setTimeframe(tf);
            }}
            options={TIMEFRAMES.map(tf => ({
              value: tf.label, label: tf.label, locked: !isPaid && tf.label !== '1 Week', testId: `timeframe-${tf.days}`,
            }))}
          />
        </FilterField>
      </FilterSheet>

      <p className="mb-4 font-mono text-[13px] font-semibold text-foreground">
        {loading ? '' : `${total.toLocaleString()} videos`}
      </p>

      {loading && (
        <div className={GRID} role="status" aria-label="Loading videos" data-testid="videos-skeleton">
          {Array.from({ length: 10 }, (_, i) => <VideoCardSkeleton key={i} />)}
        </div>
      )}

      {!loading && failed && <LoadFailed what="videos" onRetry={() => setAttempt(a => a + 1)} />}

      {!loading && !failed && videos.length === 0 && (
        <EmptyState icon={Eye} title={`No videos for ${nicheLabel} in this timeframe`}>
          Nothing matched this category and recency window. Try a longer timeframe or switch to All to see everything trending.
        </EmptyState>
      )}

      {!loading && videos.length > 0 && (
        <>
          {/* Two across on a phone: a 9:16 cover at ~170px is large enough to
              read the shot, and the grid shows six videos in the first two
              screens instead of one. */}
          <div className={GRID}>
            {videos.map((video, idx) => (
              <VideoCard
                key={videoKey(video)}
                video={video}
                rank={(page - 1) * limit + idx + 1}
                saved={isVideoBookmarked(video)}
                onToggleSave={() => toggleVideoBookmark(video)}
                onOpen={() => setOpenVideo(video)}
                priority={idx < 4}
              />
            ))}
          </div>

          {/* Free tier sees the real top 10, then a blurred glimpse and one
              upsell to the full list. Paid tier keeps normal pagination. */}
          {!isPaid ? (
            <div className="mt-8 mb-4">
              <LockedPreview
                testId="upsell-videos"
                minHeight={340}
                title={`Unlock ${Math.max(0, total - videos.length).toLocaleString()}+ more videos`}
                description="See everything trending right now, across every category and timeframe."
                onClick={() => showPaywall('top_videos')}
              >
                <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
                  {Array.from({ length: 4 }, (_, i) => <VideoCardSkeleton key={i} />)}
                </div>
              </LockedPreview>
            </div>
          ) : totalPages > 1 ? (
            <Pager page={page} totalPages={totalPages} onPage={setPage} className="mt-8 mb-4" prevTestId="page-prev" nextTestId="page-next" />
          ) : null}
        </>
      )}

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
