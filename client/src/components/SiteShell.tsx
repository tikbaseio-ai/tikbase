import type { ReactNode } from 'react';
import { Link } from 'wouter';
import { LogoMark } from '@/components/AppSidebar';
import DataFreshness from '@/components/DataFreshness';

const LEGAL = [
  { href: '/terms', label: 'Terms' },
  { href: '/privacy', label: 'Privacy' },
  { href: '/contact', label: 'Contact' },
];

export function SiteFooter({ showFreshness = true }: { showFreshness?: boolean }) {
  return (
    <footer className="border-t border-border/70 bg-background">
      <div className="mx-auto flex max-w-6xl flex-col items-center justify-between gap-4 px-6 py-10 md:flex-row">
        <div className="flex items-center gap-2.5 text-sm text-muted-foreground">
          <LogoMark className="h-6 w-6 text-[10px] rounded-[7px]" />
          <span>&copy; 2026 TikBase</span>
        </div>
        <nav aria-label="Legal" className="flex items-center gap-1 text-sm">
          {LEGAL.map(l => (
            <Link
              key={l.href}
              href={l.href}
              className="inline-flex min-h-11 items-center px-3 text-muted-foreground no-underline transition-colors hover:text-foreground"
            >
              {l.label}
            </Link>
          ))}
        </nav>
        {showFreshness && <DataFreshness tone="marketing" className="text-center md:text-right" />}
      </div>
    </footer>
  );
}

/** Frame for the public text pages: Terms, Privacy, Contact. */
export function LegalPage({
  title,
  updated,
  children,
}: {
  title: string;
  updated?: string;
  children: ReactNode;
}) {
  return (
    <div className="flex min-h-[100dvh] flex-col bg-background">
      <header className="glass glass-hairline sticky top-0 z-40 border-b">
        <div className="mx-auto flex h-14 max-w-6xl items-center justify-between px-6">
          <Link href="/" className="flex items-center gap-2.5 no-underline">
            <LogoMark className="h-7 w-7 text-xs" />
            <span className="text-[17px] font-semibold tracking-tight text-foreground">TikBase</span>
          </Link>
          <Link href="/login" className="inline-flex min-h-11 items-center px-2 text-sm text-muted-foreground no-underline hover:text-foreground">
            Log in
          </Link>
        </div>
      </header>
      <main className="mx-auto w-full max-w-2xl flex-1 px-6 py-14 md:py-20" data-testid="legal-page">
        <h1 className="headline text-foreground">{title}</h1>
        {updated && <p className="mt-3 text-sm text-muted-foreground">Last updated {updated}</p>}
        <div className="mt-10 space-y-8 text-[15px] leading-relaxed text-foreground/90 [&_h2]:mb-2 [&_h2]:text-xl [&_h2]:font-semibold [&_h2]:tracking-tight [&_h2]:text-foreground [&_ul]:mt-2 [&_ul]:list-disc [&_ul]:space-y-1.5 [&_ul]:pl-5 [&_a]:text-primary-bright [&_a]:underline [&_a]:underline-offset-2">
          {children}
        </div>
      </main>
      <SiteFooter showFreshness={false} />
    </div>
  );
}
