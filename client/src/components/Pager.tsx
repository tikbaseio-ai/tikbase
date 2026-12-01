import { ChevronLeft, ChevronRight } from 'lucide-react';

const btn =
  'h-11 w-11 md:h-9 md:w-9 rounded-lg md:rounded-md border border-border flex items-center justify-center text-muted-foreground hover:text-foreground hover:bg-secondary disabled:opacity-30 disabled:pointer-events-none transition-colors';

/** Previous / next with a page counter. 44px targets on phones. */
export function Pager({
  page,
  totalPages,
  onPage,
  className = 'mt-6 mb-4',
  prevTestId,
  nextTestId,
}: {
  page: number;
  totalPages: number;
  onPage: (p: number) => void;
  className?: string;
  prevTestId?: string;
  nextTestId?: string;
}) {
  return (
    <div className={`flex items-center justify-center gap-3 ${className}`}>
      <button type="button" aria-label="Previous page" onClick={() => onPage(Math.max(1, page - 1))} disabled={page === 1} className={btn} data-testid={prevTestId}>
        <ChevronLeft size={18} />
      </button>
      <span className="text-sm font-mono text-muted-foreground px-2">{page} / {totalPages}</span>
      <button type="button" aria-label="Next page" onClick={() => onPage(Math.min(totalPages, page + 1))} disabled={page === totalPages} className={btn} data-testid={nextTestId}>
        <ChevronRight size={18} />
      </button>
    </div>
  );
}
