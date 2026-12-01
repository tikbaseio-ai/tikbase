import { useState } from 'react';
import { Link, useLocation } from 'wouter';
import { Play, Package, Trophy, Bookmark, Menu, LogOut } from 'lucide-react';
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetTrigger } from '@/components/ui/sheet';
import { useAuth } from '@/lib/auth';
import { NAV_ITEMS, BOTTOM_ITEMS, isNavActive } from '@/components/AppSidebar';

/** The four places used every session. Everything else lives under More. */
const TABS = [
  { path: '/dashboard', label: 'Videos', icon: Play },
  { path: '/dashboard/products', label: 'Products', icon: Package },
  { path: '/dashboard/creators', label: 'Affiliates', icon: Trophy },
  { path: '/dashboard/saved', label: 'Saved', icon: Bookmark },
];

const tabClass = (active: boolean) =>
  `flex-1 min-w-0 h-full flex flex-col items-center justify-center gap-1 text-[11px] font-medium no-underline transition-colors border-none bg-transparent cursor-pointer ${
    active ? 'text-primary-bright' : 'text-muted-foreground'
  }`;

/**
 * Bottom tab bar, below md. Thumb-reachable, always visible, and every tab is
 * a full-height 64px target. The tab labels are the destinations' real names,
 * so nothing has to be learned. Overflow destinations (Overview, plans,
 * billing, settings, log out) sit behind More rather than in a hidden drawer.
 */
export default function MobileNav() {
  const [location] = useLocation();
  const { signOut } = useAuth();
  const [moreOpen, setMoreOpen] = useState(false);

  const moreItems = [
    ...NAV_ITEMS.filter(i => !TABS.some(t => t.path === i.path)),
    ...BOTTOM_ITEMS,
  ];
  const moreActive = moreItems.some(i => isNavActive(location, i.path));

  return (
    <nav
      aria-label="Main"
      className="md:hidden fixed bottom-0 inset-x-0 z-40 bg-sidebar border-t border-border pb-[env(safe-area-inset-bottom)]"
      data-testid="mobile-nav"
    >
      <div className="flex h-16">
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
              <t.icon size={20} strokeWidth={active ? 2.25 : 1.75} />
              {t.label}
            </Link>
          );
        })}
        <Sheet open={moreOpen} onOpenChange={setMoreOpen}>
          <SheetTrigger asChild>
            <button type="button" className={tabClass(moreActive)} data-testid="mobilenav-more">
              <Menu size={20} strokeWidth={moreActive ? 2.25 : 1.75} />
              More
            </button>
          </SheetTrigger>
          <SheetContent
            side="bottom"
            className="rounded-t-2xl px-3 pt-5 pb-[calc(1rem+env(safe-area-inset-bottom))]"
          >
            <SheetHeader className="px-2 mb-2 text-left">
              <SheetTitle className="text-base">More</SheetTitle>
            </SheetHeader>
            <div className="flex flex-col">
              {moreItems.map(item => {
                const active = isNavActive(location, item.path);
                return (
                  <Link
                    key={item.path}
                    href={item.path}
                    onClick={() => setMoreOpen(false)}
                    className={`h-12 px-3 rounded-lg flex items-center gap-3 text-sm font-medium no-underline ${
                      active ? 'bg-primary/10 text-primary-bright' : 'text-foreground'
                    }`}
                    data-testid={`more-${item.label.toLowerCase()}`}
                  >
                    <item.icon size={18} strokeWidth={1.75} />
                    {item.label}
                  </Link>
                );
              })}
              <button
                type="button"
                onClick={() => { setMoreOpen(false); signOut(); }}
                className="h-12 px-3 rounded-lg flex items-center gap-3 text-sm font-medium text-muted-foreground border-none bg-transparent cursor-pointer text-left"
                data-testid="more-logout"
              >
                <LogOut size={18} strokeWidth={1.75} />
                Log out
              </button>
            </div>
          </SheetContent>
        </Sheet>
      </div>
    </nav>
  );
}
