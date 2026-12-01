import { useEffect, useState, type ReactNode } from 'react';
import { ImageOff } from 'lucide-react';

/**
 * Fixed-ratio image box. The ratio is set on the container, not the image, so a
 * slow or failed load can never move the content below it, and a failed load
 * swaps in a quiet placeholder instead of a broken-image glyph or a hole.
 *
 * `square` for product shots (TikTok serves them 1:1, so cover does not crop),
 * `portrait` (9:16) for video covers, which is the shape TikTok serves.
 */
const RATIO = {
  square: 'aspect-square',
  portrait: 'aspect-[9/16]',
  fourFive: 'aspect-[4/5]',
} as const;

export function Thumb({
  src,
  fallbackSrc,
  resolveFallback,
  alt = '',
  ratio = 'square',
  className = '',
  imgClassName = '',
  priority = false,
  children,
}: {
  src?: string | null;
  /** Tried once if `src` fails, before the placeholder. */
  fallbackSrc?: string | null;
  /** Async last resort (a fresh URL from elsewhere). Tried once, after fallbackSrc. */
  resolveFallback?: () => Promise<string | null>;
  alt?: string;
  ratio?: keyof typeof RATIO;
  /** Sizing and radius come from the caller; the ratio does not. */
  className?: string;
  imgClassName?: string;
  /** Above-the-fold hero images skip lazy loading. */
  priority?: boolean;
  /** Overlays (rank, bookmark) sit inside the same box. */
  children?: ReactNode;
}) {
  const [current, setCurrent] = useState<string | null>(src || null);
  const [triedFallback, setTriedFallback] = useState(false);
  const [triedResolve, setTriedResolve] = useState(false);
  const [failed, setFailed] = useState(!src);

  useEffect(() => {
    setCurrent(src || null);
    setTriedFallback(false);
    setTriedResolve(false);
    setFailed(!src);
  }, [src]);

  return (
    <div className={`relative overflow-hidden bg-secondary ${RATIO[ratio]} ${className}`}>
      {!failed && current && (
        <img
          src={current}
          alt={alt}
          loading={priority ? 'eager' : 'lazy'}
          decoding="async"
          className={`absolute inset-0 h-full w-full object-cover ${imgClassName}`}
          onError={() => {
            if (fallbackSrc && !triedFallback && fallbackSrc !== current) {
              setTriedFallback(true);
              setCurrent(fallbackSrc);
            } else if (resolveFallback && !triedResolve) {
              setTriedResolve(true);
              resolveFallback().then(u => (u ? setCurrent(u) : setFailed(true)), () => setFailed(true));
            } else {
              setFailed(true);
            }
          }}
        />
      )}
      {failed && (
        <div
          className="absolute inset-0 flex items-center justify-center text-muted-foreground/40"
          role="img"
          aria-label="Image unavailable"
          data-testid="thumb-placeholder"
        >
          <ImageOff size={20} strokeWidth={1.5} />
        </div>
      )}
      {children}
    </div>
  );
}
