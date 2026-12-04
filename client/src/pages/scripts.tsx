import { useEffect, useMemo, useState } from 'react';
import { Link, useRoute } from 'wouter';
import { Check, Copy, ExternalLink, Loader2, PenLine, Quote, Search, Sparkles } from 'lucide-react';
import { NICHES, authHeader } from '@/lib/supabase';
import {
  fetchHooks, generateScriptFor, ScriptError, SCRIPT_PRODUCT_KEY,
  type HookCard, type HooksResponse, type ScriptResponse,
} from '@/lib/scripts';
import { useSubscription } from '@/hooks/use-subscription';
import { ChipRow } from '@/components/ChipRow';
import { PageHeader } from '@/components/PageHeader';
import { EmptyState } from '@/components/EmptyState';
import { LoadFailed } from '@/components/LoadFailed';
import { LockedPreview, UpgradeCard } from '@/components/UpgradeCard';
import { Pager } from '@/components/Pager';
import { InfoTip } from '@/components/InfoTip';
import { SourceTag } from '@/components/SourceTag';
import { Thumb } from '@/components/Thumb';
import { formatCompactNumber } from '@/lib/estimates';
import { productDetailPath } from '@/components/ProductSearch';

type Tab = 'library' | 'writer';
const TYPE_ORDER = ['price-anchor', 'question', 'pov', 'warning', 'deal', 'social-proof', 'secret', 'story', 'list', 'callout', 'demo', 'other'] as const;
const TYPE_LABEL: Record<string, string> = {
  'price-anchor': 'Price anchor', question: 'Question', pov: 'POV', warning: 'Warning', deal: 'Deal reveal',
  'social-proof': 'Social proof', secret: 'Discovery', story: 'Story', list: 'Numbered list', callout: 'Call-out', demo: 'Show and tell', other: 'Other',
};

function useCopy() {
  const [done, setDone] = useState<string | null>(null);
  return {
    done,
    copy: async (key: string, text: string) => {
      try {
        await navigator.clipboard.writeText(text);
        setDone(key);
        setTimeout(() => setDone(d => (d === key ? null : d)), 1600);
      } catch { /* clipboard blocked: the text is still on screen to select */ }
    },
  };
}

function CopyButton({ id, text, label = 'Copy' }: { id: string; text: string; label?: string }) {
  const { done, copy } = useCopy();
  return (
    <button
      type="button"
      onClick={() => copy(id, text)}
      className="inline-flex h-9 items-center gap-1.5 rounded-full bg-secondary px-3 text-[12px] font-medium text-foreground transition-colors hover:bg-secondary/70"
      data-testid={`copy-${id}`}
    >
      {done === id ? <Check size={13} /> : <Copy size={13} />} {done === id ? 'Copied' : label}
    </button>
  );
}

function ago(iso: string | null): string | null {
  if (!iso) return null;
  const d = Math.floor((Date.now() - new Date(iso).getTime()) / 86_400_000);
  if (!Number.isFinite(d) || d < 0) return null;
  return d === 0 ? 'today' : d === 1 ? 'yesterday' : d < 60 ? `${d} days ago` : `${Math.round(d / 30)} months ago`;
}

/** Some stored creator keys are numeric ids ("id:7533..."), which read as noise as a handle. */
function creatorLabel(h: HookCard): string {
  const k = h.creator.key;
  if (k && !k.startsWith('id:')) return `@${k}`;
  return h.creator.name || 'creator';
}

