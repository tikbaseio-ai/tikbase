import { Link, useLocation } from 'wouter';
import { LayoutDashboard, Play, Package, Trophy, Bookmark, CreditCard, Receipt, Settings, LogOut } from 'lucide-react';
import { useAuth } from '@/lib/auth';

export const NAV_ITEMS = [
  { path: '/dashboard/overview', label: 'Overview', icon: LayoutDashboard },
  { path: '/dashboard', label: 'Videos', icon: Play },
  { path: '/dashboard/products', label: 'Products', icon: Package },
  { path: '/dashboard/creators', label: 'Top Affiliates', icon: Trophy },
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

/**
 * Desktop rail, md and up. Phones get MobileNav (a bottom tab bar) instead, so
 * there is no off-canvas drawer to hide behind a hamburger.
 */
export default function AppSidebar() {
  const [location] = useLocation();
  const { signOut } = useAuth();

  return (
    <aside
      className="hidden md:flex fixed left-0 top-0 bottom-0 w-[220px] z-50 flex-col border-r border-border bg-sidebar"
      data-testid="sidebar"
    >
      {/* Logo */}
      <div className="h-14 flex items-center px-5 border-b border-border">
        <Link href="/dashboard" className="flex items-center gap-2.5 no-underline">
          <div
            className="w-8 h-8 rounded-md flex items-center justify-center font-mono font-bold text-sm bg-primary text-primary-foreground"
          >
            TB
          </div>
          <span className="text-foreground font-semibold text-sm tracking-wide">
            TikBase
          </span>
        </Link>
      </div>

      {/* Main nav */}
      <nav className="flex-1 py-3 px-3 flex flex-col">
        <div className="space-y-0.5">
          {NAV_ITEMS.map(item => {
            const active = isNavActive(location, item.path);
            return (
              <Link
                key={item.path}
                href={item.path}
                className={`flex items-center gap-3 px-3 py-2 rounded-md text-[13px] font-medium transition-colors no-underline ${
                  active
                    ? 'bg-primary text-primary-foreground'
                    : 'text-muted-foreground hover:text-foreground hover:bg-secondary/50'
                }`}
                data-testid={`nav-${item.label.toLowerCase()}`}
              >
                <item.icon size={16} strokeWidth={active ? 2.5 : 1.5} />
                {item.label}
              </Link>
            );
          })}
        </div>

        {/* Bottom nav items */}
        <div className="mt-auto space-y-0.5 pt-3 border-t border-border">
          {BOTTOM_ITEMS.map(item => {
            const active = isNavActive(location, item.path);
            return (
              <Link
                key={item.path}
                href={item.path}
                className={`flex items-center gap-3 px-3 py-2 rounded-md text-[13px] font-medium transition-colors no-underline ${
                  active
                    ? 'bg-primary text-primary-foreground'
                    : 'text-muted-foreground hover:text-foreground hover:bg-secondary/50'
                }`}
                data-testid={`nav-${item.label.toLowerCase()}`}
              >
                <item.icon size={16} strokeWidth={active ? 2.5 : 1.5} />
                {item.label}
              </Link>
            );
          })}
          <button
            onClick={() => signOut()}
            className="flex items-center gap-3 px-3 py-2 rounded-md text-[13px] font-medium transition-colors text-muted-foreground hover:text-foreground hover:bg-secondary/50 w-full border-none bg-transparent cursor-pointer text-left"
            data-testid="nav-logout"
          >
            <LogOut size={16} strokeWidth={1.5} />
            Log out
          </button>
        </div>
      </nav>

      {/* Footer */}
      <div className="px-5 py-3 border-t border-border">
        <a
          href="https://www.perplexity.ai/computer"
          target="_blank"
          rel="noopener noreferrer"
          className="text-[10px] text-muted-foreground/50 hover:text-muted-foreground transition-colors no-underline"
        >
          Created with Perplexity Computer
        </a>
      </div>
    </aside>
  );
}
