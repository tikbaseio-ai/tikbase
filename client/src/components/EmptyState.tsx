import type { LucideIcon } from 'lucide-react';
import type { ReactNode } from 'react';

/** A friendly stopping point: one soft icon, one sentence, at most one action. */
export function EmptyState({
  icon: Icon,
  title,
  children,
  action,
  testId,
}: {
  icon: LucideIcon;
  title: string;
  children?: ReactNode;
  action?: ReactNode;
  testId?: string;
}) {
  return (
    <div className="flex flex-col items-center text-center py-16 md:py-24 px-6" data-testid={testId}>
      <div className="mb-5 flex h-16 w-16 items-center justify-center rounded-2xl bg-secondary shadow-soft">
        <Icon size={26} strokeWidth={1.5} className="text-muted-foreground" />
      </div>
      <p className="text-lg font-semibold tracking-tight text-foreground mb-1.5">{title}</p>
      {children && <p className="text-sm text-muted-foreground max-w-sm leading-relaxed">{children}</p>}
      {action && <div className="mt-6">{action}</div>}
    </div>
  );
}
