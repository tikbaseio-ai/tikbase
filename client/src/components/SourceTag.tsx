import { SOURCE_LABEL, safeKalodataUrl, type SourceKind } from '@/lib/source-label';

const TONE: Record<SourceKind, string> = {
  measured: 'bg-primary/12 text-primary-bright',
  modeled: 'bg-warning/10 text-warning',
  kalodata: 'bg-muted text-muted-foreground ring-1 ring-inset ring-border',
  estimate: 'bg-muted text-muted-foreground ring-1 ring-inset ring-border',
};

/**
 * Small pill saying where a number came from: Measured, Modeled or Kalodata
 * estimate. A Kalodata one also shows "Source: Kalodata", linked to the page it
 * came from; with no safe link it shows the pill alone rather than a dead link.
 * The link sits above any card-wide overlay link (z-10) so it stays clickable.
 */
export function SourceTag({
  kind,
  url,
  title,
  label,
  className = '',
}: {
  kind: SourceKind;
  url?: string | null;
  title?: string;
  /** Replaces the kind's word, e.g. "Averaged over 12 days". The tone stays the kind's. */
  label?: string;
  className?: string;
}) {
  const href = kind === 'kalodata' ? safeKalodataUrl(url) : null;
  return (
    <span className={`inline-flex flex-wrap items-center gap-x-1.5 gap-y-0.5 ${className}`} data-testid={label ? 'source-averaged' : `source-${kind}`}>
      <span
        title={title}
        className={`inline-flex items-center whitespace-nowrap rounded-full px-2 py-0.5 text-[10px] font-medium leading-4 ${TONE[kind]} ${title ? 'cursor-help' : ''}`}
      >
        {label ?? SOURCE_LABEL[kind]}
      </span>
      {href && (
        <a
          href={href}
          target="_blank"
          rel="noopener noreferrer nofollow"
          className="relative z-10 whitespace-nowrap text-[10px] leading-4 text-muted-foreground underline underline-offset-2 hover:text-foreground"
          data-testid="source-kalodata-link"
        >
          Source: Kalodata
        </a>
      )}
    </span>
  );
}
