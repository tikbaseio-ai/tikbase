// Short paths people type or share, mapped to the real dashboard routes. They
// used to fall through to the 404 for a logged-out visitor, who could not tell
// a missing page from a members-only one.
export const APP_ALIASES: Record<string, string> = {
  '/overview': '/dashboard/overview',
  '/videos': '/dashboard/videos',
  '/products': '/dashboard/products',
  '/creators': '/dashboard/creators',
  '/saved': '/dashboard/saved',
  '/settings': '/dashboard/settings',
  '/plans': '/dashboard/plans',
  '/billing': '/dashboard/billing',
};