function HookCardView({ hook, onWrite }: { hook: HookCard; onWrite: (h: HookCard) => void }) {
  const age = ago(hook.posted_at);
  return (
    <article className="surface flex flex-col gap-3 p-4 md:p-5" data-testid={`hook-card-${hook.id}`}>
      <div className="flex items-start justify-between gap-3">
        <span className="inline-flex items-center rounded-full bg-primary/12 px-2.5 py-1 text-[11px] font-semibold text-primary-bright" data-testid="hook-type">
          {hook.type_label}
        </span>
        <span className="font-mono text-[11px] text-muted-foreground">
          {hook.end_seconds != null ? `first ${hook.end_seconds}s` : 'first 3s'}
        </span>
      </div>

      <p className="flex gap-2 text-[17px] font-medium leading-snug tracking-tight text-foreground">
        <Quote size={16} className="mt-1 flex-shrink-0 text-muted-foreground" aria-hidden="true" />
        <span>{hook.text}</span>
      </p>

      {hook.template && (
        <div className="rounded-xl bg-secondary px-3.5 py-2.5">
          <p className="text-[11px] font-medium text-muted-foreground">Fill-in template</p>
          <p className="mt-0.5 text-[14px] leading-snug text-foreground">{hook.template}</p>
        </div>
      )}

      <dl className="flex flex-wrap gap-x-5 gap-y-1.5 text-[12px]">
        {hook.views != null && (
          <div className="flex items-baseline gap-1.5">
            <dt className="text-muted-foreground">Views</dt>
            <dd className="font-mono font-semibold text-foreground">{formatCompactNumber(hook.views)}</dd>
            <SourceTag kind="measured" />
          </div>
        )}
        {hook.outlier_ratio != null && hook.outlier_ratio >= 1.5 && (
          <div className="flex items-baseline gap-1.5">
            <dt className="text-muted-foreground">vs creator's usual</dt>
            <dd className="font-mono font-semibold text-foreground">{hook.outlier_ratio >= 100 ? '100x+' : `${hook.outlier_ratio.toFixed(1)}x`}</dd>
          </div>
        )}
      </dl>

      <div className="flex items-center gap-3 rounded-xl border border-card-border p-2.5">
        <Thumb src={`/api/thumb?product_id=${encodeURIComponent(hook.product.id)}`} className="h-12 w-12 flex-shrink-0 rounded-lg" />
        <div className="min-w-0 flex-1">
          <Link href={productDetailPath(hook.product.id)} className="line-clamp-1 text-[13px] font-medium text-foreground no-underline">
            {hook.product.title || 'Product'}
          </Link>
          <p className="mt-0.5 flex flex-wrap items-center gap-x-2 text-[12px] text-muted-foreground">
            {hook.product.sold_count != null && hook.product.sold_count > 0 ? (
              <>
                <span className="font-mono font-semibold text-foreground">{formatCompactNumber(hook.product.sold_count)}</span> sold, lifetime
                <SourceTag kind="measured" />
              </>
            ) : (
              <span>No sales figure yet</span>
            )}
          </p>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <CopyButton id={hook.id} text={hook.text} />
        {hook.template && <CopyButton id={`${hook.id}-t`} text={hook.template} label="Copy template" />}
        <button
          type="button"
          onClick={() => onWrite(hook)}
          className="inline-flex h-9 items-center gap-1.5 rounded-full bg-primary px-3.5 text-[12px] font-semibold text-primary-foreground shadow-soft"
          data-testid={`write-from-${hook.id}`}
        >
          <PenLine size={13} /> Write a script
        </button>
        {hook.video_url && (
          <a
            href={hook.video_url}
            target="_blank"
            rel="noopener noreferrer"
            className="ml-auto inline-flex min-h-9 items-center gap-1 text-[12px] text-muted-foreground no-underline hover:text-foreground"
          >
            {creatorLabel(hook)}{age ? `, ${age}` : ''} <ExternalLink size={12} />
          </a>
        )}
      </div>
    </article>
  );
}

function HookSkeleton() {
  return <div className="surface h-64 animate-pulse bg-secondary/40" />;
}

