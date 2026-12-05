import { formatPrice } from '@/lib/format';
import { useState } from 'react';
import { Link } from 'wouter';
import { Eye, ExternalLink, Flame, Lock } from 'lucide-react';
import { Sheet, SheetContent, SheetTitle, SheetDescription } from '@/components/ui/sheet';
import { Thumb, Face } from '@/components/Thumb';
import { SaveButton } from '@/components/SaveButton';
import { productDetailPath } from '@/components/ProductSearch';
import { formatViews, timeAgo, extractPostDate, type VideoWithProduct } from '@/lib/supabase';
import { videoKey } from '@/lib/video-key';
import { useIsMobile } from '@/hooks/use-mobile';

function postedLabel(video: VideoWithProduct): string {
  const d = extractPostDate(video.video_url);
  return d ? timeAgo(d.toISOString()) : timeAgo(video.created_at);
}

function coverSrc(video: VideoWithProduct): string | null {
  const id = video.video_url?.match(/video\/(\d+)/)?.[1];
  return id ? `/api/thumb?vid=${id}` : video.cover_image_url || null;
}

/**
 * A TikTok-style tile: a tall 9:16 cover with the numbers laid over it. Views
 * and views-per-day sit on the image where the eye already is; the creator is
 * on the bottom edge. Tapping opens the detail sheet. "N/day" appears only when
 * the payload carries it, so an older cached payload never shows a made-up rate.
 */
export function VideoCard({
  video,
  rank,
  saved,
  onToggleSave,
  onOpen,
  priority = false,
}: {
  video: VideoWithProduct;
  rank?: number;
  saved: boolean;
  onToggleSave: () => void;
  onOpen: () => void;
  priority?: boolean;
}) {
  const vKey = videoKey(video);
  const perDay = typeof video.views_per_day === 'number' ? video.views_per_day : null;
  return (
    <div className="group relative min-w-0" data-testid={`video-card-${vKey}`}>
      <Thumb
        ratio="portrait"
        src={coverSrc(video)}
        priority={priority}
        className="w-full rounded-2xl shadow-soft ring-1 ring-black/5 dark:ring-white/5 transition-transform duration-500 ease-spring group-hover:scale-[1.015]"
      >
        {/* The whole cover is the tap target. */}
        <button
          type="button"
          onClick={onOpen}
          aria-label={`Open video by ${video.author_name || 'creator'}`}
          className="absolute inset-0 z-[1] cursor-pointer"
          data-testid={`open-video-${vKey}`}
        />
        <div className="pointer-events-none absolute inset-x-0 bottom-0 z-[2] h-3/5 bg-gradient-to-t from-scrim/85 via-scrim/35 to-transparent" aria-hidden="true" />
        {rank != null && (
          <span
            className={`pointer-events-none absolute left-2.5 top-2.5 z-[2] inline-flex h-7 min-w-7 items-center justify-center rounded-full px-2 font-mono text-[12px] font-bold ${
              rank <= 3 ? 'bg-primary text-primary-foreground shadow-soft' : 'bg-scrim/55 text-on-media backdrop-blur-md'
            }`}
          >
            {rank}
          </span>
        )}
        <div className="pointer-events-none absolute inset-x-3 bottom-3 z-[2] text-on-media">
          <p className="flex items-center gap-1.5 font-mono text-[22px] font-bold leading-none tracking-tight drop-shadow">
            <Eye size={16} className="opacity-90" />
            {formatViews(video.view_count || 0)}
          </p>
          {perDay != null && (
            <p className="mt-1.5 flex items-center gap-1 font-mono text-[12px] font-medium opacity-90" title="Ranked by views per day since posting">
              <Flame size={12} /> {formatViews(perDay)}/day
            </p>
          )}
          <div className="mt-2.5 flex min-w-0 items-center gap-2">
            {video.creator_key ? (
              <Face src={`/api/avatar?key=${encodeURIComponent(video.creator_key)}`} name={video.author_name} className="h-6 w-6" />
            ) : (
              <span className="h-6 w-6 flex-shrink-0 rounded-full bg-on-media/25" />
            )}
            <span className="min-w-0 truncate text-[12px] font-medium">{video.author_name || 'Unknown creator'}</span>
          </div>
        </div>
      </Thumb>
      <div className="absolute right-0 top-0 z-[3]">
        <SaveButton saved={saved} onToggle={onToggleSave} overlay label="video" />
      </div>
    </div>
  );
}

export function VideoCardSkeleton() {
  return <div className="aspect-[9/16] w-full rounded-2xl bg-muted shimmer" aria-hidden="true" />;
}

/**
 * Tap-through for a video. A bottom sheet on a phone, a side panel on desktop.
 * Everything in it is already in the row: nothing is fetched on open.
 */
