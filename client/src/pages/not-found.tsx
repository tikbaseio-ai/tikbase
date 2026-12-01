import { Link } from 'wouter';
import { Compass } from 'lucide-react';
import { useAuth } from '@/lib/auth';
import { EmptyState } from '@/components/EmptyState';

export default function NotFound() {
  const { user } = useAuth();
  // Home for a signed-in visitor is the dashboard, for everyone else the front page.
  const home = user ? '/dashboard' : '/';
  return (
    <div className="flex min-h-[70dvh] items-center justify-center bg-background p-6" data-testid="not-found">
      <EmptyState
        icon={Compass}
        title="This page does not exist"
        action={
          <Link
            href={home}
            className="inline-flex h-11 items-center rounded-full bg-primary px-7 text-sm font-semibold text-primary-foreground no-underline shadow-soft"
          >
            {user ? 'Back to Videos' : 'Back to home'}
          </Link>
        }
      >
        The link may be old or mistyped. Nothing is wrong with your account.
      </EmptyState>
    </div>
  );
}
