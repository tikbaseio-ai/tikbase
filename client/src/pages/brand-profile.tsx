import { useState, useEffect } from 'react';
import { useRoute, Link } from 'wouter';
import { formatViews, authHeader } from '@/lib/supabase';
import { useSubscription } from '@/hooks/use-subscription';
import { InfoTip } from '@/components/InfoTip';
import { NA } from '@/components/NA';
import { Thumb } from '@/components/Thumb';
import { Skeleton } from '@/components/ui/skeleton';
import { EmptyState } from '@/components/EmptyState';
import { formatMoney, formatPrice } from '@/lib/format';
import { productDetailPath } from '@/components/ProductSearch';
import {
  ArrowLeft, ExternalLink, Lock, Store, AlertCircle, Package, ShoppingCart, Layers,
} from 'lucide-react';
import { decodeRouteParam } from '@/lib/route-param';

interface BrandProduct {
  product_id: string;
  title: string | null;
  niche_slug: string | null;
  image_url: string;
  sale_price: number | null;
  sold_count: number;
  stock_quantity: number | null;
  gmv30d?: { estRevenue: number; hasRealDelta: boolean };
}
interface BrandData {
  brand: {
    seller_id: string;
    seller_name: string | null;
    seller_tiktok_url: string | null;
    product_count: number;
    total_sold: number;
    niches: string[];
    first_seen: string | null;
    revenue30d?: { estRevenue: number; products: number; measured: number };
  };
  products: BrandProduct[];
  productsTotal: number;
  productsPage: number;
  productsLimit: number;
  tier: 'free' | 'paid';
}

function formatDate(s: string | null): string | null {
  if (!s) return null;
  const t = Date.parse(s);
  if (Number.isNaN(t)) return null;
  return new Date(t).toISOString().slice(0, 10);
}

function StatCard({ label, icon, hint, children }: { label: string; icon: React.ReactNode; hint?: React.ReactNode; children: React.ReactNode }) {
  return (
    <div className="surface px-5 py-4">
      <div className="mb-2 flex items-center gap-1.5 text-xs font-medium text-muted-foreground">{icon}<span>{label}</span>{hint}</div>
      <div className="font-mono text-[28px] font-bold leading-none tracking-tight text-foreground">{children}</div>
    </div>
  );
}

