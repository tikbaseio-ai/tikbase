import { useState } from 'react';
import { Check, Minus, Tag, Loader2 } from 'lucide-react';
import { NICHES_NO_ALL } from '@/lib/supabase';
import { useSubscription } from '@/hooks/use-subscription';
import { useAuth } from '@/lib/auth';

// Checked against what the API enforces, row by row. A row says what each tier
// gets from the server today, so nothing is listed as Pro unless the API
// withholds it from a free caller:
//   - api/top-products.ts and api/top-videos.ts pin free to All categories, the
//     7-day window and the top 10 (FREE_ROWS); the 7-day and 30-day revenue
//     windows, stock and Opportunity badges are in every row for every caller.
//   - api/top-creators.ts pins free to the top 5 of All, 30 days, GMV included.
//   - api/creator-profile.ts and api/brand-profile.ts cut free to 3 products
//     (and 3 top videos on a creator); modeled GMV is paid-only on both.
//   - api/product-detail.ts gives free 3 videos and 3 creators without views;
//     GMV is paid-only. api/product-trends.ts returns nothing to free.
//   - api/export-products.ts (CSV export) and api/video-transcript.ts are paid.
// The category count is derived from NICHES, not typed, so it cannot go stale.
const CATEGORY_COUNT = NICHES_NO_ALL.length;

interface Row { name: string; free: string | false; pro: string }
const ROWS: Row[] = [
  { name: 'Top products', free: 'Top 10, all categories, last 7 days', pro: 'Top 400 per category' },
  { name: 'Top videos', free: 'Top 10, last 7 days', pro: 'Top 300 per category and timeframe' },
  { name: 'Categories', free: 'All categories view only', pro: `All ${CATEGORY_COUNT} categories` },
  { name: 'Timeframes', free: '7 days', pro: '7, 14, 30, 90, 180 days and 1 year' },
  { name: 'Sales estimates, 7-day and 30-day', free: 'Included, with measured vs modeled confidence', pro: 'Included, with measured vs modeled confidence' },
  { name: 'Opportunity badges and stock levels', free: 'Included', pro: 'Included' },
  { name: 'Growth, trend and the daily sales chart', free: false, pro: 'Units against the prior period, from daily snapshots' },
  { name: 'Opportunity views', free: false, pro: 'High potential, Rapid growth and New to TikBase' },
  { name: 'CSV export', free: false, pro: 'Download any product view as a spreadsheet' },
  { name: 'Top creators leaderboard', free: 'Top 5, all categories, 30 days', pro: 'Full leaderboard, every category, 7 and 30 days' },
  { name: 'Creator profiles', free: 'First 3 products and top 3 videos', pro: 'Full catalogue, top videos and modeled GMV' },
  { name: 'Brand pages', free: 'First 3 products', pro: 'Full catalogue and 30-day modeled GMV' },
  { name: 'Product pages', free: '3 videos and 3 creators', pro: 'Every video, creator views and affiliate counts, modeled GMV' },
  { name: 'Video scripts', free: false, pro: 'The spoken transcript of any video' },
  { name: 'Search, saved products and videos', free: 'Included', pro: 'Included' },
];

// Published list prices, checked 2026-11-12, logged in, US. These are
// alternative tools, not a stack, so the table does not add them. Kalodata
// Starter is $59.90/mo billed monthly ($49.92/mo yearly); the row is the
// monthly list price. FastMoss Basic is $49/mo after a lower first month.
const COMPARISON = [
  { what: 'Product and sales data', them: 'Kalodata Starter', price: '$59.90/mo' },
  { what: 'Product and sales data', them: 'FastMoss Basic', price: '$49/mo' },
];

