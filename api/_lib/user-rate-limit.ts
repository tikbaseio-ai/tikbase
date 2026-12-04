// Per-user burst brake. In-memory, so the real ceiling is max x instances and a
// cold start resets it; the durable daily cap lives in the database. Keyed by
// user id, not IP: the caller is already authenticated and the endpoint spends
// model money.
const buckets = new Map<string, { count: number; resetAt: number }>();

export function userRateLimited(userId: string, now: number, max = 6, windowMs = 60_000): boolean {
  const b = buckets.get(userId);
  if (!b || now >= b.resetAt) {
    buckets.set(userId, { count: 1, resetAt: now + windowMs });
    if (buckets.size > 5000) for (const [k, v] of buckets) if (now >= v.resetAt) buckets.delete(k);
    return false;
  }
  b.count++;
  return b.count > max;
}

export function resetUserRateLimits() {
  buckets.clear();
}
