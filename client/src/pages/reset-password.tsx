import { useState } from 'react';
import { useAuth } from '@/lib/auth';

/** Shortest password accepted here. Supabase's own floor is lower. */
export const MIN_PASSWORD_LENGTH = 8;

/** Why a new password cannot be used, or null when it can. Pure, so it is tested. */
export function passwordProblem(password: string, confirm: string): string | null {
  if (password.length < MIN_PASSWORD_LENGTH) {
    return `Use at least ${MIN_PASSWORD_LENGTH} characters.`;
  }
  if (password !== confirm) return 'The two passwords do not match.';
  return null;
}

// Shown instead of the router while `recovering` is true (see App.tsx). It is
// not a route: the reset email returns to `/#access_token=...&type=recovery`,
// which the hash router reads as a path and answers with the 404 page.
export default function ResetPasswordPage() {
  const { user, loading, updatePassword, cancelRecovery } = useAuth();
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    const problem = passwordProblem(password, confirm);
    if (problem) {
      setError(problem);
      return;
    }
    setError('');
    setSaving(true);
    const { error } = await updatePassword(password);
    // On success the provider leaves recovery mode and this page unmounts.
    if (error) {
      setError(error.message);
      setSaving(false);
    }
  }

  return (
    <div className="min-h-[100dvh] flex items-center justify-center px-4 py-10 bg-background">
      <div className="w-full max-w-md">
        <div className="text-center mb-10">
          <span className="text-foreground font-semibold text-2xl tracking-tight">TikBase</span>
          <h1 className="title-lg text-foreground mt-6 mb-2">Choose a new password</h1>
        </div>

        <div className="surface rounded-2xl p-6 sm:p-8 shadow-lift">
          {loading ? (
            <p className="text-muted-foreground text-sm" data-testid="reset-checking">Checking your link...</p>
          ) : !user ? (
            // The link signs the visitor in. No session means it was already
            // used, has expired, or was opened in a different browser.
            <div data-testid="reset-link-invalid">
              <p className="text-muted-foreground text-sm leading-relaxed mb-5">
                This reset link has expired or was already used. Request a new one and open it in this browser.
              </p>
              <button
                onClick={() => {
                  cancelRecovery();
                  window.location.hash = '#/forgot-password';
                }}
                className="w-full h-12 rounded-full bg-primary text-primary-foreground font-semibold text-base shadow-soft active:scale-[0.98] transition-transform duration-200"
              >
                Request a new link
              </button>
            </div>
          ) : (
            <form onSubmit={handleSubmit} className="space-y-4">
              <div>
                <label htmlFor="new-password" className="block text-foreground/80 text-sm mb-1.5 font-medium">New password</label>
                <input
                  id="new-password"
                  type="password"
                  value={password}
                  onChange={e => setPassword(e.target.value)}
                  required
                  autoComplete="new-password"
                  className="w-full h-12 px-4 rounded-xl text-base bg-secondary border border-transparent text-foreground placeholder:text-muted-foreground text-sm focus:outline-none focus:border-primary/50 focus:bg-card transition-colors"
                  placeholder={`At least ${MIN_PASSWORD_LENGTH} characters`}
                  data-testid="input-new-password"
                />
              </div>
              <div>
                <label htmlFor="confirm-password" className="block text-foreground/80 text-sm mb-1.5 font-medium">Repeat it</label>
                <input
                  id="confirm-password"
                  type="password"
                  value={confirm}
                  onChange={e => setConfirm(e.target.value)}
                  required
                  autoComplete="new-password"
                  className="w-full h-12 px-4 rounded-xl text-base bg-secondary border border-transparent text-foreground placeholder:text-muted-foreground text-sm focus:outline-none focus:border-primary/50 focus:bg-card transition-colors"
                  data-testid="input-confirm-password"
                />
              </div>

              {error && <p className="text-destructive text-sm" data-testid="reset-error">{error}</p>}

              <button
                type="submit"
                disabled={saving}
                className="w-full h-12 rounded-full bg-primary text-primary-foreground font-semibold text-base shadow-soft active:scale-[0.98] transition-transform duration-200 disabled:opacity-60"
                data-testid="btn-save-password"
              >
                {saving ? 'Saving...' : 'Save new password'}
              </button>
              <button
                type="button"
                onClick={cancelRecovery}
                className="w-full text-center text-muted-foreground text-xs bg-transparent border-none cursor-pointer hover:text-foreground"
              >
                Keep my current password
              </button>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}
