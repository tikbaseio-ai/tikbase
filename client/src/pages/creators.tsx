import { useState, useEffect } from 'react';
import { Link } from 'wouter';
import { NICHES, formatViews, authHeader, cacheScope } from '@/lib/supabase';
import { InfoTip } from '@/components/InfoTip';
import { affiliateText, measuredText, AFFILIATE_NA_REASON, CONFIDENCE_NA_REASON } from '@/lib/measured';
import { creatorProfilePath } from '@/components/CreatorSearch';
import { coverageText } from '@/lib/coverage';
import { useSubscription } from '@/hooks/use-subscription';
import { Users, CalendarClock } from 'lucide-react';
import { Pager } from '@/components/Pager';
import { LockedPreview } from '@/components/UpgradeCard';
import { NA } from '@/components/NA';
import { Thumb, Face } from '@/components/Thumb';
import { ChipRow } from '@/components/ChipRow';
import { EmptyState } from '@/components/EmptyState';
import { LoadFailed } from '@/components/LoadFailed';
import { PageHeader } from '@/components/PageHeader';
import { formatMoney } from '@/lib/format';
import { SourceTag } from '@/components/SourceTag';
import { OursLine } from '@/components/OursLine';
import { kalodataKind, kalodataNote, showsOurs, sourceKind, type KalodataFigure } from '@/lib/source-label';
import { FilterSheet, FilterField, Segmented } from '@/components/FilterSheet';

interface CreatorMetrics {
  attributedGmv: number;
  gmvConfidence: number;
  videosPosted: number;
  distinctProducts: number;
  viewsOnWindowVideos: number;
  affiliateIntensity: number;
  dominantNiche: string | null;
}
interface CreatorTopProduct {
  product_id: string;
  title: string | null;
  niche_slug: string | null;
  videos: number;
  views: number;
}
interface Creator {
  creator_key: string;
  display_name: string | null;
  avatar_url: string | null;
  handle: string | null;
  author_id: string | null;
  metrics: CreatorMetrics;
  topProducts: CreatorTopProduct[];
  /** Kalodata figures for fields we have none of. Absent unless there is one. */
  kalodata?: { followers?: KalodataFigure; gmv?: KalodataFigure };
}

// Only the two windows precompute-creators.ts writes.
const WINDOWS = [
  { label: '7 Days', days: 7 },
  { label: '30 Days', days: 30 },
];

const creatorCache = new Map<string, { data: any; timestamp: number }>();
const CREATOR_CACHE_TTL = 30 * 60 * 1000;

type FetchResult = {
  creators: Creator[];
  total: number;        // rows this endpoint can serve (drives pagination + upsell)
  creatorCount: number; // true number ranked, >= total
  computedAt: string | null;
  notComputed: boolean;
};

async function fetchCreators(
  niche: string, days: number, page: number, limit: number,
): Promise<FetchResult> {
  // Scoped to the account: see cacheScope in lib/supabase.ts.
  const cacheKey = `${await cacheScope()}:${niche}:${days}:${page}:${limit}`;
  const cached = creatorCache.get(cacheKey);
  if (cached && Date.now() - cached.timestamp < CREATOR_CACHE_TTL) return cached.data;

  const params = new URLSearchParams({
    niche, days: String(days), page: String(page), limit: String(limit),
  });
  const res = await fetch(`/api/top-creators?${params}`, { headers: await authHeader() });

  // 503 is the designed "nightly job hasn't run for this slice yet" state, not
  // an error — the page renders it as a friendly wait message.
  if (res.status === 503) {
    return { creators: [], total: 0, creatorCount: 0, computedAt: null, notComputed: true };
  }
  if (!res.ok) throw new Error('Failed to fetch creators');

  const data = await res.json();
  const result: FetchResult = {
    creators: data.creators || [],
    total: data.total || 0,
    creatorCount: data.creatorCount || data.total || 0,
    computedAt: data.computedAt ?? null,
    notComputed: false,
  };
  creatorCache.set(cacheKey, { data: result, timestamp: Date.now() });
  return result;
}

const CONFIDENCE_TITLE =
  'Share of modeled GMV from measured sales deltas. ' +
  'Higher means more of this figure is backed by real day-over-day sales rather than estimates.';

// Confidence marker: filled proportionally to how much of the modelled GMV is
// backed by measured deltas. Same vocabulary as the products dot: the accent is
// measured, amber is modelled.
function ConfidenceMark({ value }: { value: number }) {
  const text = measuredText(value);
  if (text === null) return <NA reason={`${CONFIDENCE_NA_REASON} ${CONFIDENCE_TITLE}`} />;
  const tone = value >= 0.66 ? 'bg-primary' : value >= 0.33 ? 'bg-warning/70' : 'bg-warning/30';
  return (
    <span className="inline-flex cursor-help items-center gap-1.5" title={`${CONFIDENCE_TITLE} This creator: ${Math.round(value * 100)}%.`}>
      <span className={`inline-block h-2 w-2 rounded-full ${tone}`} />
      <span className="whitespace-nowrap font-mono text-[11px] text-muted-foreground">{text}</span>
    </span>
  );
}

