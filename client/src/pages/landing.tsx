import { useEffect } from 'react';
import { Link } from 'wouter';
import { motion } from 'framer-motion';
import { Check, ChevronDown, ShoppingBag, Play, Users, BarChart3, Smartphone } from 'lucide-react';
import { LogoMark } from '@/components/AppSidebar';
import { SiteFooter } from '@/components/SiteShell';
import { Reveal, SPRING_SOFT } from '@/components/Reveal';
import { NICHES_NO_ALL } from '@/lib/supabase';

function scrollTo(id: string) {
  document.getElementById(id)?.scrollIntoView({ behavior: 'smooth' });
}

const CATEGORY_COUNT = NICHES_NO_ALL.length;

/** Screens are real captures of the app showing real TikTok Shop data (photos, covers and avatars come through /api/thumb and /api/avatar); the caption says so. */
function Shot({ src, alt, w, h, className = '', priority = false, zoomPhone = true }: { src: string; alt: string; w: number; h: number; className?: string; priority?: boolean; zoomPhone?: boolean }) {
  return (
    <div className={`overflow-hidden rounded-2xl border border-border/80 bg-card shadow-float md:rounded-3xl ${className}`}>
      {/* On a phone the wide screenshot is shown at 165% width, anchored left, so
          the cards read at a legible size instead of a shrunken full screen. */}
      <img
        src={src}
        alt={alt}
        width={w}
        height={h}
        loading={priority ? 'eager' : 'lazy'}
        decoding="async"
        className={`block h-auto ${zoomPhone ? 'w-[165%] max-w-none md:w-full md:max-w-full' : 'w-full'}`}
      />
    </div>
  );
}

function Feature({
  id, eyebrow, icon: Icon, title, body, bullets, shot, flip = false,
}: {
  id?: string; eyebrow: string; icon: typeof ShoppingBag; title: string; body: string; bullets: string[];
  shot: React.ReactNode; flip?: boolean;
}) {
  return (
    <section id={id} className="px-6 py-16 md:py-28">
      <div className={`mx-auto grid max-w-6xl items-center gap-10 md:gap-16 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)] ${flip ? 'lg:[&>*:first-child]:order-2' : ''}`}>
        <Reveal>
          <p className="eyebrow mb-4 flex items-center gap-2 text-primary-bright"><Icon size={14} />{eyebrow}</p>
          <h2 className="headline text-foreground">{title}</h2>
          <p className="mt-5 text-lg leading-relaxed text-muted-foreground">{body}</p>
          <ul className="mt-6 space-y-3">
            {bullets.map(b => (
              <li key={b} className="flex gap-3 text-[15px] text-foreground/90">
                <Check size={18} className="mt-0.5 flex-shrink-0 text-primary" />{b}
              </li>
            ))}
          </ul>
        </Reveal>
        <Reveal delay={0.08} y={28}>{shot}</Reveal>
      </div>
    </section>
  );
}

const FAQ = [
  {
    q: 'How accurate is the sales data?',
    a: 'Sales figures are estimates, and the app says which kind each one is. Where we hold daily snapshots of TikTok Shop’s sold counter, revenue comes from the change between snapshots and carries a violet dot (measured). Where we do not have enough history yet, it is modeled from video views and the category’s typical price and carries an amber dot (modeled), with an error band when we have one. Nothing here is a shop’s own payout data.',
  },
  {
    q: 'How often is it updated?',
    a: 'The catalogue and rankings are rebuilt on a nightly refresh when collection credits allow. It is not live or real-time. The footer shows the date of the last completed refresh.',
  },
  {
    q: 'What do I get on the free plan?',
    a: 'A real slice, not a teaser: the top 10 products and videos for the last 7 days, the top 5 creators, search across products, creators and shops, saved items, and the 7-day and 30-day sales estimates on every row. Pro adds the full lists, every category and timeframe, growth and sales charts, CSV export and video scripts.',
  },
  {
    q: 'Can I look up a specific brand or creator?',
    a: 'Yes. Search any product, creator or shop and open its page. Free shows the first three products, Pro shows the full catalogue. There are no alerts or watchlists yet. Saved keeps your own shortlist of products and videos.',
  },
  {
    q: 'Can I export the data?',
    a: 'Yes, on Pro. Any product view downloads as a CSV file.',
  },
  {
    q: 'Can I cancel anytime?',
    a: 'Yes. Cancel from the Billing page, or from your Apple account settings if you subscribed in the iPhone app. Signing up for the free plan needs no card.',
  },
  {
    q: 'Where does the data come from?',
    a: 'Publicly available TikTok Shop listings and videos. TikBase is independent and is not affiliated with TikTok.',
  },
];

