import { useState } from 'react';
import { useBookmarks } from '@/lib/bookmarks';
import { formatViews, timeAgo } from '@/lib/supabase';
import { videoKey } from '@/lib/video-key';
import { Bookmark, Eye, ExternalLink, Trash2 } from 'lucide-react';
import { Thumb } from '@/components/Thumb';
import { Segmented } from '@/components/FilterSheet';

export default function SavedPage() {
  const [tab, setTab] = useState<'videos' | 'products'>('videos');
  const {
    savedVideos,
    savedProducts,
    toggleVideoBookmark,
    toggleProductBookmark,
  } = useBookmarks();

  return (
    <div className="p-5 md:p-8" data-testid="saved-page">
      <div className="mb-6">
        <h1 className="text-xl font-semibold text-foreground mb-1">Saved</h1>
        <p className="text-sm text-muted-foreground">
          Your bookmarked videos and products
        </p>
      </div>

      {/* Tabs */}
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

      {/* Videos Tab */}
      {tab === 'videos' && (
        <>
          {savedVideos.length === 0 ? (
            <div className="text-center py-20">
              <Bookmark size={32} className="mx-auto text-muted-foreground/30 mb-3" />
              <p className="text-sm text-muted-foreground">No saved videos yet.</p>
              <p className="text-xs text-muted-foreground/70 mt-1">
                Bookmark videos from the Videos page to see them here.
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 2xl:grid-cols-5 gap-3 md:gap-4">
              {savedVideos.map(video => {
                const vKey = videoKey(video);
                // The saved cover_image_url is a signed CDN link that 403s
                // within a day, so a video saved yesterday showed a broken
                // image. /api/thumb serves stored bytes by video id, the same
                // way the Videos page does.
                const tiktokId = /^\d+$/.test(vKey) ? vKey : null;
                return (
                <div
                  key={vKey}
                  className="rounded-xl border border-border bg-card overflow-hidden min-w-0"
                  data-testid={`saved-video-${vKey}`}
                >
                  <Thumb
                    ratio="portrait"
                    src={tiktokId ? `/api/thumb?vid=${tiktokId}` : video.cover_image_url}
                    fallbackSrc={video.cover_image_url}
                  >
                    <div className="absolute bottom-2 left-2 flex items-center gap-1 px-2 py-1 rounded-md bg-black/70">
                      <Eye size={12} className="text-white/80" />
                      <span className="text-xs font-mono font-medium text-white">
                        {formatViews(video.view_count || 0)}
                      </span>
                    </div>
                    <button
                      onClick={() => toggleVideoBookmark(video)}
                      aria-label="Remove saved video"
                      className="absolute top-0 right-0 h-11 w-11 flex items-center justify-center"
                      data-testid={`remove-video-${vKey}`}
                    >
                      <span className="h-8 w-8 rounded-full flex items-center justify-center bg-black/55">
                        <Trash2 size={14} className="text-white" />
                      </span>
                    </button>
                  </Thumb>
                  <div className="p-3">
                    <div className="flex items-center gap-2">
                      {video.creator_key ? (
                        <img
                          src={`/api/avatar?key=${encodeURIComponent(video.creator_key)}`}
                          alt=""
                          loading="lazy"
                          className="w-6 h-6 rounded-full object-cover bg-muted flex-shrink-0"
                        />
                      ) : (
                        <div className="w-6 h-6 rounded-full bg-muted flex-shrink-0" />
                      )}
                      <span className="text-xs font-medium text-foreground truncate min-w-0">
                        {video.author_name || 'Unknown'}
                      </span>
                    </div>
                    {video.product && (
                      <p className="text-xs text-muted-foreground line-clamp-2 leading-snug mt-2">
                        {video.product.title}
                      </p>
                    )}
                    <p className="text-[11px] text-muted-foreground font-mono mt-1.5">{timeAgo(video.created_at)}</p>
                  </div>
                </div>
                );
              })}
            </div>
          )}
        </>
      )}

      {/* Products Tab */}
      {tab === 'products' && (
        <>
          {savedProducts.length === 0 ? (
            <div className="text-center py-20">
              <Bookmark size={32} className="mx-auto text-muted-foreground/30 mb-3" />
              <p className="text-sm text-muted-foreground">No saved products yet.</p>
              <p className="text-xs text-muted-foreground/70 mt-1">
                Bookmark products from the Products page to see them here.
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
              {savedProducts.map(product => (
                <div
                  key={product.product_id}
                  className="flex items-center gap-4 p-3 rounded-xl border border-border bg-card"
                  data-testid={`saved-product-${product.product_id}`}
                >
                  {/* Proxied: a bookmark can outlive the signed CDN URL that
                      was captured with it by months. */}
                  <Thumb
                    src={`/api/thumb?product_id=${encodeURIComponent(product.product_id)}`}
                    className="w-20 h-20 rounded-lg flex-shrink-0"
                  />
                  <div className="flex-1 min-w-0">
                    <p className="text-sm font-medium text-foreground line-clamp-2 leading-snug">
                      {product.title}
                    </p>
                    <div className="flex items-center gap-3 mt-1.5">
                      <span className="text-sm font-mono font-semibold text-foreground">
                        {product.sale_price > 0 ? `$${product.sale_price.toFixed(2)}` : '—'}
                      </span>
                      <span className="text-xs font-mono text-muted-foreground">
                        {product.sold_count > 0 ? `${product.sold_count.toLocaleString()} sold` : '— sold'}
                      </span>
                    </div>
                  </div>
                  <div className="flex flex-col md:flex-row flex-shrink-0">
                    {product.product_url && (
                      <a
                        href={product.product_url}
                        target="_blank"
                        rel="noopener noreferrer"
                        aria-label="Open on TikTok Shop"
                        className="w-11 h-11 md:w-9 md:h-9 rounded-lg flex items-center justify-center hover:bg-secondary transition-colors"
                      >
                        <ExternalLink size={16} className="text-muted-foreground" />
                      </a>
                    )}
                    <button
                      onClick={() => toggleProductBookmark(product)}
                      aria-label="Remove from saved"
                      className="w-11 h-11 md:w-9 md:h-9 rounded-lg flex items-center justify-center hover:bg-secondary transition-colors"
                      data-testid={`remove-product-${product.product_id}`}
                    >
                      <Trash2 size={16} className="text-muted-foreground" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </>
      )}
    </div>
  );
}
