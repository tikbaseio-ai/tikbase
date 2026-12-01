import type { ReactNode } from 'react';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';

/**
 * A figure we do not have. Never a lone dash: a dash in a metric cell reads as
 * a rendering fault, and "$0" would claim the product sold nothing. This says
 * plainly that there is no number yet, and why, on hover or focus.
 */
export function NA({
  reason = 'Not enough history yet',
  className = '',
}: {
  reason?: ReactNode;
  className?: string;
}) {
  return (
    <Tooltip delayDuration={80}>
      <TooltipTrigger asChild>
        <span
          tabIndex={0}
          className={`inline-flex cursor-help items-center rounded-full bg-muted px-2 py-0.5 text-[11px] font-medium leading-4 text-muted-foreground ${className}`}
          data-testid="na"
        >
          N/A
        </span>
      </TooltipTrigger>
      <TooltipContent side="top" className="max-w-[240px] text-xs leading-relaxed">
        {reason}
      </TooltipContent>
    </Tooltip>
  );
}