function Library({ onWrite }: { onWrite: (h: HookCard) => void }) {
  const { isPaid, showPaywall } = useSubscription();
  const [niche, setNiche] = useState('all');
  const [type, setType] = useState<string | null>(null);
  const [page, setPage] = useState(1);
  const [data, setData] = useState<HooksResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => { setPage(1); }, [niche, type]);
  useEffect(() => {
    let cancelled = false;
    setLoading(true); setFailed(false);
    fetchHooks(niche, isPaid ? type : null, page)
      .then(r => { if (!cancelled) { setData(r); setLoading(false); } })
      .catch(() => { if (!cancelled) { setData(null); setFailed(true); setLoading(false); } });
    return () => { cancelled = true; };
  }, [niche, type, page, attempt, isPaid]);

  const nicheLabel = NICHES.find(n => n.slug === niche)?.label || niche;
  const totalPages = data ? Math.ceil(data.total / data.limit) : 0;
  const hidden = data && !data.isPaid ? Math.max(0, data.total - data.hooks.length) : 0;

  return (
    <>
      <div className="sticky top-[calc(4rem+env(safe-area-inset-top))] z-20 -mx-5 px-5 md:-mx-8 md:px-8 py-2 glass border-b glass-hairline" data-testid="hook-category-chips">
        <ChipRow
          ariaLabel="Category"
          value={niche}
          onChange={setNiche}
          chips={NICHES.map(n => ({ value: n.slug, label: n.slug === 'all' ? 'All' : n.label, testId: `hook-chip-${n.slug}` }))}
        />
      </div>

      {isPaid && data?.type_counts && (
        <div className="mt-4 flex flex-wrap gap-2" role="group" aria-label="Hook type" data-testid="hook-type-filter">
          <button type="button" onClick={() => setType(null)} aria-pressed={type === null}
            className={`h-9 rounded-full px-3.5 text-[12px] font-medium ${type === null ? 'bg-primary text-primary-foreground' : 'bg-secondary text-muted-foreground'}`}>
            All types
          </button>
          {TYPE_ORDER.filter(t => data.type_counts![t]).map(t => (
            <button key={t} type="button" onClick={() => setType(t)} aria-pressed={type === t}
              className={`h-9 rounded-full px-3.5 text-[12px] font-medium ${type === t ? 'bg-primary text-primary-foreground' : 'bg-secondary text-muted-foreground'}`}>
              {TYPE_LABEL[t]} <span className="font-mono opacity-70">{data.type_counts![t]}</span>
            </button>
          ))}
        </div>
      )}

      <p className="mb-4 mt-4 flex flex-wrap items-center gap-x-3 font-mono text-[13px] font-semibold text-foreground">
        {loading || !data ? '' : `${data.total.toLocaleString()} hooks in ${nicheLabel}`}
        {data?.last_updated && <span className="text-[12px] font-normal text-muted-foreground">Updated {ago(data.last_updated)}</span>}
      </p>

      {loading && <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3" role="status" aria-label="Loading hooks">{[0, 1, 2].map(i => <HookSkeleton key={i} />)}</div>}
      {!loading && failed && <LoadFailed what="hooks" onRetry={() => setAttempt(a => a + 1)} />}

      {!loading && !failed && data && data.hooks.length === 0 && (
        <EmptyState icon={Quote} title={`No hooks captured for ${nicheLabel} yet`} testId="hooks-empty">
          Hooks come from the spoken first seconds of top videos, collected nightly. This category has none yet. Try All.
        </EmptyState>
      )}

      {!loading && !failed && data && data.hooks.length > 0 && (
        <>
          <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3" data-testid="hook-grid">
            {data.hooks.map(h => <HookCardView key={h.id} hook={h} onWrite={onWrite} />)}
          </div>
          {!data.isPaid ? (
            <div className="mb-4 mt-8">
              <LockedPreview
                testId="upsell-hooks"
                minHeight={300}
                title={hidden > 0 ? `Unlock ${hidden.toLocaleString()} more hooks` : 'Unlock the full hook library'}
                description="Every category, every hook type, the script writer, and the creator links behind each one."
                onClick={() => showPaywall('scripts')}
              >
                <div className="grid gap-4 md:grid-cols-3">{[0, 1, 2].map(i => <HookSkeleton key={i} />)}</div>
              </LockedPreview>
            </div>
          ) : totalPages > 1 ? (
            <Pager page={page} totalPages={totalPages} onPage={setPage} className="mb-4 mt-8" />
          ) : null}
        </>
      )}
    </>
  );
}

interface Picked { id: string; title: string }
interface Hit { product_id: string; title: string; sale_price: number | null; sold_count: number }

