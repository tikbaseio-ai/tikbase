import { useEffect, useState } from 'react';
import { Link, useLocation } from 'wouter';
import { motion } from 'framer-motion';
import { Play, ShoppingBag, Users, Bookmark, Ellipsis, LogOut } from 'lucide-react';
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetTrigger } from '@/components/ui/sheet';
import { useAuth } from '@/lib/auth';
import { NAV_ITEMS, BOTTOM_ITEMS, isNavActive, ThemeToggle } from '@/components/AppSidebar';
import { SPRING } from '@/components/Reveal';
import { WIDE_QUERY } from '@/lib/scroll-reset';

/** The four places used every session. Everything else lives under More. */
const TABS = [
  { path: '/dashboard/videos', label: 'Videos', icon: Play },
  { path: '/dashboard/products', label: 'Products', icon: ShoppingBag },
  { path: '/dashboard/creators', label: 'Creators', icon: Users },
  { path: '/dashboard/saved', label: 'Saved', icon: Bookmark },
];

const tabClass = (active: boolean) =>
  `relative flex-1 min-w-0 min-h-[49px] flex flex-col items-center justify-center gap-0.5 pt-1.5 text-[10.5px] font-medium tracking-[0.01em] no-underline transition-colors duration-200 border-none bg-transparent cursor-pointer ${
    active ? 'text-primary-bright' : 'text-muted-foreground'
  }`;

function TabGlyph({ active, children }: { active: boolean; children: React.ReactNode }) {
  return (
    <span className="relative flex h-7 w-12 items-center justify-center">
      {active && (
        <motion.span
          layoutId="tab-pill"
          transition={SPRING}
          className="absolute inset-0 rounded-full bg-primary/12"
          aria-hidden="true"
        />
      )}
      <span className="relative">{children}</span>
    </span>
  );
}

/**
 * Bottom tab bar, below md. A translucent, blurred bar that reads as a native
 * iOS tab bar: 49pt of tappable height above the home-indicator inset, a clear
 * active state, and every tab wider than 44px. Overflow destinations (Overview,
 * plans, billing, settings, theme, log out) sit behind More.
 */
export default function MobileNav() {
  const [location] = useLocation();
  const { signOut } = useAuth();
  const [moreOpen, setMoreOpen] = useState(false);

  // The sheet is portalled out of this md:hidden nav, so widening the window
  // (rotating a tablet, resizing a browser) left it open over the desktop layout.
  useEffect(() => {
    const mq = window.matchMedia(WIDE_QUERY);
    const close = () => { if (mq.matches) setMoreOpen(false); };
    close();
    mq.addEventListener('change', close);
    return () => mq.removeEventListener('change', close);
  }, []);
  useEffect(() => { setMoreOpen(false); }, [location]);

  const moreItems = [
    ...NAV_ITEMS.filter(i => !TABS.some(t => t.path === i.path)),
    ...BOTTOM_ITEMS,
  ];
  const moreActive = moreItems.some(i => isNavActive(location, i.path));

  return (
    <nav
      aria-label="Main"
      className="md:hidden fixed bottom-0 inset-x-0 z-40 glass border-t glass-hairline pb-[env(safe-area-inset-bottom)]"
      data-testid="mobile-nav"
    >
      <div className="flex">
        {TABS.map(t => {
          const active = isNavActive(location, t.path);
          return (
            <Link
              key={t.path}
              href={t.path}
              className={tabClass(active)}
              aria-current={active ? 'page' : undefined}
              data-testid={`mobilenav-${t.label.toLowerCase()}`}
            >
              <TabGlyph active={active}><t.icon size={21} strokeWidth={active ? 2.25 : 1.75} /></TabGlyph>
              {t.label}
            </Link>
          );
        })}
        <Sheet open={moreOpen} onOpenChange={setMoreOpen}>
          <SheetTrigger asChild>
            <button type="button" className={tabClass(moreActive)} data-testid="mobilenav-more">
              <TabGlyph active={moreActive}><Ellipsis size={21} strokeWidth={moreActive ? 2.25 : 1.75} /></TabGlyph>
              More
            </button>
          </SheetTrigger>
          <SheetContent
            side="bottom"
            className="rounded-t-3xl px-3 pt-3 pb-[calc(1rem+env(safe-area-inset-bottom))]"
          >
            <div className="mx-auto mb-3 h-1 w-10 rounded-full bg-muted-foreground/30" aria-hidden="true" />
            <SheetHeader className="px-2 mb-2 text-left">
              <SheetTitle className="text-xl tracking-tight">More</SheetTitle>
            </SheetHeader>
            <div className="flex flex-col">
              {moreItems.map(item => {
                const active = isNavActive(location, item.path);
                return (
                  <Link
                    key={item.path}
                    href={item.path}
                    onClick={() => setMoreOpen(false)}
                    className={`h-12 px-3 rounded-xl flex items-center gap-3 text-[15px] font-medium no-underline ${
                      active ? 'bg-primary/12 text-primary-bright' : 'text-foreground'
                    }`}
                    data-testid={`more-${item.label.toLowerCase()}`}
                  >
                    <item.icon size={19} strokeWidth={1.75} />
                    {item.label}
                  </Link>
                );
              })}
              <div className="flex items-center justify-between px-3 h-12">
                <span className="text-[15px] font-medium">Appearance</span>
                <ThemeToggle />
              </div>
              <button
                type="button"
                onClick={() => { setMoreOpen(false); signOut(); }}
                className="h-12 px-3 rounded-xl flex items-center gap-3 text-[15px] font-medium text-muted-foreground border-none bg-transparent cursor-pointer text-left"
                data-testid="more-logout"
              >
                <LogOut size={19} strokeWidth={1.75} />
                Log out
              </button>
            </div>
          </SheetContent>
        </Sheet>
      </div>
    </nav>
  );
}