function Stat({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="min-w-0">
      <p className="text-[11px] text-muted-foreground">{label}</p>
      <p className="mt-0.5 font-mono text-[15px] font-semibold tracking-tight text-foreground">{children}</p>
    </div>
  );
}

/** One creator: who they are, the modeled GMV as the headline, and the products they move as pictures. */
function CreatorCard({ c, rank, days }: { c: Creator; rank: number; days: number }) {
  const name = c.display_name || c.handle || c.creator_key;
  const hasGmv = c.metrics.attributedGmv > 0;
  return (
    <article className="group surface relative p-5 transition-shadow duration-300 hover:shadow-lift" data-testid={`creator-card-${rank}`}>
      <div className="flex items-start gap-4">
        <div className="relative flex-shrink-0">
          {/* Through the cache-through proxy, not the raw CDN URL: TikTok avatar
              links are signed and 403 once the signature expires (~a day).
              /api/avatar stores the bytes once per creator. */}
          <Face src={`/api/avatar?key=${encodeURIComponent(c.creator_key)}`} name={name} className="h-16 w-16 text-lg" />
          <span className={`absolute -left-1.5 -top-1.5 inline-flex h-7 min-w-7 items-center justify-center rounded-full px-1.5 font-mono text-[12px] font-bold ring-2 ring-card ${
            rank <= 3 ? 'bg-primary text-primary-foreground' : 'bg-secondary text-foreground'}`}>
            {rank}
          </span>
        </div>
        <div className="min-w-0 flex-1">
          <Link
            href={creatorProfilePath(c.creator_key)}
            className="block truncate text-[17px] font-semibold tracking-tight text-foreground no-underline after:absolute after:inset-0 after:content-['']"
            data-testid={`creator-link-${c.creator_key}`}
          >
            {name}
          </Link>
          {/* Numeric-key creators have no handle: show the display name only
              rather than inventing an @id label. */}
          {c.handle && <p className="truncate font-mono text-xs text-muted-foreground">@{c.handle}</p>}
          {/* We hold no follower counts, so this only ever comes from Kalodata. */}
          {c.kalodata?.followers && (
            <p className="mt-1 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-xs text-muted-foreground" data-testid="creator-followers">
              <span className="font-mono">{c.kalodata.followers.text ?? formatViews(c.kalodata.followers.value)} followers</span>
              <SourceTag kind={kalodataKind(c.kalodata.followers)} url={c.kalodata.followers.url} title={kalodataNote(c.kalodata.followers)} />
            </p>
          )}
        </div>
        <div className="flex-shrink-0 text-right">
          {c.kalodata?.gmv?.primary ? (
            <p className="font-mono text-2xl font-bold leading-none tracking-[-0.03em] text-foreground" data-testid="creator-gmv-kalodata-primary">{formatMoney(c.kalodata.gmv.value)}</p>
          ) : hasGmv ? (
            <p className="font-mono text-2xl font-bold leading-none tracking-[-0.03em] text-foreground">{formatMoney(c.metrics.attributedGmv)}</p>
          ) : c.kalodata?.gmv ? (
            <p className="font-mono text-2xl font-bold leading-none tracking-[-0.03em] text-foreground">{formatMoney(c.kalodata.gmv.value)}</p>
          ) : (
            <NA reason="This creator promotes products we do not rank, so there is no modeled figure." />
          )}
          <p className="mt-1 flex flex-wrap items-center justify-end gap-x-1.5 text-[11px] text-muted-foreground">
            <span>Est. GMV</span>
            {c.kalodata?.gmv?.primary ? (
              <SourceTag kind={kalodataKind(c.kalodata.gmv)} url={c.kalodata.gmv.url} title={kalodataNote(c.kalodata.gmv)} />
            ) : hasGmv ? (
              <SourceTag kind={sourceKind({ hasRealDelta: c.metrics.gmvConfidence >= 1 })} />
            ) : c.kalodata?.gmv ? (
              <SourceTag kind={kalodataKind(c.kalodata.gmv)} url={c.kalodata.gmv.url} title={kalodataNote(c.kalodata.gmv)} />
            ) : null}
          </p>
          {showsOurs(c.kalodata?.gmv) && (
            <p className="mt-1"><OursLine ours={c.kalodata!.gmv!.ours!} format={formatMoney} className="justify-end" /></p>
          )}
        </div>
      </div>

      <div className="mt-5 grid grid-cols-4 gap-3 border-t border-border/70 pt-4">
        <Stat label={`Videos, ${days}d`}>{c.metrics.videosPosted.toLocaleString()}</Stat>
        <Stat label="Products">{c.metrics.distinctProducts.toLocaleString()}</Stat>
        <Stat label={`Views, ${days}d`}>{formatViews(c.metrics.viewsOnWindowVideos)}</Stat>
        <Stat label="Affiliate">{affiliateText(c.metrics.affiliateIntensity) ?? <NA reason={AFFILIATE_NA_REASON} />}</Stat>
      </div>

      {c.topProducts.length > 0 && (
        <div className="mt-4 flex items-center gap-2">
          {c.topProducts.slice(0, 3).map(p => (
            <Thumb
              key={p.product_id}
              src={`/api/thumb?product_id=${encodeURIComponent(p.product_id)}`}
              className="h-14 w-14 flex-shrink-0 rounded-xl ring-1 ring-black/5 dark:ring-white/5"
            />
          ))}
          {c.topProducts.length > 3 && (
            <span className="font-mono text-xs text-muted-foreground">+{c.topProducts.length - 3}</span>
          )}
          {hasGmv && <span className="ml-auto flex-shrink-0"><ConfidenceMark value={c.metrics.gmvConfidence} /></span>}
        </div>
      )}
    </article>
  );
}

