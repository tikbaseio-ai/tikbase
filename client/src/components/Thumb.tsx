import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Play, ShoppingBag } from 'lucide-react';

/**
 * Fixed-ratio image box. The ratio lives on the container, never the image, so
 * a slow or failed load cannot move the content below it.
 *
 * Three states, all designed: a quiet shimmer while the bytes arrive, the image
 * fading in, and a calm placeholder (neutral surface, one faint mark) when the
 * image cannot be had. TikTok CDN urls are signed and 403 once they lapse, so
 * the placeholder is a normal state of this component, not an error screen: no
 * alt-text hole, no browser broken-image glyph.
 *
 * `square` for product shots (TikTok serves them 1:1, so cover does not crop),
 * `portrait` (9:16) for video covers.
 */
const RATIO = {
  square: 'aspect-square',
  portrait: 'aspect-[9/16]',
  fourFive: 'aspect-[4/5]',
  wide: 'aspect-[16/10]',
} as const;

// /api/thumb answers 200 with its own 200x356 SVG when it cannot resolve a
// picture, so the browser never fires onError for it. No real product or video
// cover is exactly that size, so the size is the signature, and we swap in the
// theme-aware placeholder instead of showing a dark tile in a light page.
function isServerPlaceholder(img: HTMLImageElement): boolean {
  return img.naturalWidth === 200 && img.naturalHeight === 356;
}

export function Thumb({
  src,
  fallbackSrc,
  resolveFallback,
  alt = '',
  ratio = 'square',
  className = '',
  imgClassName = '',
  priority = false,
  mark,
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
  /** Placeholder glyph. Defaults by ratio: a play mark for video, a bag for products. */
  mark?: 'bag' | 'play';
  /** Overlays (rank, bookmark) sit inside the same box. */
  children?: ReactNode;
}) {
  const [current, setCurrent] = useState<string | null>(src || null);
  const [triedFallback, setTriedFallback] = useState(false);
  const [triedResolve, setTriedResolve] = useState(false);
  const [failed, setFailed] = useState(!src);
  const [loaded, setLoaded] = useState(false);
  const ref = useRef<HTMLImageElement>(null);

  useEffect(() => {
    setCurrent(src || null);
    setTriedFallback(false);
    setTriedResolve(false);
    setFailed(!src);
    setLoaded(false);
  }, [src]);

  // An image that finished before React attached its handlers never fires
  // onLoad, so read the state it is already in.
  useEffect(() => {
    const img = ref.current;
    if (img && img.complete && img.naturalWidth > 0) handleLoad(img);
  }, [current]);

  function handleLoad(img: HTMLImageElement) {
    if (isServerPlaceholder(img)) setFailed(true);
    else setLoaded(true);
  }

  function handleError() {
    if (fallbackSrc && !triedFallback && fallbackSrc !== current) {
      setTriedFallback(true);
      setCurrent(fallbackSrc);
    } else if (resolveFallback && !triedResolve) {
      setTriedResolve(true);
      resolveFallback().then(u => (u ? setCurrent(u) : setFailed(true)), () => setFailed(true));
    } else {
      setFailed(true);
    }
  }

  const Mark = (mark ?? (ratio === 'portrait' ? 'play' : 'bag')) === 'play' ? Play : ShoppingBag;

  return (
    <div className={`relative overflow-hidden bg-muted ${RATIO[ratio]} ${className}`}>
      {!failed && current && (
        <>
          {!loaded && <div className="absolute inset-0 shimmer" aria-hidden="true" />}
          <img
            ref={ref}
            src={current}
            alt={alt}
            loading={priority ? 'eager' : 'lazy'}
            decoding="async"
            onLoad={e => handleLoad(e.currentTarget)}
            onError={handleError}
            className={`absolute inset-0 h-full w-full object-cover transition-opacity duration-500 ${loaded ? 'opacity-100' : 'opacity-0'} ${imgClassName}`}
          />
        </>
      )}
      {failed && (
        <div
          className="absolute inset-0 flex items-center justify-center bg-gradient-to-br from-secondary to-muted text-muted-foreground/45"
          role="img"
          aria-label="Image unavailable"
          data-testid="thumb-placeholder"
        >
          <Mark className="h-[22%] w-[22%] min-h-4 min-w-4 max-h-10 max-w-10" strokeWidth={1.4} />
        </div>
      )}
      {children}
    </div>
  );
}

/**
 * Round avatar with an initial when the picture is missing. The avatar proxy
 * already serves a placeholder, but a raw <img> still leaves a hole while it
 * loads or if the request fails outright.
 */
export function Face({
  src,
  name,
  className = 'h-10 w-10',
}: {
  src?: string | null;
  name?: string | null;
  className?: string;
}) {
  const [failed, setFailed] = useState(!src);
  useEffect(() => setFailed(!src), [src]);
  const initial = (name || '?').replace(/^@/, '').trim().charAt(0).toUpperCase() || '?';
  return (
    <span className={`relative inline-flex flex-shrink-0 items-center justify-center overflow-hidden rounded-full bg-secondary text-xs font-semibold text-muted-foreground ${className}`}>
      {failed ? (
        <span aria-hidden="true">{initial}</span>
      ) : (
        <img src={src!} alt="" loading="lazy" decoding="async" onError={() => setFailed(true)} className="h-full w-full object-cover" />
      )}
    </span>
  );
}