export function VideoDetailSheet({
  video,
  onClose,
  saved,
  onToggleSave,
  isPaid,
  onLocked,
}: {
  video: VideoWithProduct | null;
  onClose: () => void;
  saved: boolean;
  onToggleSave: () => void;
  isPaid: boolean;
  onLocked: () => void;
}) {
  const mobile = useIsMobile();
  const [lastVideo, setLastVideo] = useState<VideoWithProduct | null>(null);
  // Keep the content mounted through the close animation.
  const v = video ?? lastVideo;
  if (video && video !== lastVideo) setLastVideo(video);
  const perDay = v && typeof v.views_per_day === 'number' ? v.views_per_day : null;

  return (
    <Sheet open={!!video} onOpenChange={o => { if (!o) onClose(); }}>
      <SheetContent
        side={mobile ? 'bottom' : 'right'}
        className={mobile ? 'rounded-t-3xl p-0 max-h-[92dvh]' : 'w-[440px] max-w-[440px] sm:max-w-[440px] p-0 overflow-y-auto'}
        data-testid="video-sheet"
      >
        <SheetTitle className="sr-only">Video details</SheetTitle>
        <SheetDescription className="sr-only">Views, creator and product for this video</SheetDescription>
        {v && (
          <div className="pb-[calc(1.5rem+env(safe-area-inset-bottom))]">
            <div className="relative mx-auto mt-4 w-[58%] max-w-[260px] md:mt-12">
              <Thumb ratio="portrait" src={coverSrc(v)} className="w-full rounded-2xl shadow-float" priority />
            </div>
            <div className="px-6 pt-5">
              <div className="flex items-center gap-3">
                {v.creator_key ? (
                  <Link href={`/dashboard/creator/${encodeURIComponent(v.creator_key)}`} onClick={onClose} className="flex min-w-0 flex-1 items-center gap-3 no-underline">
                    <Face src={`/api/avatar?key=${encodeURIComponent(v.creator_key)}`} name={v.author_name} className="h-11 w-11" />
                    <span className="min-w-0">
                      <span className="block truncate text-[15px] font-semibold text-foreground">{v.author_name || 'Unknown creator'}</span>
                      <span className="block text-xs text-muted-foreground">Posted {postedLabel(v)}</span>
                    </span>
                  </Link>
                ) : (
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[15px] font-semibold text-foreground">{v.author_name || 'Unknown creator'}</span>
                    <span className="block text-xs text-muted-foreground">Posted {postedLabel(v)}</span>
                  </span>
                )}
                <SaveButton saved={saved} onToggle={onToggleSave} label="video" />
              </div>

              <div className="mt-5 grid grid-cols-2 gap-3">
                <div className="rounded-2xl bg-secondary px-4 py-3">
                  <p className="text-[11px] font-medium text-muted-foreground">Views</p>
                  <p className="num-xl mt-1 !text-[28px]">{formatViews(v.view_count || 0)}</p>
                </div>
                <div className="rounded-2xl bg-secondary px-4 py-3">
                  <p className="text-[11px] font-medium text-muted-foreground">Views per day</p>
                  {perDay != null ? (
                    <p className="num-xl mt-1 !text-[28px]">{formatViews(perDay)}</p>
                  ) : (
                    <p className="mt-2 text-sm text-muted-foreground">Not in this payload yet</p>
                  )}
                </div>
              </div>

              {v.product && (
                <Link
                  href={productDetailPath(v.product.product_id)}
                  onClick={onClose}
                  className="mt-4 flex items-center gap-3 rounded-2xl border border-card-border bg-card p-3 no-underline shadow-soft"
                  data-testid="video-sheet-product"
                >
                  <Thumb src={`/api/thumb?product_id=${encodeURIComponent(v.product.product_id)}`} className="h-16 w-16 flex-shrink-0 rounded-xl" />
                  <span className="min-w-0 flex-1">
                    <span className="line-clamp-2 text-[13px] font-medium leading-snug text-foreground">{v.product.title}</span>
                    <span className="mt-1 block font-mono text-xs text-muted-foreground">
                      {v.product.sale_price > 0 ? `${formatPrice(v.product.sale_price)} · ` : ''}
                      {(v.product.sold_count || 0).toLocaleString()} sold
                    </span>
                  </span>
                </Link>
              )}

              {v.video_url && (
                <a
                  href={isPaid ? v.video_url : undefined}
                  onClick={e => { if (!isPaid) { e.preventDefault(); onLocked(); } }}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="mt-5 flex h-12 w-full items-center justify-center gap-2 rounded-full bg-primary text-[15px] font-semibold text-primary-foreground no-underline shadow-soft transition-transform duration-200 ease-spring active:scale-[0.98]"
                  data-testid="video-sheet-open"
                >
                  {isPaid ? <ExternalLink size={16} /> : <Lock size={15} />}
                  Open on TikTok
                </a>
              )}
              {!isPaid && <p className="mt-2 text-center text-xs text-muted-foreground">Links to the original video are part of Pro.</p>}
            </div>
          </div>
        )}
      </SheetContent>
    </Sheet>
  );
}