export default function PlansPage() {
  const [annual, setAnnual] = useState(false);
  const [promoCode, setPromoCode] = useState('');
  const monthlyPrice = 44.99;
  const annualPrice = 31.49;
  // What the annual plan actually charges, once, up front. Must stay equal to
  // the annual price in api/create-checkout-session.ts (12 x $31.49).
  const annualTotal = 377.88;
  const currentPrice = annual ? annualPrice : monthlyPrice;
  const savingsPercent = 30;

  const { markStripeOpened, isPaid, subscriptionStatus } = useSubscription();
  const { user, session } = useAuth();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Go through /api/create-checkout-session (not a raw Payment Link) so the
  // checkout carries client_reference_id = the Supabase user id. That's what
  // lets the webhook grant access after payment — Payment Links don't set it,
  // which left paying users stuck on the free tier.
  async function handleUpgrade() {
    if (!user?.id || !session?.access_token) {
      setError('Please sign in again to upgrade.');
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const res = await fetch('/api/create-checkout-session', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${session.access_token}`,
        },
        body: JSON.stringify({
          plan: annual ? 'annual' : 'monthly',
          email: user.email,
          ...(promoCode.trim() ? { promo_code: promoCode.trim() } : {}),
        }),
      });
      const data = await res.json();
      // `message` is the sentence written for a person (already subscribed,
      // could not check the plan); `error` is the machine code.
      if (!res.ok || !data.url) throw new Error(data.message || data.error || 'Failed to start checkout');
      markStripeOpened();
      window.location.href = data.url;
    } catch (e: any) {
      setError(e.message || 'Something went wrong');
      setLoading(false);
    }
  }

  return (
    <div className="px-5 pb-12 pt-5 md:px-8 md:pt-8 max-w-5xl mx-auto" data-testid="plans-page">
      <div className="mb-8 text-center">
        <h1 className="headline text-foreground">Plans</h1>
        <p className="mt-3 text-[17px] text-muted-foreground">Start free. Upgrade when you want the full numbers.</p>
      </div>

      {/* Billing toggle */}
      <div className="mb-8 flex items-center justify-center gap-3">
        <span className={`text-sm font-medium ${!annual ? 'text-foreground' : 'text-muted-foreground'}`}>Monthly</span>
        <button
          onClick={() => setAnnual(!annual)}
          role="switch"
          aria-checked={annual}
          aria-label="Bill yearly"
          className={`relative h-8 w-14 rounded-full transition-colors duration-300 before:absolute before:-inset-y-2 before:inset-x-0 before:content-[''] ${
            annual ? 'bg-primary' : 'bg-muted-foreground/30'
          }`}
          data-testid="billing-toggle"
        >
          <span
            className={`absolute top-1 h-6 w-6 rounded-full bg-card shadow-soft transition-transform duration-300 ease-spring ${
              annual ? 'translate-x-7' : 'translate-x-1'
            }`}
          />
        </button>
        <span className={`text-sm font-medium ${annual ? 'text-foreground' : 'text-muted-foreground'}`}>Yearly</span>
        {annual && (
          <span className="rounded-full bg-primary/12 px-2.5 py-0.5 font-mono text-xs font-bold text-primary-bright">
            Save {savingsPercent}%
          </span>
        )}
      </div>

      {/* Plan cards */}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2 md:gap-6">
        {/* Free */}
        <div className="surface flex flex-col p-7 md:p-9" data-testid="plan-free">
          <h2 className="text-xl font-semibold tracking-tight text-foreground">Free</h2>
          <p className="mt-1 text-sm text-muted-foreground">A real slice of the rankings.</p>
          <div className="mb-6 mt-6">
            <span className="num-xl">$0</span>
            <span className="ml-1.5 text-sm text-muted-foreground">/mo</span>
          </div>
          {/* Not a button: it never did anything. And it only says "Current
              Plan" once the server has actually said so; it used to say it to
              Pro customers too. */}
          <div
            className="mt-auto flex h-12 w-full items-center justify-center rounded-full border border-border text-[15px] font-semibold text-foreground"
            data-testid="btn-current-plan"
          >
            {isPaid ? 'Included in Pro' : subscriptionStatus === 'known' ? 'Current plan' : 'Free'}
          </div>
        </div>

        {/* Pro */}
        <div
          className="relative flex flex-col rounded-xl border-2 border-primary/60 bg-card p-7 shadow-lift md:p-9"
          data-testid="plan-pro"
        >
          <span className="absolute -top-3 left-7 rounded-full bg-primary px-3 py-1 text-[11px] font-bold uppercase tracking-wider text-primary-foreground">
            Recommended
          </span>
          <h2 className="text-xl font-semibold tracking-tight text-foreground">Pro</h2>
          <p className="mt-1 text-sm text-muted-foreground">Everything, every category, every timeframe.</p>
          <div className="mt-6">
            <span className="num-xl text-primary-bright">${currentPrice.toFixed(2)}</span>
            <span className="ml-1.5 text-sm text-muted-foreground">/mo</span>
          </div>
          {annual ? (
            // Said "Billed monthly at $31.49/mo". The annual plan is one charge
            // of $377.88: $31.49 is that figure divided by twelve, not a bill.
            <p className="mb-5 mt-1.5 text-xs text-muted-foreground" data-testid="annual-billing-note">
              Billed yearly as one payment of <span className="font-mono">${annualTotal.toFixed(2)}</span>
            </p>
          ) : (
            <div className="mb-5 mt-1.5 h-4" />
          )}
          {isPaid ? (
            <>
              <div
                className="mb-2 flex h-12 w-full items-center justify-center rounded-full border border-primary/30 bg-primary/10 text-[15px] font-semibold text-primary-bright"
                data-testid="pro-current-plan"
              >
                Your current plan
              </div>
              <a
                href="#/dashboard/billing"
                className="block min-h-11 py-3 text-center text-sm text-muted-foreground underline underline-offset-2 hover:text-foreground"
                data-testid="link-manage-billing"
                onClick={(e) => {
                  e.preventDefault();
                  window.location.hash = '#/dashboard/billing';
                }}
              >
                Manage your subscription in Billing
              </a>
            </>
          ) : (
            <>
              {/* Discount code input */}
              <div className="relative mb-3">
                <Tag size={15} className="absolute left-4 top-1/2 -translate-y-1/2 text-muted-foreground" />
                <input
                  type="text"
                  value={promoCode}
                  onChange={e => setPromoCode(e.target.value)}
                  placeholder="Discount code"
                  className="h-12 w-full rounded-full border border-transparent bg-secondary pl-10 pr-4 text-sm text-foreground placeholder:text-muted-foreground focus:border-primary/50 focus:bg-card focus:outline-none"
                  data-testid="promo-code-input"
                />
              </div>
              <button
                onClick={handleUpgrade}
                disabled={loading}
                className="mt-auto flex h-12 w-full items-center justify-center gap-2 rounded-full bg-primary text-[15px] font-semibold text-primary-foreground shadow-soft transition-transform duration-200 ease-spring active:scale-[0.98] disabled:pointer-events-none disabled:opacity-60"
                data-testid="btn-upgrade"
              >
                {loading && <Loader2 size={16} className="animate-spin" />}
                {loading ? 'Starting checkout...' : 'Upgrade to Pro'}
              </button>
              {error && (
                <p className="mt-3 text-center text-xs text-destructive" data-testid="upgrade-error">{error}</p>
              )}
            </>
          )}
        </div>
      </div>

      {/* What each plan gets: cards on a phone, a table from md. */}
      <section className="mt-14" aria-labelledby="compare-heading">
        <h2 id="compare-heading" className="mb-5 text-2xl font-semibold tracking-tight text-foreground">What you get</h2>
        <div className="surface hidden overflow-hidden md:block" data-testid="compare-table">
          <div className="grid grid-cols-[1.2fr_1fr_1.3fr] gap-4 border-b border-border bg-secondary/60 px-6 py-3 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
            <span>Feature</span><span>Free</span><span className="text-primary-bright">Pro</span>
          </div>
          {ROWS.map(r => (
            <div key={r.name} className="grid grid-cols-[1.2fr_1fr_1.3fr] items-start gap-4 border-b border-border/70 px-6 py-4 text-sm last:border-0">
              <span className="font-medium text-foreground">{r.name}</span>
              <span className={r.free ? 'text-foreground/85' : 'text-muted-foreground'}>
                {r.free || <Minus size={16} className="text-muted-foreground/60" aria-label="Not included" />}
              </span>
              <span className="flex items-start gap-2 text-foreground">
                <Check size={15} className="mt-0.5 flex-shrink-0 text-primary" />{r.pro}
              </span>
            </div>
          ))}
        </div>
        <div className="space-y-3 md:hidden" data-testid="compare-cards">
          {ROWS.map(r => (
            <div key={r.name} className="surface p-5">
              <p className="mb-3 text-[15px] font-semibold text-foreground">{r.name}</p>
              <div className="space-y-2 text-sm">
                <p className="flex gap-3"><span className="w-10 flex-shrink-0 text-xs font-semibold uppercase tracking-wider text-muted-foreground">Free</span><span className={r.free ? 'text-foreground/85' : 'text-muted-foreground'}>{r.free || 'Not included'}</span></p>
                <p className="flex gap-3"><span className="w-10 flex-shrink-0 text-xs font-semibold uppercase tracking-wider text-primary-bright">Pro</span><span className="text-foreground">{r.pro}</span></p>
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* The comparison, on the page where the decision gets made. */}
      <div className="surface mx-auto mt-12 max-w-3xl overflow-hidden" data-testid="price-comparison">
        <div className="border-b border-border px-6 py-4">
          <p className="text-[15px] font-semibold text-foreground">What the other tools charge to start</p>
          <p className="mt-0.5 text-xs text-muted-foreground">
            Kalodata and FastMoss are alternatives. The prices are not a combined bill.
          </p>
        </div>
        <table className="w-full text-sm">
          <tbody>
            {COMPARISON.map(c => (
              <tr key={c.them} className="border-b border-border/60">
                <td className="py-3.5 pl-6 pr-3 text-muted-foreground md:whitespace-nowrap">{c.what}</td>
                <td className="px-3 py-3.5 text-foreground md:whitespace-nowrap">{c.them}</td>
                <td className="whitespace-nowrap py-3.5 pr-6 text-right font-mono text-foreground">{c.price}</td>
              </tr>
            ))}
            <tr>
              <td className="py-3.5 pl-6 pr-3 font-semibold text-foreground md:whitespace-nowrap">TikBase Pro</td>
              <td className="px-3 py-3.5 text-muted-foreground md:whitespace-nowrap">one login</td>
              <td className="whitespace-nowrap py-3.5 pr-6 text-right font-mono font-bold text-primary-bright">$44.99/mo</td>
            </tr>
          </tbody>
        </table>
        <p className="border-t border-border px-6 py-3 text-xs text-muted-foreground">
          Published list prices, checked 2026-11-12. Kalodata Starter is $59.90/mo billed monthly. FastMoss Basic is $49/mo after a lower first month.
        </p>
      </div>

      {/* Manage existing subscription */}
      <div className="mt-8 text-center">
        <a
          href="#/dashboard/billing"
          className="inline-flex min-h-11 items-center text-sm text-muted-foreground no-underline transition-colors hover:text-foreground"
          onClick={(e) => {
            e.preventDefault();
            window.location.hash = '#/dashboard/billing';
          }}
        >
          Already subscribed?&nbsp;<span className="font-medium text-primary-bright">Manage your subscription</span>
        </a>
      </div>
    </div>
  );
}
