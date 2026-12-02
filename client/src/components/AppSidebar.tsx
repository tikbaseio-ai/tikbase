import { Link, useLocation } from 'wouter';
import { LayoutDashboard, Play, ShoppingBag, Users, Bookmark, CreditCard, Receipt, Settings, LogOut, Sun, Moon, Monitor } from 'lucide-react';
import { useAuth } from '@/lib/auth';
import { useTheme, type ThemeChoice } from '@/lib/theme';

export const NAV_ITEMS = [
  { path: '/dashboard/overview', label: 'Overview', icon: LayoutDashboard },
  { path: '/dashboard', label: 'Videos', icon: Play },
  { path: '/dashboard/products', label: 'Products', icon: ShoppingBag },
  // One term for the people in the leaderboard: creators. The tab bar says
  // "Creators", the page says "Top Creators".
  { path: '/dashboard/creators', label: 'Creators', icon: Users },
  { path: '/dashboard/saved', label: 'Saved', icon: Bookmark },
];

export const BOTTOM_ITEMS = [
  { path: '/dashboard/plans', label: 'Plans', icon: CreditCard },
  { path: '/dashboard/billing', label: 'Billing', icon: Receipt },
  { path: '/dashboard/settings', label: 'Settings', icon: Settings },
];

/**
 * A destination is active on its own page and on the detail pages beneath it
 * (a product page keeps Products lit). The dashboard root is exact-match only,
 * otherwise Videos would be lit everywhere.
 */
export function isNavActive(location: string, path: string): boolean {
  if (path === '/dashboard') return location === path;
  if (path === '/dashboard/products') return location === path || location.startsWith('/dashboard/product/');
  if (path === '/dashboard/creators') return location === path || location.startsWith('/dashboard/creator/');
  return location === path;
}

export function LogoMark({ className = 'h-8 w-8' }: { className?: string }) {
  // The final mark: white figure on black, a raster tile (public/logo-mark.png).
  // The hairline ring keeps the black tile readable on the dark background.
  return (
    <img
      src="/logo-mark.png"
      alt=""
      width={96}
      height={96}
      decoding="async"
      draggable={false}
      className={`block flex-shrink-0 rounded-[10px] bg-black ring-1 ring-inset ring-white/10 shadow-soft ${className}`}
    />
  );
}

const THEMES: { value: ThemeChoice; label: string; icon: typeof Sun }[] = [
  { value: 'light', label: 'Light', icon: Sun },
  { value: 'system', label: 'Match device', icon: Monitor },
  { value: 'dark', label: 'Dark', icon: Moon },
];

export function ThemeToggle({ className = '' }: { className?: string }) {
  const { choice, setChoice } = useTheme();
  return (
    <div role="group" aria-label="Theme" className={`inline-flex items-center gap-0.5 rounded-full bg-secondary p-1 ${className}`}>
      {THEMES.map(t => (
        <button
          key={t.value}
          type="button"
          onClick={() => setChoice(t.value)}
          aria-pressed={choice === t.value}
          aria-label={t.label}
          title={t.label}
          data-testid={`theme-${t.value}`}
          className={`flex h-8 w-9 items-center justify-center rounded-full transition-[background-color,color,box-shadow] duration-200 ${
            choice === t.value ? 'bg-card text-foreground shadow-soft' : 'text-muted-foreground hover:text-foreground'
          }`}
        >
          <t.icon size={14} />
        </button>
      ))}
    </div>
  );
}

const itemClass = (active: boolean) =>
  `flex items-center gap-3 h-10 px-3 rounded-xl text-[14px] font-medium transition-colors duration-200 no-underline ${
    active ? 'bg-primary/12 text-primary-bright' : 'text-muted-foreground hover:text-foreground hover:bg-secondary'
  }`;

/**
 * Desktop rail, md and up. Phones get MobileNav (a bottom tab bar) instead, so
 * there is no off-canvas drawer to hide behind a hamburger.
 */
export default function AppSidebar() {
  const [location] = useLocation();
  const { signOut } = useAuth();

  return (
    <aside
      className="hidden md:flex fixed left-0 top-0 bottom-0 w-[232px] z-50 flex-col border-r glass glass-hairline"
      data-testid="sidebar"
    >
      <div className="h-16 flex items-center px-5">
        <Link href="/dashboard" className="flex items-center gap-2.5 no-underline">
          <LogoMark />
          <span className="text-foreground font-semibold text-[17px] tracking-tight">TikBase</span>
        </Link>
      </div>

      <nav className="flex-1 pb-3 px-3 flex flex-col" aria-label="Main">
        <div className="space-y-0.5">
          {NAV_ITEMS.map(item => {
            const active = isNavActive(location, item.path);
            return (
              <Link
                key={item.path}
                href={item.path}
                aria-current={active ? 'page' : undefined}
                className={itemClass(active)}
                data-testid={`nav-${item.label.toLowerCase()}`}
              >
                <item.icon size={18} strokeWidth={active ? 2.25 : 1.75} />
                {item.label}
              </Link>
            );
          })}
        </div>

        <div className="mt-auto space-y-0.5 pt-3 border-t border-border/70">
          {BOTTOM_ITEMS.map(item => {
            const active = isNavActive(location, item.path);
            return (
              <Link
                key={item.path}
                href={item.path}
                aria-current={active ? 'page' : undefined}
                className={itemClass(active)}
                data-testid={`nav-${item.label.toLowerCase()}`}
              >
                <item.icon size={18} strokeWidth={active ? 2.25 : 1.75} />
                {item.label}
              </Link>
            );
          })}
          <button
            onClick={() => signOut()}
            className={`${itemClass(false)} w-full border-none bg-transparent cursor-pointer text-left`}
            data-testid="nav-logout"
          >
            <LogOut size={18} strokeWidth={1.75} />
            Log out
          </button>
        </div>
      </nav>

      <div className="px-4 pb-4 pt-3 border-t border-border/70 flex items-center justify-between gap-2">
        <ThemeToggle />
        <div className="flex flex-col items-end text-[11px] leading-4 text-muted-foreground">
          <Link href="/terms" className="hover:text-foreground no-underline">Terms</Link>
          <Link href="/privacy" className="hover:text-foreground no-underline">Privacy</Link>
        </div>
      </div>
    </aside>
  );
}
