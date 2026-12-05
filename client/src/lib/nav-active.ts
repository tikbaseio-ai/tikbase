/**
 * A destination is active on its own page and on the detail pages beneath it
 * (a product page keeps Products lit). The dashboard root is exact-match only,
 * otherwise Videos would be lit everywhere.
 */
export function isNavActive(location: string, path: string): boolean {
  // Videos is both the dashboard root and its own address.
  if (path === '/dashboard/videos') return location === '/dashboard' || location === '/dashboard/videos';
  if (path === '/dashboard') return location === path;
  if (path === '/dashboard/products') return location === path || location.startsWith('/dashboard/product/');
  if (path === '/dashboard/creators') return location === path || location.startsWith('/dashboard/creator/');
  if (path === '/dashboard/scripts') return location === path || location.startsWith('/dashboard/scripts/');
  return location === path;
}