export default function CreatorsPage() {
  const { isPaid, showPaywall } = useSubscription();
  const [niche, setNiche] = useState(NICHES[0].slug);
  const [window, setWindow] = useState(WINDOWS[1]); // 30 Days
  const [creators, setCreators] = useState<Creator[]>([]);
  const [total, setTotal] = useState(0);
  const [creatorCount, setCreatorCount] = useState(0);
  const [computedAt, setComputedAt] = useState<string | null>(null);
  const [notComputed, setNotComputed] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [page, setPage] = useState(1);

  const limit = 50;
  const totalPages = Math.max(1, Math.ceil(total / limit));

  // Free tier is pinned server-side to all/30d; keep the controls in sync so the
  // UI never claims a filter the response does not honour.
  useEffect(() => {
    if (!isPaid) {
      setNiche('all');
      setWindow(WINDOWS[1]);
      setPage(1);
    }
  }, [isPaid]);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(false);
    fetchCreators(niche, window.days, page, limit)
      .then(r => {
        if (cancelled) return;
        setCreators(r.creators);
        setTotal(r.total);
        setCreatorCount(r.creatorCount);
        setComputedAt(r.computedAt);
        setNotComputed(r.notComputed);
      })
      .catch(() => { if (!cancelled) { setError(true); setCreators([]); setTotal(0); } })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [niche, window.days, page, attempt]);

  const GRID = 'grid grid-cols-1 gap-4 lg:grid-cols-2 2xl:grid-cols-3';

  return (
    <div className="px-5 pb-10 pt-5 md:px-8 md:pt-8 max-w-[1500px] mx-auto">
      <PageHeader
        title="Top Creators"
        subtitle={
          <span className="inline-flex flex-wrap items-center gap-1.5">
            Ranked by our modeled GMV across TikTok Shop products
            <InfoTip size={14}>
              Creators ranked by <span className="font-semibold text-foreground">modeled GMV</span>:
              each product&apos;s estimated revenue for the window, split across the creators who
              posted about it in proportion to their share of views on that product&apos;s window
              videos. It is an attribution model, not measured payouts. The order always uses this
              figure (shown as Ours where another source supplies the headline Est. GMV).
            </InfoTip>
          </span>
        }
      />

      <div className="sticky top-[calc(4rem+env(safe-area-inset-top))] z-20 -mx-5 px-5 md:-mx-8 md:px-8 py-2 glass border-b glass-hairline">
        <ChipRow
          ariaLabel="Category"
          value={niche}
          onChange={slug => {
            if (!isPaid && slug !== 'all') { showPaywall('creator_category_filter'); return; }
            setPage(1);
            setNiche(slug);
          }}
          chips={NICHES.map(n => ({
            value: n.slug,
            label: n.slug === 'all' ? 'All' : n.label,
            locked: !isPaid && n.slug !== 'all',
            testId: `creators-chip-${n.slug}`,
          }))}
        />
      </div>

      <div className="mt-4" />
      <FilterSheet summary={[NICHES.find(n => n.slug === niche)?.label ?? 'All Categories', window.label].join(' \u00b7 ')}>
        <FilterField label="Timeframe">
          <Segmented<string>
            ariaLabel="Timeframe"
            value={window.label}
            onChange={label => {
              const w = WINDOWS.find(x => x.label === label)!;
              if (!isPaid && w.days !== 30) { showPaywall('creator_timeframe'); return; }
              setPage(1);
              setWindow(w);
            }}
            options={WINDOWS.map(w => ({
              value: w.label, label: w.label, locked: !isPaid && w.days !== 30, testId: `creators-window-${w.days}`,
            }))}
          />
        </FilterField>
      </FilterSheet>

      <p className="mb-3 font-mono text-[13px] font-semibold text-foreground">
        {loading ? '' : coverageText(total, creatorCount, 'creators')}
      </p>

      {/* Modelling disclosure: this page's headline number is an estimate and
          must never read as measured payouts. */}
      <details className="mb-6 text-[13px] leading-relaxed text-muted-foreground">
        <summary className="flex min-h-11 cursor-pointer list-none items-center gap-2 md:min-h-0 md:py-1 [&::-webkit-details-marker]:hidden">
          <span>
            <span className="text-foreground">Est. GMV is modeled</span>, not measured payouts.{' '}
            <span className="text-primary-bright underline underline-offset-2">How it is modeled</span>
          </span>
        </summary>
        <p className="mt-1 max-w-3xl">
          Product revenue is split across creators by their share of views on that product&apos;s
          videos posted in the window. Only products ranked in this category contribute, so
          creators promoting unranked products show N/A. Views are lifetime counts on
          videos posted in the window.
          {computedAt && (
            <> Last computed{' '}
              <span className="font-mono text-foreground">
                {new Date(computedAt).toISOString().slice(0, 16).replace('T', ' ')}Z
              </span>.
            </>
          )}
        </p>
      </details>

      {loading && (
        <div className={GRID} role="status" aria-label="Loading creators">
          {Array.from({ length: 6 }, (_, i) => (
            <div key={i} className="surface p-5" aria-hidden="true">
              <div className="flex items-center gap-4">
                <div className="h-16 w-16 rounded-full bg-muted shimmer" />
                <div className="flex-1 space-y-2"><div className="h-4 w-1/2 rounded-full bg-muted shimmer" /><div className="h-3 w-1/3 rounded-full bg-muted shimmer" /></div>
                <div className="h-8 w-20 rounded-xl bg-muted shimmer" />
              </div>
              <div className="mt-5 h-12 rounded-xl bg-muted shimmer" />
            </div>
          ))}
        </div>
      )}

      {/* 503: the nightly aggregation has not written this slice yet. */}
      {!loading && notComputed && (
        <EmptyState icon={CalendarClock} title="First leaderboard computes tonight" testId="creators-empty">
          Creator rankings are built once a day from the full video history. This category and
          timeframe has not been computed yet. Check back after tonight&apos;s run.
        </EmptyState>
      )}

      {!loading && error && <div data-testid="creators-error"><LoadFailed what="the leaderboard" onRetry={() => setAttempt(a => a + 1)} /></div>}

      {!loading && !error && !notComputed && total === 0 && (
        <EmptyState icon={Users} title="No creators in this view yet">
          No creators posted about products in this category and timeframe. Try a longer window or switch to All.
        </EmptyState>
      )}

      {!loading && !error && !notComputed && creators.length > 0 && (
        <>
          <div className={GRID}>
            {creators.map((c, i) => (
              <CreatorCard key={c.creator_key} c={c} rank={(page - 1) * limit + i + 1} days={window.days} />
            ))}
          </div>

          {/* Free tier sees the real top 5, then a blurred glimpse and one
              upsell to the full list. Paid tier keeps normal pagination. */}
          {!isPaid ? (
            <div className="mb-4 mt-8">
              <LockedPreview
                testId="upsell-creators"
                minHeight={300}
                title={`Unlock ${Math.max(0, total - creators.length).toLocaleString()} more ranked creators`}
                description="See who is really driving sales, in every category and both timeframes."
                onClick={() => showPaywall('top_creators')}
              >
                <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                  {Array.from({ length: 2 }, (_, i) => (
                    <div key={i} className="surface p-5">
                      <div className="flex items-center gap-4">
                        <div className="h-16 w-16 rounded-full bg-muted" />
                        <div className="flex-1 space-y-2"><div className="h-4 w-1/2 rounded-full bg-muted" /><div className="h-3 w-1/3 rounded-full bg-muted" /></div>
                      </div>
                      <div className="mt-5 h-12 rounded-xl bg-muted" />
                    </div>
                  ))}
                </div>
              </LockedPreview>
            </div>
          ) : totalPages > 1 ? (
            <Pager page={page} totalPages={totalPages} onPage={setPage} />
          ) : null}
        </>
      )}
    </div>
  );
}
