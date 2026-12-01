import { useState, useEffect } from 'react';
import {
  NICHES,
  TIMEFRAMES,
  fetchTopVideos,
  formatViews,
  timeAgo,
  extractPostDate,
  type VideoWithProduct,
} from '@/lib/supabase';
import { useBookmarks } from '@/lib/bookmarks';
import { videoKey } from '@/lib/video-key';
import { useSubscription } from '@/hooks/use-subscription';
import { Bookmark, ExternalLink, Eye } from 'lucide-react';
import { Thumb } from '@/components/Thumb';
import { Pager } from '@/components/Pager';
import { UpgradeCard } from '@/components/UpgradeCard';
import { FilterSheet, FilterField, Segmented, selectClass } from '@/components/FilterSheet';
import { LoadingBar } from '@/components/LoadingBar';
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

  return (
    <div className="p-5 md:p-8" data-testid="videos-page">
      {/* First-run "how it works" strip (dismissible) */}
      <OnboardingBanner />

      {/* Header */}
      <div className="mb-5">
        <h1 className="text-xl font-semibold text-foreground mb-1">Top Videos</h1>
        <p className="text-sm text-muted-foreground flex items-center gap-1.5">
          Trending TikTok Shop videos ranked by views
          <InfoTip size={14}>
            The most-viewed TikTok videos selling a product, within your chosen
            niche and timeframe. Use the filters to narrow by category and
            recency; bookmark any video to save it.
          </InfoTip>
        </p>
      </div>

      <FilterSheet summary={filterSummary}>
        <FilterField label="Category">
          <select
            value={niche}
            aria-label="Category"
            onChange={e => {
              if (!isPaid && e.target.value !== 'all') {
                e.target.value = 'all';
                showPaywall('category_filter');
                return;
              }
              setNiche(e.target.value);
            }}
            className={selectClass}
            data-testid="niche-filter"
          >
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

      <p className="text-xs text-muted-foreground font-mono mb-4">
        {loading ? '...' : `${total.toLocaleString()} videos`}
      </p>

      {loading && <LoadingBar loading={loading} />}

      {/* Video grid */}
      {!loading && failed && <LoadFailed what="videos" onRetry={() => setAttempt(a => a + 1)} />}

      {!loading && !failed && videos.length === 0 && (
        <div className="flex flex-col items-center text-center py-20 px-6">
          <div className="w-11 h-11 rounded-full bg-secondary/60 flex items-center justify-center mb-3">
            <Eye size={20} className="text-muted-foreground" />
          </div>
          <p className="text-sm font-medium text-foreground mb-1">
            No videos for {nicheLabel} in this timeframe
          </p>
          <p className="text-xs text-muted-foreground max-w-xs">
            Nothing matched this niche and recency window. Try a longer timeframe
            or switch the niche to <span className="text-foreground">All</span> to see
            everything trending.
          </p>
        </div>
      )}

      {!loading && videos.length > 0 && (
        <>
          {/* Two across on a phone: a 9:16 cover at ~170px is large enough to read
              the shot, and the grid shows six videos in the first two screens
              instead of one. */}
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 2xl:grid-cols-5 gap-3 md:gap-4">
            {videos.map((video, idx) => {
              const rank = (page - 1) * limit + idx + 1;
              // video.id does not exist on these rows; it was `undefined` for
              // every card, as the React key and in each test id.
              const vKey = videoKey(video);
              const bookmarked = isVideoBookmarked(video);
              const videoId = video.video_url?.match(/video\/(\d+)/)?.[1];
              const postDate = extractPostDate(video.video_url);
              const posted = postDate ? timeAgo(postDate.toISOString()) : timeAgo(video.created_at);

              return (
                <div
                  key={vKey}
                  className="group rounded-xl border border-border bg-card overflow-hidden min-w-0"
                  data-testid={`video-card-${vKey}`}
                >
                  <Thumb
                    ratio="portrait"
                    src={videoId ? `/api/thumb?vid=${videoId}` : video.cover_image_url}
                    // On CDN failure, ask oEmbed for a fresh URL, once.
                    resolveFallback={videoId ? () =>
                      fetch(`https://www.tiktok.com/oembed?url=https://www.tiktok.com/@t/video/${videoId}`)
                        .then(r => r.json()).then(d => d.thumbnail_url || null) : undefined}
                  >
                    <span className="absolute top-2 left-2 px-2 py-0.5 rounded-md font-mono text-[11px] font-bold bg-primary text-primary-foreground">
                      {rank}
                    </span>

                    <div className="absolute bottom-2 left-2 flex items-center gap-1 px-2 py-1 rounded-md bg-black/70">
                      <Eye size={12} className="text-white/80" />
                      <span className="text-xs font-mono font-medium text-white">
                        {formatViews(video.view_count || 0)}
                      </span>
                    </div>

                    {/* The 44px hit area is the button; the 32px disc is its look. */}
                    <button
                      onClick={e => { e.stopPropagation(); toggleVideoBookmark(video); }}
                      aria-label={bookmarked ? 'Remove from saved' : 'Save video'}
                      aria-pressed={bookmarked}
                      className="absolute top-0 right-0 h-11 w-11 flex items-center justify-center"
                      data-testid={`bookmark-video-${vKey}`}
                    >
                      <span className="h-8 w-8 rounded-full flex items-center justify-center bg-black/55">
                        <Bookmark size={15} className={bookmarked ? 'text-primary fill-primary' : 'text-white'} />
                      </span>
                    </button>

                    {video.video_url && (
                      <a
                        href={isPaid ? video.video_url : undefined}
                        onClick={e => { if (!isPaid) { e.preventDefault(); showPaywall('video_detail'); } }}
                        target="_blank"
                        rel="noopener noreferrer"
                        aria-label="Open on TikTok"
                        className="absolute bottom-0 right-0 h-11 w-11 flex items-center justify-center cursor-pointer"
                        data-testid={`link-video-${vKey}`}
                      >
                        <span className="h-8 w-8 rounded-full flex items-center justify-center bg-black/55">
                          <ExternalLink size={14} className="text-white" />
                        </span>
                      </a>
                    )}
                  </Thumb>

                  <div className="p-3">
                    <div className="flex items-center gap-2">
                      {video.creator_key ? (
                        <img
                          src={`/api/avatar?key=${encodeURIComponent(video.creator_key)}`}
                          alt=""
                          loading="lazy"
                          className="w-6 h-6 rounded-full object-cover flex-shrink-0 bg-muted"
                        />
                      ) : (
                        <div className="w-6 h-6 rounded-full bg-muted flex-shrink-0" />
                      )}
                      <span className="text-xs font-medium text-foreground truncate min-w-0">
                        {video.author_name || 'Unknown'}
                      </span>
                    </div>
                    <p className="text-xs text-muted-foreground font-mono mt-1.5 truncate">
                      {/* Absent on payloads cached before the views-per-day ranking: shown only when present. */}
                      {typeof video.views_per_day === 'number' && (
                        <span title="Ranked by views per day since posting">{formatViews(video.views_per_day)}/day{' \u00b7 '}</span>
                      )}
                      {posted}
                    </p>

                    {video.product && (
                      <div className="mt-3 flex items-center gap-2.5">
                        <Thumb
                          src={video.product.image_url || video.cover_image_url}
                          fallbackSrc={video.cover_image_url}
                          className="w-11 h-11 rounded-lg flex-shrink-0"
                        />
                        <div className="min-w-0 flex-1">
                          <p className="text-xs text-foreground font-medium leading-snug line-clamp-2">
                            {video.product.title}
                          </p>
                          <p className="text-[11px] font-mono text-primary-bright mt-0.5">
                            {(video.product.sold_count || 0).toLocaleString()} sold
                          </p>
                        </div>
                      </div>
                    )}
                  </div>
                  {video.product?.product_url && (
                    <a
                      href={isPaid ? video.product.product_url : undefined}
                      onClick={e => { if (!isPaid) { e.preventDefault(); showPaywall('product_detail'); } }}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="flex items-center justify-center gap-1.5 h-11 border-t border-border text-xs font-medium text-primary-bright hover:bg-primary/5 transition-colors cursor-pointer"
                    >
                      <ExternalLink size={12} />
                      View product
                    </a>
                  )}
                </div>
              );
            })}
          </div>

          {/* Free tier sees the real top 10, then one upsell to the full list.
              Paid tier keeps normal pagination. */}
          {!isPaid ? (
            <div className="mt-8 mb-4">
              <UpgradeCard
                testId="upsell-videos"
                title={`Unlock ${Math.max(0, total - videos.length).toLocaleString()}+ more videos`}
                description="See everything trending right now, across every category and timeframe."
                onClick={() => showPaywall('top_videos')}
              />
            </div>
          ) : totalPages > 1 ? (
            <Pager page={page} totalPages={totalPages} onPage={setPage} className="mt-8 mb-4" prevTestId="page-prev" nextTestId="page-next" />
          ) : null}
        </>
      )}
    </div>
  );
}