export default function BrandProfilePage() {
  const [, params] = useRoute('/dashboard/brand/:sellerId');
  const { isPaid, showPaywall } = useSubscription();
  const [data, setData] = useState<BrandData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [notFound, setNotFound] = useState(false);
  const [page, setPage] = useState(1);

  // Encoded at the link, because the second address form is 'name:<shop>' and
  // shop names contain spaces, slashes and ampersands.
  // decodeRouteParam, not decodeURIComponent: a shop name with a % in it
  // ("100% Pure") threw here and took the whole app down with it.
  const sellerId = decodeRouteParam(params?.sellerId);

  useEffect(() => {
    if (!sellerId) return;
    let cancelled = false;
    setLoading(true);
    setError(false);
    setNotFound(false);

    (async () => {
      try {
        const res = await fetch(
          `/api/brand-profile?seller_id=${encodeURIComponent(sellerId)}&page=${page}`,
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
  }, [sellerId, page]);

  const b = data?.brand;
  const name = b?.seller_name || sellerId.replace(/^name:/, '');
  const totalPages = data
    ? Math.max(1, Math.ceil(data.productsTotal / Math.max(1, data.productsLimit)))
    : 1;

  return (
    <div className="px-5 pb-12 pt-4 md:px-8 md:pt-6 max-w-[1280px] mx-auto">
      <Link
        href="/dashboard/products"
        className="inline-flex h-11 -ml-1 items-center gap-1.5 pr-3 text-sm font-medium text-muted-foreground no-underline transition-colors hover:text-foreground"
        data-testid="brand-profile-back"
      >
        <ArrowLeft size={16} />
        Products
      </Link>

      {loading && (
        <div className="mt-2 space-y-6" role="status" aria-label="Loading brand">
          <div className="flex items-center gap-5"><Skeleton className="h-24 w-24 rounded-3xl" /><Skeleton className="h-8 w-64 rounded-full" /></div>
          <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">{Array.from({ length: 4 }, (_, i) => <Skeleton key={i} className="h-24 rounded-2xl" />)}</div>
        </div>
      )}

      {!loading && notFound && (
        <div data-testid="brand-profile-404">
          <EmptyState icon={Store} title="Brand not found"><span className="font-mono break-all">{sellerId}</span></EmptyState>
        </div>
      )}

      {!loading && error && (
        <div data-testid="brand-profile-error">
          <EmptyState icon={AlertCircle} title="Couldn't load this brand">
            This is a problem reaching our servers, not a missing brand. Try reloading.
          </EmptyState>
        </div>
      )}

      {!loading && !error && !notFound && data && b && (
        <>
          {/* Identity. Brands carry no logo in the catalogue, so the tile is a
              glyph rather than a broken image. */}
          <div className="mt-2 mb-10 flex items-center gap-5 md:gap-7">
            <div className="flex h-24 w-24 flex-shrink-0 items-center justify-center rounded-3xl bg-secondary shadow-soft md:h-32 md:w-32">
              <Store size={34} strokeWidth={1.4} className="text-muted-foreground" />
            </div>
            <div className="min-w-0 flex-1">
              <h1 className="title-lg break-words text-foreground" data-testid="brand-profile-name">{name}</h1>
              {b.seller_tiktok_url ? (
                <a
                  href={b.seller_tiktok_url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex min-h-11 items-center gap-1 text-sm text-muted-foreground no-underline hover:text-foreground md:min-h-0"
                  data-testid="brand-profile-tiktok"
                >
                  Shop on TikTok
                  <ExternalLink size={12} />
                </a>
              ) : (
                <span className="block break-all font-mono text-sm text-muted-foreground">{b.seller_id}</span>
              )}
              <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
                {formatDate(b.first_seen) && (
                  <span>First seen <span className="font-mono text-foreground">{formatDate(b.first_seen)}</span></span>
                )}
                {b.niches.length > 0 && (
                  <span className="max-w-full truncate font-mono text-foreground">
                    {b.niches.slice(0, 4).join(' \u00b7 ')}
                    {b.niches.length > 4 && ` +${b.niches.length - 4}`}
                  </span>
                )}
              </div>
            </div>
          </div>

          <div className="mb-12 grid grid-cols-2 gap-3 md:gap-4 lg:grid-cols-4">
            <StatCard label="Est. GMV 30d" icon={<Lock size={13} className={isPaid ? 'hidden' : ''} />}
              hint={
                <InfoTip size={11}>
                  Modeled from measured sales movement, not reported payouts.
                  {!isPaid && ' Available on Pro.'}
                  {b.revenue30d && (
                    <> Covers {b.revenue30d.products.toLocaleString()} of{' '}
                    {b.product_count.toLocaleString()} products
                    {b.revenue30d.measured > 0
                      ? `, ${b.revenue30d.measured.toLocaleString()} backed by a measured sales delta`
                      : '; none of them have a measured sales delta yet, so the figure is fully modeled'}
                    .</>
                  )}
                </InfoTip>
              }
            >
              {b.revenue30d && b.revenue30d.estRevenue > 0 ? formatMoney(b.revenue30d.estRevenue) : !isPaid ? (
                <button type="button" onClick={() => showPaywall('brand_profile_products')} className="inline-flex items-center gap-1.5 text-base font-semibold text-muted-foreground" aria-label="Unlock GMV">
                  <Lock size={14} /> Pro
                </button>
              ) : (
                <NA reason="No modeled figure for this shop yet" />
              )}
            </StatCard>
            <StatCard label="Products" icon={<Package size={13} />}>{b.product_count.toLocaleString()}</StatCard>
            <StatCard label="Units sold" icon={<ShoppingCart size={13} />}
              hint={
                <InfoTip size={11}>
                  Lifetime units across every product we track for this shop, as reported
                  by TikTok Shop, not a 30-day figure.
                </InfoTip>
              }
            >
              {formatViews(b.total_sold)}
            </StatCard>
            <StatCard label="Categories" icon={<Layers size={13} />}>{b.niches.length.toLocaleString()}</StatCard>
          </div>

          {/* Catalogue: pictures first */}
          <div className="mb-4 flex flex-wrap items-baseline gap-x-3">
            <h2 className="text-xl font-semibold tracking-tight text-foreground">Catalogue</h2>
            <span className="font-mono text-xs text-muted-foreground" data-testid="brand-products-total">
              {data.productsTotal.toLocaleString()} total
            </span>
          </div>
          {data.products.length === 0 ? (
            <div className="surface mb-6 px-4 py-8 text-center text-sm text-muted-foreground">
              No products recorded for this brand.
            </div>
          ) : (
            <div className="mb-4 grid grid-cols-2 gap-x-3 gap-y-6 sm:grid-cols-3 md:gap-x-4 lg:grid-cols-4 xl:grid-cols-5" data-testid="brand-profile-products">
              {data.products.map(p => (
                <Link
                  key={p.product_id}
                  href={productDetailPath(p.product_id)}
                  className="group block min-w-0 no-underline"
                  data-testid={`brand-product-${p.product_id}`}
                >
                  <Thumb
                    src={`/api/thumb?product_id=${encodeURIComponent(p.product_id)}`}
                    fallbackSrc={p.image_url}
                    className="w-full rounded-2xl shadow-soft ring-1 ring-black/5 transition-transform duration-500 ease-spring group-hover:scale-[1.015] dark:ring-white/5"
                  />
                  {/* Bounded so a 200-character title cannot push the numbers out of a 390px viewport. */}
                  <p className="mt-3 line-clamp-2 min-h-[2.5rem] text-[14px] font-medium leading-5 text-foreground">{p.title || p.product_id}</p>
                  <div className="mt-1.5 flex items-center justify-between gap-2">
                    {p.sale_price != null && p.sale_price > 0 ? (
                      <span className="font-mono text-[17px] font-semibold tracking-tight text-foreground">{formatPrice(p.sale_price)}</span>
                    ) : (
                      <NA reason="TikTok has not reported a price for this product" />
                    )}
                    <span className="font-mono text-xs text-muted-foreground" title="Lifetime units sold, as reported by TikTok Shop">{formatViews(p.sold_count)} sold lifetime</span>
                  </div>
                  <p className="mt-1 font-mono text-xs text-muted-foreground">
                    {p.gmv30d && p.gmv30d.estRevenue > 0 ? `${formatMoney(p.gmv30d.estRevenue)} est. 30d` : isPaid ? <NA reason="Not ranked in the last 30 days" /> : null}
                  </p>
                </Link>
              ))}
            </div>
          )}

          {/* Free is served the first 3 products by the API, and the total is
              stated honestly above: the upsell promises only what Pro delivers. */}
          {!isPaid && data.productsTotal > data.products.length ? (
            <button
              onClick={() => showPaywall('brand_profile_products')}
              className="mb-6 flex w-full cursor-pointer items-center justify-center gap-3 rounded-2xl border border-primary/25 bg-primary/8 px-6 py-5 transition-colors hover:bg-primary/12"
              data-testid="upsell-brand-products"
            >
              <Lock size={16} className="text-primary-bright" />
              <span className="text-left text-sm font-semibold text-foreground">
                Unlock all {data.productsTotal.toLocaleString()} products from {name} and their modeled GMV
              </span>
            </button>
          ) : isPaid && totalPages > 1 ? (
            <div className="mb-6 flex items-center justify-center gap-3">
              <button
                onClick={() => setPage(p => Math.max(1, p - 1))}
                disabled={page === 1}
                className="h-11 rounded-full border border-card-border bg-card px-5 text-sm font-medium shadow-soft disabled:pointer-events-none disabled:opacity-30"
                data-testid="brand-products-prev"
              >
                Previous
              </button>
              <span className="px-2 font-mono text-sm text-muted-foreground">{page} / {totalPages}</span>
              <button
                onClick={() => setPage(p => Math.min(totalPages, p + 1))}
                disabled={page === totalPages}
                className="h-11 rounded-full border border-card-border bg-card px-5 text-sm font-medium shadow-soft disabled:pointer-events-none disabled:opacity-30"
                data-testid="brand-products-next"
              >
                Next
              </button>
            </div>
          ) : null}
        </>
      )}
    </div>
  );
}
