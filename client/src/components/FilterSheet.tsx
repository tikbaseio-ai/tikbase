import { createContext, useContext, useState, type ReactNode } from 'react';
import { SlidersHorizontal, Lock } from 'lucide-react';
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetTrigger, SheetClose } from '@/components/ui/sheet';

const InSheet = createContext(false);

/**
 * Filters render inline from md up, and collapse into one "Filters" button that
 * opens a bottom sheet below it. The same children render in both places, so a
 * page declares its controls once. Changes apply immediately (the lists are
 * cached client-side), and the sheet's only job is to get out of the way.
 */
export function FilterSheet({
  summary,
  children,
  right,
}: {
  /** One line shown on the trigger: what is currently applied. */
  summary: string;
  children: ReactNode;
  /** Sits beside the trigger on mobile and at the end of the row on desktop. */
  right?: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <div className="hidden md:flex flex-wrap items-center gap-3 mb-4">
        <InSheet.Provider value={false}>{children}</InSheet.Provider>
        {right}
      </div>
      <div className="md:hidden flex items-center gap-2 mb-4">
        <Sheet open={open} onOpenChange={setOpen}>
          <SheetTrigger asChild>
            <button
              type="button"
              className="flex-1 min-w-0 h-11 px-4 rounded-full border border-card-border bg-card shadow-soft flex items-center gap-2.5 text-left transition-transform duration-200 ease-spring active:scale-[0.98]"
              data-testid="filters-open"
            >
              <SlidersHorizontal size={16} className="text-muted-foreground flex-shrink-0" />
              <span className="text-sm font-medium text-foreground">Filters</span>
              <span className="text-xs text-muted-foreground truncate min-w-0">{summary}</span>
            </button>
          </SheetTrigger>
          <SheetContent
            side="bottom"
            className="rounded-t-3xl max-h-[88dvh] overflow-y-auto px-5 pt-3 pb-[calc(1.25rem+env(safe-area-inset-bottom))]"
          >
            <div className="mx-auto mb-3 h-1 w-10 rounded-full bg-muted-foreground/30" aria-hidden="true" />
            <SheetHeader className="mb-5 text-left">
              <SheetTitle className="text-xl tracking-tight">Filters</SheetTitle>
            </SheetHeader>
            <InSheet.Provider value={true}>
              <div className="flex flex-col gap-5">{children}</div>
            </InSheet.Provider>
            <SheetClose asChild>
              <button
                type="button"
                className="mt-6 w-full h-12 rounded-full bg-primary text-primary-foreground text-base font-semibold shadow-soft"
              >
                Show results
              </button>
            </SheetClose>
          </SheetContent>
        </Sheet>
        {right}
      </div>
    </>
  );
}

/** A labelled control. The label only exists inside the sheet. */
export function FilterField({ label, children, inlineLabel = false }: { label: string; children: ReactNode; inlineLabel?: boolean }) {
  const inSheet = useContext(InSheet);
  if (!inSheet && inlineLabel) {
    return (
      <div className="flex items-center gap-2">
        <span className="text-[11px] text-muted-foreground">{label}</span>
        {children}
      </div>
    );
  }
  if (!inSheet) return <>{children}</>;
  return (
    <div>
      <div className="eyebrow mb-2.5">{label}</div>
      {children}
    </div>
  );
}

export interface SegmentOption<T extends string> {
  value: T;
  label: string;
  /** Shown with a lock. The click still fires: the page decides what happens. */
  locked?: boolean;
  disabled?: boolean;
  title?: string;
  testId?: string;
  mono?: boolean;
}

/**
 * Single-choice control. A joined pill inline (44px tall on phones); a set of separate 44px chips that
 * wrap inside the sheet. Locked options stay at full contrast with a lock icon
 * so a Pro-only choice reads as "available on Pro", not as disabled.
 */
export function Segmented<T extends string>({
  value,
  options,
  onChange,
  ariaLabel,
  testId,
}: {
  value: T | null;
  options: SegmentOption<T>[];
  onChange: (v: T) => void;
  ariaLabel: string;
  testId?: string;
}) {
  const inSheet = useContext(InSheet);
  return (
    <div
      role="group"
      aria-label={ariaLabel}
      data-testid={testId}
      className={
        inSheet
          ? 'flex flex-wrap gap-2'
          : 'flex items-center gap-0.5 bg-secondary rounded-full p-1 max-w-full overflow-x-auto scrollbar-none'
      }
    >
      {options.map(o => {
        const active = value === o.value;
        return (
          <button
            key={o.value}
            type="button"
            disabled={o.disabled}
            title={o.title}
            aria-pressed={active}
            onClick={() => onChange(o.value)}
            data-testid={o.testId}
            className={`flex-shrink-0 inline-flex items-center justify-center gap-1.5 rounded-full font-medium transition-[background-color,color,box-shadow] duration-200 disabled:opacity-40 disabled:pointer-events-none ${
              inSheet ? 'h-11 px-5 text-sm border' : 'h-11 md:h-8 px-4 text-sm md:text-[13px]'
            } ${o.mono ? 'font-mono' : ''} ${
              active
                ? inSheet
                  ? 'bg-foreground text-background border-foreground'
                  : 'bg-card text-foreground shadow-soft'
                : `text-muted-foreground hover:text-foreground ${inSheet ? 'border-border bg-card' : ''}`
            }`}
          >
            {o.label}
            {o.locked && <Lock size={inSheet ? 12 : 10} className="opacity-70" aria-label="Pro" />}
          </button>
        );
      })}
    </div>
  );
}

export const selectClass =
  'h-11 md:h-10 w-full md:w-auto px-4 rounded-full text-sm font-medium border border-card-border bg-card text-foreground shadow-soft focus:outline-none focus:ring-2 focus:ring-ring cursor-pointer';
