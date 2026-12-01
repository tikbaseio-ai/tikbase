import { useEffect, useState } from 'react';

// Keep in step with STALE_AFTER_MS in api/data-freshness.ts. The server sends
// `stale` too; recomputing here means a tab left open past the window does not
// keep a cached "fresh" answer.
const STALE_AFTER_MS = 48 * 60 * 60 * 1000;

interface FreshnessBody {
  refreshed_at: string | null;
  stale?: boolean;
}

function formatDay(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return new Intl.DateTimeFormat('en-US', {
    timeZone: 'UTC',
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  }).format(date);
}

/**
 * One quiet line, on purpose. It used to be an orange alarm on the public
 * landing page and a tinted bar under every dashboard header, and a visitor who
 * has not signed up yet should not be handed an incident report. The date is
 * still the real one from /api/data-freshness; nothing is invented. When the
 * date is missing, unreadable or older than 48 hours the line says what is
 * always true (rankings are rebuilt each night) and, when old, names the date
 * of the last completed refresh plainly instead of raising a flag.
 */
export default function DataFreshness({ tone, className = '' }: { tone: 'marketing' | 'app'; className?: string }) {
  const [body, setBody] = useState<FreshnessBody | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let cancelled = false;
    fetch('/api/data-freshness', { cache: 'no-store' })
      .then(async (res) => {
        if (!res.ok) throw new Error(String(res.status));
        return res.json() as Promise<FreshnessBody>;
      })
      .then((data) => { if (!cancelled) setBody(data); })
      .catch(() => { if (!cancelled) setFailed(true); });
    return () => { cancelled = true; };
  }, []);

  const iso = body?.refreshed_at ?? null;
  const parsed = iso ? Date.parse(iso) : NaN;
  const known = !Number.isNaN(parsed);
  const settled = body !== null || failed;
  const stale = known && Date.now() - parsed > STALE_AFTER_MS;
  const day = known && iso ? formatDay(iso) : '';

  // Nothing at all until the request settles: a blank first paint is not news.
  if (!settled) return <p className={`min-h-4 text-xs ${className}`} aria-hidden="true" />;

  let text: string;
  if (known && !stale) text = `Data refreshed ${day}`;
  else if (known && tone === 'app') text = `Last completed refresh ${day}. Rankings are rebuilt each night.`;
  else text = 'Rankings are rebuilt each night.';

  return (
    <p
      className={`text-xs text-muted-foreground ${className}`}
      data-testid="data-freshness"
      role="status"
    >
      {known && !stale ? (
        <>Data refreshed <time dateTime={iso || undefined}>{day}</time></>
      ) : (
        text
      )}
    </p>
  );
}
