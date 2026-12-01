import type { ReactNode } from 'react';

/** Large title, quiet subtitle, optional trailing action. Same on every page. */
export function PageHeader({
  title,
  subtitle,
  action,
}: {
  title: string;
  subtitle?: ReactNode;
  action?: ReactNode;
}) {
  return (
    <div className="mb-6 md:mb-8 flex items-end justify-between gap-4">
      <div className="min-w-0">
        <h1 className="title-lg text-foreground">{title}</h1>
        {subtitle && <p className="mt-1.5 text-[15px] leading-relaxed text-muted-foreground max-w-2xl">{subtitle}</p>}
      </div>
      {action && <div className="flex-shrink-0">{action}</div>}
    </div>
  );
}
