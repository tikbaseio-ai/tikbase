import { ArrowUpDown, Check, Lock } from 'lucide-react';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';

export interface SortOption<T extends string> {
  value: T;
  label: string;
  locked?: boolean;
}

/** Sort as one compact menu instead of a row of column headers. */
export function SortMenu<T extends string>({
  label = 'Sort',
  value,
  options,
  onChange,
}: {
  label?: string;
  value: T;
  options: SortOption<T>[];
  onChange: (v: T) => void;
}) {
  const current = options.find(o => o.value === value)?.label ?? label;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          className="inline-flex h-11 md:h-10 items-center gap-2 rounded-full border border-card-border bg-card px-4 text-sm font-medium text-foreground shadow-soft transition-transform duration-200 ease-spring active:scale-[0.97]"
          data-testid="sort-menu"
          aria-label={`Sort: ${current}`}
        >
          <ArrowUpDown size={15} className="text-muted-foreground" />
          <span className="hidden sm:inline text-muted-foreground">{label}</span>
          <span className="max-w-[9rem] truncate">{current}</span>
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="min-w-[13rem]">
        {options.map(o => (
          <DropdownMenuItem
            key={o.value}
            onSelect={() => onChange(o.value)}
            className="min-h-11 md:min-h-9 justify-between gap-3"
          >
            <span>{o.label}</span>
            {o.locked ? <Lock size={12} className="text-muted-foreground" /> : o.value === value ? <Check size={14} className="text-primary" /> : null}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
