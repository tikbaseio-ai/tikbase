import { formatPrice } from '@/lib/format';
import { useState } from 'react';
import { Link } from 'wouter';
import { Bookmark } from 'lucide-react';
import { useBookmarks } from '@/lib/bookmarks';
import { useSubscription } from '@/hooks/use-subscription';
import { videoKey } from '@/lib/video-key';
import type { VideoWithProduct } from '@/lib/supabase';
import { Thumb } from '@/components/Thumb';
import { Segmented } from '@/components/FilterSheet';
import { VideoCard, VideoDetailSheet } from '@/components/VideoCard';
import { SaveButton } from '@/components/SaveButton';
import { NA } from '@/components/NA';
import { EmptyState } from '@/components/EmptyState';
import { PageHeader } from '@/components/PageHeader';
import { productDetailPath } from '@/components/ProductSearch';
import { formatCompactNumber } from '@/lib/estimates';

export default function SavedPage() {
  const [tab, setTab] = useState<'videos' | 'products'>('videos');
  const [openVideo, setOpenVideo] = useState<VideoWithProduct | null>(null);
  const { isPaid, showPaywall } = useSubscription();
  const {
    savedVideos,
    savedProducts,
    isVideoBookmarked,
    toggleVideoBookmark,
    toggleProductBookmark,
  } = useBookmarks();

  return (
    <div className="px-5 pb-10 pt-5 md:px-8 md:pt-8 max-w-[1500px] mx-auto" data-testid="saved-page">
      <PageHeader title="Saved" subtitle="Your shortlist of videos and products, kept on this device." />

      <div className="mb-6 max-w-full">
        <Segmented<'videos' | 'products'>
          ariaLabel="Saved items"
          value={tab}
          onChange={setTab}
          options={[
            { value: 'videos', label: `Videos (${savedVideos.length})`, testId: 'tab-videos' },
            { value: 'products', label: `Products (${savedProducts.length})`, testId: 'tab-products' },
          ]}
        />
      </div>

      {tab === 'videos' && (
        savedVideos.length === 0 ? (
          <EmptyState icon={Bookmark} title="No saved videos yet">
            Tap the bookmark on any video and it will wait for you here.
          </EmptyState>
        ) : (
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 sm:gap-4 lg:grid-cols-4 2xl:grid-cols-6">
            {savedVideos.map(video => (
              <VideoCard
                key={videoKey(video)}
                video={video}
                saved
                onToggleSave={() => toggleVideoBookmark(video)}
                onOpen={() => setOpenVideo(video)}
              />
            ))}
          </div>
        )
      )}

      {tab === 'products' && (
        savedProducts.length === 0 ? (
          <EmptyState icon={Bookmark} title="No saved products yet">
            Tap the bookmark on any product and it will wait for you here.
          </EmptyState>
        ) : (
          <div className="grid grid-cols-2 gap-x-3 gap-y-7 sm:gap-x-4 md:grid-cols-3 xl:grid-cols-4 2xl:grid-cols-5">
            {savedProducts.map(product => (
              <article key={product.product_id} className="group relative flex flex-col" data-testid={`saved-product-${product.product_id}`}>
                <Thumb
                  src={`/api/thumb?product_id=${encodeURIComponent(product.product_id)}`}
                  className="w-full rounded-2xl shadow-soft ring-1 ring-black/5 dark:ring-white/5 transition-transform duration-500 ease-spring group-hover:scale-[1.015]"
                />
                <div className="absolute right-0 top-0">
                  <SaveButton saved onToggle={() => toggleProductBookmark(product)} overlay />
                </div>
                <Link
                  href={productDetailPath(product.product_id)}
                  className="mt-3 line-clamp-2 min-h-[2.5rem] px-0.5 text-[14px] font-medium leading-5 text-foreground no-underline after:absolute after:inset-0 after:content-[''] after:rounded-2xl"
                >
                  {product.title}
                </Link>
                <div className="mt-1.5 flex items-center justify-between gap-2 px-0.5">
                  {product.sale_price > 0 ? (
                    <span className="font-mono text-[17px] font-semibold tracking-tight">{formatPrice(product.sale_price)}</span>
                  ) : (
                    <NA reason="TikTok has not reported a price for this product" />
                  )}
                  <span className="font-mono text-xs text-muted-foreground">
                    {product.sold_count > 0 ? `${formatCompactNumber(product.sold_count)} sold lifetime` : ''}
                  </span>
                </div>
              </article>
            ))}
          </div>
        )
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
