import { useState } from 'react';
import { useSubscription } from '@/hooks/use-subscription';
import { useAuth } from '@/lib/auth';
import { X, Lock, TrendingUp, BarChart3, Zap, Tag, Loader2 } from 'lucide-react';

const FEATURE_MESSAGES: Record<string, string> = {
  top_videos: 'Unlock the full video ranking, not just the top 10',
  category_filter: 'Unlock category filtering to find trending products in specific niches',
  videos_101: 'Unlock every ranked video beyond the top 10',
  timeframe: "Unlock all timeframes to see what's trending this week, month, and year",
  product_detail: 'Unlock detailed product analytics and insights',
  presets: 'Unlock opportunity views: High Potential Affiliate, Rapid Growth and New to TikBase',
  trends: 'Unlock growth and sales-trend columns, measured from daily sales snapshots',
  export: 'Unlock CSV export of any product view',
  product_chart: 'Unlock the product sales chart and the full creator breakdown',
  video_detail: 'Unlock full video analytics and creator data',
  scripts: 'Unlock every hook, every category and the script writer',
  default: 'Unlock full access to TikBase analytics',
};

export function PaywallModal() {
  const { paywallVisible, paywallFeature, closePaywall, markStripeOpened } = useSubscription();
  const { user, session } = useAuth();
  const [promoCode, setPromoCode] = useState('');
  const [loadingPlan, setLoadingPlan] = useState<'monthly' | 'annual' | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function handleCheckout(plan: 'monthly' | 'annual') {
    if (!user?.id || !session?.access_token || loadingPlan) return;
    setLoadingPlan(plan);
    setError(null);
    try {
      const res = await fetch('/api/create-checkout-session', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${session.access_token}`,
        },
        body: JSON.stringify({
          plan,
          email: user.email,
          ...(promoCode.trim() ? { promo_code: promoCode.trim() } : {}),
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.url) {
        // `message` is the sentence for a person (e.g. already subscribed).
        throw new Error(data.message || data.error || 'Failed to start checkout');
      }
      markStripeOpened();
      window.location.href = data.url;
    } catch (e: any) {
      setError(e.message || 'Something went wrong');
      setLoadingPlan(null);
    }
  }

  if (!paywallVisible) return null;

  const message = FEATURE_MESSAGES[paywallFeature || 'default'] || FEATURE_MESSAGES.default;

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-scrim/50 backdrop-blur-sm sm:items-center animate-in fade-in-0"
      onClick={closePaywall}
      role="dialog"
      aria-modal="true"
      aria-label="Upgrade to TikBase Pro"
    >
      <div
        className="relative max-h-[92dvh] w-full max-w-md overflow-y-auto rounded-t-3xl border border-popover-border bg-popover p-6 pb-[calc(1.5rem+env(safe-area-inset-bottom))] shadow-float animate-in slide-in-from-bottom-8 duration-300 sm:mx-4 sm:rounded-3xl sm:p-8"
        onClick={e => e.stopPropagation()}
      >
        <button
          onClick={closePaywall}
          aria-label="Close"
          className="absolute top-1 right-1 h-11 w-11 flex items-center justify-center text-muted-foreground hover:text-foreground transition-colors"
        >
          <X size={18} />
        </button>

        <div className="text-center mb-6">
          <div className="w-14 h-14 rounded-full bg-primary/12 flex items-center justify-center mx-auto mb-4">
            <Lock size={24} className="text-primary-bright" />
          </div>
          <h2 className="text-2xl font-bold tracking-tight text-foreground mb-2">Upgrade to TikBase Pro</h2>
          <p className="text-sm text-muted-foreground">{message}</p>
        </div>

        <div className="space-y-3 mb-6">
          <div className="flex items-center gap-3 text-sm text-foreground">
            <TrendingUp size={16} className="text-primary-bright flex-shrink-0" />
            <span>Top 400 products and 300 videos per category</span>
          </div>
          <div className="flex items-center gap-3 text-sm text-foreground">
            <BarChart3 size={16} className="text-primary-bright flex-shrink-0" />
            <span>All timeframes, 1 week to 1 year</span>
          </div>
          <div className="flex items-center gap-3 text-sm text-foreground">
            <Zap size={16} className="text-primary-bright flex-shrink-0" />
            <span>Growth, daily sales chart and CSV export</span>
          </div>
        </div>

        {/* Discount code */}
        <div className="mb-4">
          <div className="relative">
            <Tag size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
            <input
              type="text"
              value={promoCode}
              onChange={e => setPromoCode(e.target.value)}
              placeholder="Discount code"
              className="w-full h-12 pl-10 pr-4 rounded-full text-sm border border-transparent bg-secondary text-foreground placeholder:text-muted-foreground focus:outline-none focus:border-primary/50 focus:bg-card"
            />
          </div>
        </div>

        <div className="space-y-3">
          <button
            onClick={() => handleCheckout('monthly')}
            disabled={loadingPlan !== null}
            className="flex items-center justify-center gap-2 w-full h-12 rounded-full text-center font-semibold text-[15px] shadow-soft transition-transform duration-200 ease-spring active:scale-[0.98] disabled:opacity-60 bg-primary text-primary-foreground"
          >
            {loadingPlan === 'monthly' && <Loader2 size={14} className="animate-spin" />}
            $44.99/month
          </button>
          <button
            onClick={() => handleCheckout('annual')}
            disabled={loadingPlan !== null}
            className="flex items-center justify-center gap-2 w-full h-12 rounded-full border border-primary/60 text-primary-bright text-center font-semibold text-[15px] hover:bg-primary/10 transition-colors disabled:opacity-60"
          >
            {loadingPlan === 'annual' && <Loader2 size={14} className="animate-spin" />}
            $31.49/month, billed yearly (save 30%)
          </button>
        </div>

        {error && (
          <p className="text-xs text-destructive text-center mt-3">{error}</p>
        )}

        <p className="text-xs text-muted-foreground text-center mt-4">
          Cancel anytime from Billing.
        </p>
      </div>
    </div>
  );
}