export default function LandingPage({ scrollToId }: { scrollToId?: string } = {}) {
  // /pricing reuses this page and lands on its pricing section, so there is one
  // copy of the plans and prices, not two.
  useEffect(() => {
    if (!scrollToId) return;
    const t = window.setTimeout(() => scrollTo(scrollToId), 50);
    return () => window.clearTimeout(t);
  }, [scrollToId]);
  return (
    <div className="min-h-[100dvh] bg-background text-foreground selection:bg-primary selection:text-primary-foreground">
      {/* Nav */}
      <nav className="glass glass-hairline fixed inset-x-0 top-0 z-50 border-b pt-[env(safe-area-inset-top)]" aria-label="Site">
        <div className="mx-auto flex h-14 max-w-6xl items-center justify-between px-5 md:h-16 md:px-6">
          <Link href="/" className="flex min-h-11 items-center gap-2.5 no-underline">
            <LogoMark className="h-7 w-7 text-xs" />
            <span className="text-[17px] font-semibold tracking-tight text-foreground">TikBase</span>
          </Link>
          <div className="hidden items-center gap-8 text-sm md:flex">
            {[['features', 'Features'], ['pricing', 'Pricing'], ['faq', 'FAQ']].map(([id, label]) => (
              <button key={id} onClick={() => scrollTo(id)} className="min-h-11 cursor-pointer border-none bg-transparent text-muted-foreground transition-colors hover:text-foreground">{label}</button>
            ))}
          </div>
          <div className="flex items-center gap-1.5">
            <Link href="/login" className="inline-flex min-h-11 items-center px-3 text-sm text-muted-foreground no-underline transition-colors hover:text-foreground">Log in</Link>
            <Link href="/signup" className="inline-flex h-11 items-center rounded-full bg-primary px-5 text-sm font-semibold text-primary-foreground no-underline shadow-soft transition-transform duration-200 ease-spring active:scale-[0.97]">Start free</Link>
          </div>
        </div>
      </nav>

      <main>
        {/* Hero */}
        <section className="relative overflow-hidden px-6 pb-8 pt-32 md:pb-16 md:pt-44">
          <div className="pointer-events-none absolute inset-x-0 top-0 h-[560px] bg-gradient-to-b from-primary/12 via-primary/[0.04] to-transparent" aria-hidden="true" />
          <div className="relative mx-auto flex max-w-6xl flex-col items-center text-center">
            <motion.p initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={SPRING_SOFT} className="eyebrow mb-5">TikTok Shop research for affiliates</motion.p>
            <motion.h1 initial={{ opacity: 0, y: 18 }} animate={{ opacity: 1, y: 0 }} transition={{ ...SPRING_SOFT, delay: 0.05 }} className="display max-w-4xl text-balance text-foreground">
              See what is selling.<br />Then sell it.
            </motion.h1>
            <motion.p initial={{ opacity: 0, y: 18 }} animate={{ opacity: 1, y: 0 }} transition={{ ...SPRING_SOFT, delay: 0.12 }} className="mt-6 max-w-2xl text-xl leading-relaxed text-muted-foreground">
              Products, creators and videos in one clean place. Rankings are rebuilt every night, so you start the day with a fresh list.
            </motion.p>
            <motion.div initial={{ opacity: 0, y: 18 }} animate={{ opacity: 1, y: 0 }} transition={{ ...SPRING_SOFT, delay: 0.2 }} className="mt-9 flex flex-col items-center gap-3">
              <Link href="/signup" className="inline-flex h-14 items-center rounded-full bg-primary px-10 text-lg font-semibold text-primary-foreground no-underline shadow-lift transition-transform duration-200 ease-spring hover:scale-[1.02] active:scale-[0.97]">Start free</Link>
              <span className="font-mono text-sm text-muted-foreground">Pro is $44.99/mo</span>
            </motion.div>
            <motion.div initial={{ opacity: 0, y: 40 }} animate={{ opacity: 1, y: 0 }} transition={{ ...SPRING_SOFT, delay: 0.3 }} className="relative mt-14 w-full max-w-5xl md:mt-20">
              <div className="absolute -inset-x-10 -bottom-10 top-10 -z-10 rounded-full bg-primary/15 blur-[100px]" aria-hidden="true" />
              <Shot src="/marketing/hero.webp" alt="The TikBase Top Videos wall: real video covers with view counts and creator avatars" w={1800} h={1398} priority zoomPhone={false} className="hidden md:block" />
              <Shot src="/marketing/phone-hero.webp" alt="TikBase on a phone: a two-column wall of real video covers with views and creators" w={780} h={1400} priority zoomPhone={false} className="mx-auto w-[78%] max-w-[300px] md:hidden" />
            </motion.div>
            <p className="mt-4 text-xs text-muted-foreground">Screens show real TikTok Shop data from TikBase, captured December 2026.</p>
          </div>
        </section>

        {/* Prices side by side. Not a sum: Kalodata and FastMoss are
            alternatives, and adding them would describe a bill nobody pays.
            Checked 2026-11-12, logged in, US. Kalodata Starter is $59.90/mo
            billed monthly. FastMoss Basic is $49/mo after a lower first month. */}
        <section className="px-6 py-16 md:py-24" aria-labelledby="price-heading">
          <div className="mx-auto max-w-5xl text-center">
            <h2 id="price-heading" className="headline">The same research, for less.</h2>
            <p className="mx-auto mt-4 max-w-xl text-lg text-muted-foreground">Entry plans, side by side. These are alternatives, not a combined bill.</p>
            <div className="mt-12 grid gap-4 md:grid-cols-3" data-testid="landing-comparison">
              {[
                { name: 'Kalodata Starter', price: '$59.90', note: 'per month, billed monthly' },
                { name: 'FastMoss Basic', price: '$49', note: 'per month, after a lower first month' },
                { name: 'TikBase Pro', price: '$44.99', note: 'per month, free plan available', hero: true },
              ].map(c => (
                <div key={c.name} className={`rounded-3xl p-8 text-left ${c.hero ? 'border-2 border-primary/60 bg-card shadow-lift' : 'surface'}`}>
                  <p className={`text-sm font-medium ${c.hero ? 'text-primary-bright' : 'text-muted-foreground'}`}>{c.name}</p>
                  <p className={`num-xl mt-4 ${c.hero ? 'text-foreground' : 'text-foreground/80'}`}>{c.price}<span className="ml-1 text-base font-medium text-muted-foreground">/mo</span></p>
                  <p className="mt-2 text-sm text-muted-foreground">{c.note}</p>
                </div>
              ))}
            </div>
            <p className="mt-5 text-xs text-muted-foreground">Published list prices, checked 2026-11-12. Kalodata Starter is $59.90/mo billed monthly. FastMoss Basic is $49/mo after a lower first month.</p>
          </div>
        </section>

        <div id="features" />
        <Feature
          eyebrow="Products" icon={ShoppingBag}
          title="Every product, as a picture first."
          body="A clean grid of what is selling, with the price, this week's sales and the growth trend on every card. Switch to the table when you want every column."
          bullets={['Sales this week and this month on every card', 'Opportunity badges: proven demand, few creators', `${CATEGORY_COUNT} categories as one swipe of chips`]}
          shot={<Shot src="/marketing/products.webp" alt="A grid of real product photos with price, sales this week and a trend chip" w={1600} h={970} />}
        />
        <div className="bg-secondary/50">
          <Feature
            flip
            eyebrow="Videos" icon={Play}
            title="The videos doing the work."
            body="A tall, TikTok-style wall of the most-viewed videos selling a product, with views and views per day on the cover. Tap one for the creator and the product behind it."
            bullets={['Ranked by views, with views per day when available', 'Open any video for the creator and product', 'Save the ones worth copying']}
            shot={<Shot src="/marketing/videos.webp" alt="A wall of real vertical video covers with view counts and creator avatars" w={1600} h={969} />}
          />
        </div>
        <Feature
          eyebrow="Product pages" icon={BarChart3}
          title="One product, the whole story."
          body="A big photo, the price, the numbers that matter, a daily sales chart, who is promoting it and the videos that are working."
          bullets={['Estimated 30-day sales, labeled measured or modeled', 'Daily units sold chart and growth against the prior period', 'Top creators and top videos for the product']}
          shot={<Shot src="/marketing/product-detail.webp" alt="A product page with a large real product photo, price, total sold and rating" w={1600} h={845} />}
        />
        <div className="bg-secondary/50">
          <Feature
            flip
            eyebrow="Creators" icon={Users}
            title="Know who moves what."
            body="A leaderboard of creators ranked by modeled sales influence, with the products they promote shown as pictures. It is an attribution model, and the app says so."
            bullets={['Modeled GMV with a measured-share indicator', 'The products each creator promotes, at a glance', 'Open any creator for their products and top videos']}
            shot={<Shot src="/marketing/creators.webp" alt="Creator leaderboard cards with real avatars, modeled sales and product thumbnails" w={1600} h={770} />}
          />
        </div>
        <section className="px-6 py-16 md:py-28">
          <div className="mx-auto grid max-w-6xl items-center gap-12 lg:grid-cols-2">
            <Reveal className="lg:pl-8">
              <p className="eyebrow mb-4 flex items-center gap-2 text-primary-bright"><Smartphone size={14} />On your phone</p>
              <h2 className="headline">Built for the thumb.</h2>
              <p className="mt-5 text-lg leading-relaxed text-muted-foreground">A tab bar at the bottom, a search bar that stays put, chips you swipe, and filters in a sheet. It works the way the apps you already use do.</p>
              <ul className="mt-6 space-y-3">
                {['Two-column product cards with big photos', 'Filters in a bottom sheet', 'Dark by default, light whenever you want it'].map(b => (
                  <li key={b} className="flex gap-3 text-[15px] text-foreground/90"><Check size={18} className="mt-0.5 flex-shrink-0 text-primary" />{b}</li>
                ))}
              </ul>
            </Reveal>
            <Reveal delay={0.08} y={28} className="flex justify-center gap-4 md:gap-6">
              <Shot src="/marketing/phone-products.webp" alt="TikBase on a phone: real product photos in two columns with a tab bar" w={780} h={1400} zoomPhone={false} className="w-[46%] max-w-[260px]" />
              <Shot src="/marketing/phone-videos.webp" alt="TikBase on a phone: real vertical video covers" w={780} h={1400} zoomPhone={false} className="mt-10 w-[46%] max-w-[260px]" />
            </Reveal>
          </div>
        </section>

        {/* Pricing */}
        <section id="pricing" className="bg-secondary/50 px-6 py-20 md:py-28">
          <div className="mx-auto max-w-5xl">
            <div className="mb-14 text-center">
              <h2 className="headline">Start free. Upgrade when you are ready.</h2>
              <p className="mt-4 text-lg text-muted-foreground">No card to sign up. Cancel Pro any time.</p>
            </div>
            <div className="mx-auto grid max-w-4xl gap-5 md:grid-cols-2">
              <div className="surface flex flex-col rounded-3xl p-8 md:p-10">
                <p className="text-xl font-semibold">Free</p>
                <p className="num-xl mt-4">$0<span className="ml-1 text-base font-medium text-muted-foreground">/mo</span></p>
                <ul className="mb-10 mt-8 space-y-3.5 text-[15px]">
                  {['Top 10 products and videos, last 7 days', 'Top 5 creators', '7-day and 30-day sales estimates', 'Search products, creators and shops', 'Saved products and videos'].map(t => (
                    <li key={t} className="flex gap-3"><Check size={18} className="mt-0.5 flex-shrink-0 text-primary" />{t}</li>
                  ))}
                </ul>
                <Link href="/signup" className="mt-auto inline-flex h-12 items-center justify-center rounded-full border border-border text-[15px] font-semibold text-foreground no-underline transition-colors hover:bg-secondary">Start free</Link>
              </div>
              <div className="relative flex flex-col rounded-3xl border-2 border-primary/60 bg-card p-8 shadow-lift md:p-10">
                <span className="absolute -top-3 left-8 rounded-full bg-primary px-3 py-1 text-[11px] font-bold uppercase tracking-wider text-primary-foreground">Most popular</span>
                <p className="text-xl font-semibold">Pro</p>
                <p className="num-xl mt-4 text-primary-bright">$44.99<span className="ml-1 text-base font-medium text-muted-foreground">/mo</span></p>
                <p className="mt-1 text-sm text-muted-foreground">or $31.49/mo billed yearly, save 30%</p>
                <ul className="mb-10 mt-8 space-y-3.5 text-[15px]">
                  {[`Top 400 products per category, all ${CATEGORY_COUNT} categories`, 'Every timeframe, 7 days to 1 year', 'Growth, trends and daily sales charts', 'CSV export of any view', 'Full creator, brand and product pages', 'Video scripts'].map(t => (
                    <li key={t} className="flex gap-3"><Check size={18} className="mt-0.5 flex-shrink-0 text-primary" />{t}</li>
                  ))}
                </ul>
                <Link href="/signup" className="mt-auto inline-flex h-12 items-center justify-center rounded-full bg-primary text-[15px] font-semibold text-primary-foreground no-underline shadow-soft transition-transform duration-200 ease-spring active:scale-[0.98]">Start free</Link>
                <p className="mt-3 text-center text-xs text-muted-foreground">Upgrade to Pro from inside the app.</p>
              </div>
            </div>
          </div>
        </section>

        {/* FAQ */}
        <section id="faq" className="px-6 py-20 md:py-28">
          <div className="mx-auto max-w-3xl">
            <h2 className="headline mb-12 text-center">Questions, answered.</h2>
            <div className="surface divide-y divide-border overflow-hidden rounded-3xl">
              {FAQ.map(item => (
                <details key={item.q} className="group px-6 py-1 md:px-8">
                  <summary className="flex min-h-16 cursor-pointer list-none items-center justify-between gap-4 text-left text-[17px] font-semibold tracking-tight [&::-webkit-details-marker]:hidden">
                    {item.q}
                    <ChevronDown size={20} className="flex-shrink-0 text-muted-foreground transition-transform duration-300 group-open:rotate-180" />
                  </summary>
                  <p className="pb-6 pr-8 text-[15px] leading-relaxed text-muted-foreground">{item.a}</p>
                </details>
              ))}
            </div>
          </div>
        </section>

        {/* Closing */}
        <section className="px-6 pb-24 md:pb-32">
          <div className="relative mx-auto max-w-5xl overflow-hidden rounded-[2rem] bg-gradient-to-br from-primary/90 to-primary px-8 py-16 text-center md:py-24">
            <div className="pointer-events-none absolute -right-20 -top-20 h-72 w-72 rounded-full bg-on-media/15 blur-3xl" aria-hidden="true" />
            <h2 className="headline relative text-primary-foreground">Start with what is already selling.</h2>
            <Link href="/signup" className="relative mt-8 inline-flex h-14 items-center rounded-full bg-background px-10 text-lg font-semibold text-foreground no-underline shadow-lift transition-transform duration-200 ease-spring hover:scale-[1.02] active:scale-[0.97]">Start free</Link>
            <p className="relative mt-3 font-mono text-sm text-primary-foreground/80">Pro is $44.99/mo</p>
          </div>
        </section>
      </main>

      <SiteFooter />
    </div>
  );
}