function Writer({ initial }: { initial: Picked | null }) {
  const { isPaid, showPaywall } = useSubscription();
  const [picked, setPicked] = useState<Picked | null>(initial);
  const [q, setQ] = useState('');
  const [hits, setHits] = useState<Hit[]>([]);
  const [searching, setSearching] = useState(false);
  const [length, setLength] = useState<15 | 30 | 45>(30);
  const [angle, setAngle] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<ScriptError | null>(null);
  const [out, setOut] = useState<ScriptResponse | null>(null);

  useEffect(() => { if (initial) setPicked(initial); }, [initial?.id]);

  useEffect(() => {
    const term = q.trim();
    if (term.length < 2) { setHits([]); return; }
    let cancelled = false;
    setSearching(true);
    const t = setTimeout(async () => {
      try {
        const r = await fetch(`/api/product-search?q=${encodeURIComponent(term)}`, { headers: await authHeader() });
        if (!r.ok) throw new Error();
        const d = await r.json();
        if (!cancelled) setHits((d.results || []).slice(0, 6));
      } catch { if (!cancelled) setHits([]); }
      finally { if (!cancelled) setSearching(false); }
    }, 250);
    return () => { cancelled = true; clearTimeout(t); };
  }, [q]);

  async function run() {
    if (!picked || busy) return;
    if (!isPaid) { showPaywall('scripts'); return; }
    setBusy(true); setErr(null);
    try { setOut(await generateScriptFor(picked.id, length, angle)); }
    catch (e) {
      if (e instanceof ScriptError && e.code === 'pro_required') showPaywall('scripts');
      setErr(e instanceof ScriptError ? e : new ScriptError('unavailable', 'Could not write the script.'));
    } finally { setBusy(false); }
  }

  const fullScript = useMemo(() => !out ? '' : [
    out.script.title, '',
    ...out.script.beats.map(b => `${b.time}  ${b.label}\n${b.voiceover}\nShot: ${b.shot}`), '',
    'Shot notes', ...out.shot_notes.map(n => `- ${n}`),
  ].join('\n'), [out]);

  return (
    <div className="mt-6 grid gap-6 lg:grid-cols-[minmax(0,360px)_minmax(0,1fr)]" data-testid="script-writer">
      <section className="surface h-fit space-y-5 p-4 md:p-5">
        <div>
          <label className="text-[12px] font-medium text-muted-foreground" htmlFor="script-product">Product</label>
          {picked ? (
            <div className="mt-1.5 flex items-center gap-3 rounded-xl border border-card-border p-2.5" data-testid="script-picked">
              <Thumb src={`/api/thumb?product_id=${encodeURIComponent(picked.id)}`} className="h-12 w-12 flex-shrink-0 rounded-lg" />
              <p className="line-clamp-2 min-w-0 flex-1 text-[13px] font-medium text-foreground">{picked.title}</p>
              <button type="button" onClick={() => { setPicked(null); setOut(null); }} className="min-h-9 px-2 text-[12px] text-muted-foreground hover:text-foreground">Change</button>
            </div>
          ) : (
            <div className="relative mt-1.5">
              <div className="flex h-11 items-center gap-2 rounded-full border border-border bg-card px-4 focus-within:ring-1 focus-within:ring-primary">
                <Search size={14} className="text-muted-foreground" />
                <input id="script-product" value={q} onChange={e => setQ(e.target.value)} placeholder="Search a product to write for"
                  className="flex-1 bg-transparent text-sm outline-none placeholder:text-muted-foreground" data-testid="script-product-input" />
                {searching && <Loader2 size={13} className="animate-spin text-muted-foreground" />}
              </div>
              {hits.length > 0 && (
                <ul className="mt-2 overflow-hidden rounded-2xl border border-card-border bg-card shadow-soft" data-testid="script-hits">
                  {hits.map(h => (
                    <li key={h.product_id}>
                      <button type="button" onClick={() => { setPicked({ id: h.product_id, title: h.title }); setHits([]); setQ(''); }}
                        className="flex w-full items-center gap-3 px-3 py-2.5 text-left hover:bg-secondary">
                        <Thumb src={`/api/thumb?product_id=${encodeURIComponent(h.product_id)}`} className="h-10 w-10 flex-shrink-0 rounded-lg" />
                        <span className="line-clamp-2 text-[13px] text-foreground">{h.title}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </div>

        <div>
          <p className="text-[12px] font-medium text-muted-foreground">Length</p>
          <div className="mt-1.5 inline-flex rounded-full bg-secondary p-1" role="group" aria-label="Script length">
            {([15, 30, 45] as const).map(l => (
              <button key={l} type="button" onClick={() => setLength(l)} aria-pressed={length === l}
                className={`h-9 min-w-14 rounded-full px-3 font-mono text-[13px] font-semibold ${length === l ? 'bg-card text-foreground shadow-soft' : 'text-muted-foreground'}`}>
                {l}s
              </button>
            ))}
          </div>
        </div>

        <div>
          <label className="text-[12px] font-medium text-muted-foreground" htmlFor="script-angle">Your angle (optional)</label>
          <input id="script-angle" value={angle} maxLength={200} onChange={e => setAngle(e.target.value)}
            placeholder="For example: for busy parents, or a before and after"
            className="mt-1.5 h-11 w-full rounded-full border border-border bg-card px-4 text-sm outline-none placeholder:text-muted-foreground focus:ring-1 focus:ring-primary" />
        </div>

        <button type="button" onClick={run} disabled={!picked || busy}
          className="inline-flex h-12 w-full items-center justify-center gap-2 rounded-full bg-primary text-[15px] font-semibold text-primary-foreground shadow-soft transition-transform active:scale-[0.98] disabled:opacity-50"
          data-testid="script-generate">
          {busy ? <Loader2 size={16} className="animate-spin" /> : <Sparkles size={16} />} {busy ? 'Writing' : 'Write hooks and script'}
        </button>
        {!isPaid && <p className="text-center text-[12px] text-muted-foreground">The script writer is part of Pro.</p>}
      </section>

      <section aria-live="polite" className="min-w-0">
        {err && err.code !== 'pro_required' && (
          <div className="surface p-5 text-sm text-foreground" role="alert" data-testid="script-error">{err.message}</div>
        )}
        {!out && !err && (
          !isPaid ? (
            <UpgradeCard title="Write hooks, scripts and shot notes" description="Pick any product. We use its price, its sales and the hooks that work in its category. You get five hooks, a timed script and what to film." onClick={() => showPaywall('scripts')} testId="script-upsell" />
          ) : (
            <EmptyState icon={PenLine} title="Pick a product" testId="script-empty">
              We use its price and sales, plus the hooks working in its category, and write five hooks, a timed script and shot notes.
            </EmptyState>
          )
        )}
        {out && (
          <div className="space-y-6" data-testid="script-result">
            <p className="text-[12px] text-muted-foreground">
              {out.mode === 'ai' ? 'Written with AI from the facts below.' : 'Built from the facts below and the top hooks in this category.'} {out.remaining_today} left today.
            </p>

            <div>
              <h2 className="mb-3 text-[15px] font-semibold tracking-tight">Hooks</h2>
              <ul className="space-y-2.5">
                {out.hooks.map((h, i) => (
                  <li key={i} className="surface p-4" data-testid="script-hook">
                    <div className="flex items-start justify-between gap-3">
                      <p className="text-[16px] font-medium leading-snug text-foreground">{h.text}</p>
                      <CopyButton id={`h${i}`} text={h.text} />
                    </div>
                    <p className="mt-2 flex flex-wrap items-center gap-2 text-[12px] text-muted-foreground">
                      <span className="rounded-full bg-primary/12 px-2 py-0.5 font-semibold text-primary-bright">{h.type_label}</span>
                      {h.why}
                    </p>
                  </li>
                ))}
              </ul>
            </div>

            <div>
              <div className="mb-3 flex items-center justify-between gap-3">
                <h2 className="text-[15px] font-semibold tracking-tight">{out.script.title}</h2>
                <CopyButton id="script" text={fullScript} label="Copy all" />
              </div>
              <ol className="space-y-2.5">
                {out.script.beats.map((b, i) => (
                  <li key={i} className="surface grid gap-3 p-4 sm:grid-cols-[88px_minmax(0,1fr)]">
                    <div>
                      <p className="font-mono text-[12px] font-semibold text-foreground">{b.time}</p>
                      <p className="text-[12px] text-muted-foreground">{b.label}</p>
                    </div>
                    <div className="min-w-0">
                      <p className="text-[15px] leading-snug text-foreground">{b.voiceover}</p>
                      <p className="mt-1.5 text-[12px] leading-snug text-muted-foreground">Shot: {b.shot}</p>
                    </div>
                  </li>
                ))}
              </ol>
            </div>

            <div>
              <h2 className="mb-3 text-[15px] font-semibold tracking-tight">Shot notes</h2>
              <ul className="surface list-disc space-y-1.5 p-4 pl-8 text-[14px] text-foreground">
                {out.shot_notes.map((n, i) => <li key={i}>{n}</li>)}
              </ul>
            </div>

            <div>
              <h2 className="mb-1 flex items-center gap-1.5 text-[15px] font-semibold tracking-tight">
                What this is based on
                <InfoTip size={14}>Only these facts are stated about the product. Anything personal is left as a [bracket] for you to fill in. Study and adapt: copying a hook word for word rarely converts.</InfoTip>
              </h2>
              <ul className="mt-2 flex flex-wrap gap-2">
                {out.grounding.facts.map(f => <li key={f} className="rounded-full bg-secondary px-3 py-1 text-[12px] text-foreground">{f}</li>)}
              </ul>
              {out.grounding.references.length > 0 && (
                <ul className="mt-3 space-y-1.5 text-[12px] text-muted-foreground">
                  {out.grounding.references.slice(0, 6).map((r, i) => (
                    <li key={i} className="flex gap-2">
                      <span className="font-semibold text-foreground">{TYPE_LABEL[r.type] || r.type}</span>
                      <span className="min-w-0 flex-1 truncate">"{r.text}"</span>
                      {r.video_url && <a href={r.video_url} target="_blank" rel="noopener noreferrer" className="flex-shrink-0 text-muted-foreground" aria-label="Source video"><ExternalLink size={12} /></a>}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        )}
      </section>
    </div>
  );
}

export default function ScriptsPage() {
  const [, params] = useRoute('/dashboard/scripts/:productId');
  const productId = params?.productId ? decodeURIComponent(params.productId) : null;
  const [tab, setTab] = useState<Tab>(productId ? 'writer' : 'library');
  const [initial, setInitial] = useState<Picked | null>(null);

  useEffect(() => {
    if (!productId) return;
    setTab('writer');
    let title = 'Selected product';
    try {
      const s = JSON.parse(sessionStorage.getItem(SCRIPT_PRODUCT_KEY) || 'null');
      if (s && s.id === productId && typeof s.title === 'string') title = s.title;
    } catch { /* no remembered title: the thumbnail still identifies it */ }
    setInitial({ id: productId, title });
  }, [productId]);

  const writeFrom = (h: HookCard) => {
    setInitial({ id: h.product.id, title: h.product.title || 'Selected product' });
    setTab('writer');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  return (
    <div className="mx-auto max-w-[1600px] px-5 pb-10 pt-5 md:px-8 md:pt-8" data-testid="scripts-page">
      <PageHeader
        title="Scripts"
        subtitle={
          <span className="inline-flex items-center gap-1.5">
            The first three seconds of top TikTok Shop videos, tied to what the product sold
            <InfoTip size={14}>
              Hooks are the spoken first seconds of a video, read from its public captions. Views are measured.
              Sales are the product's lifetime sold count, not what one video sold. Study a hook and adapt it, do not copy it.
            </InfoTip>
          </span>
        }
      />
      <div className="mb-5 inline-flex rounded-full bg-secondary p-1" role="tablist" aria-label="Scripts">
        {([['library', 'Hook library'], ['writer', 'Script writer']] as const).map(([k, label]) => (
          <button key={k} type="button" role="tab" aria-selected={tab === k} onClick={() => setTab(k)}
            className={`h-10 rounded-full px-5 text-[13px] font-semibold ${tab === k ? 'bg-card text-foreground shadow-soft' : 'text-muted-foreground'}`}
            data-testid={`tab-${k}`}>
            {label}
          </button>
        ))}
      </div>
      {tab === 'library' ? <Library onWrite={writeFrom} /> : <Writer initial={initial} />}
    </div>
  );
}
