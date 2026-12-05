import { useState } from 'react';
import { Link, useLocation } from 'wouter';
import { useAuth } from '@/lib/auth';

export default function SignupPage() {
  const { signUpWithEmail, signInWithGoogle } = useAuth();
  const [, setLocation] = useLocation();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [loading, setLoading] = useState(false);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    setSuccess('');
    setLoading(true);
    const { error } = await signUpWithEmail(email, password);
    if (error) {
      setError(error.message);
      setLoading(false);
    } else {
      setSuccess('Check your email for a confirmation link, then sign in.');
      setLoading(false);
    }
  }

  async function handleGoogle() {
    setError('');
    const { error } = await signInWithGoogle();
    if (error) setError(error.message);
  }

  return (
    <div className="min-h-[100dvh] flex items-center justify-center px-4 py-10 bg-background">
      <div className="w-full max-w-md">
        <div className="text-center mb-10">
          <Link href="/" className="inline-flex items-center min-h-11 text-foreground font-semibold text-2xl tracking-tight no-underline">TikBase</Link>
          <h1 className="title-lg text-foreground mt-6 mb-2">Create your account</h1>
          <p className="text-muted-foreground text-sm">Free to start. No card required.</p>
        </div>

        <div className="surface rounded-2xl p-6 sm:p-8 shadow-lift">
          <button
            onClick={handleGoogle}
            className="w-full flex items-center justify-center gap-3 h-12 px-4 rounded-full border border-border text-foreground font-semibold text-[15px] hover:bg-secondary transition-colors bg-transparent cursor-pointer mb-6"
          >
            <svg width="18" height="18" viewBox="0 0 24 24">
              <path d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92a5.06 5.06 0 0 1-2.2 3.32v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.1z" fill="#4285F4" />
              <path d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z" fill="#34A853" />
              <path d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z" fill="#FBBC05" />
              <path d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z" fill="#EA4335" />
            </svg>
            Sign up with Google
          </button>

          <div className="flex items-center gap-4 mb-6">
            <div className="flex-1 h-px bg-border" />
            <span className="text-muted-foreground text-xs uppercase tracking-wider">or</span>
            <div className="flex-1 h-px bg-border" />
          </div>

          <form onSubmit={handleSubmit} className="space-y-4">
            <div>
              <label className="block text-foreground/80 text-sm mb-1.5 font-medium">Email</label>
              <input
                type="email"
                value={email}
                onChange={e => setEmail(e.target.value)}
                required
                className="w-full h-12 px-4 rounded-xl text-base bg-secondary border border-transparent text-foreground placeholder:text-muted-foreground text-sm focus:outline-none focus:border-primary/50 focus:bg-card transition-colors"
                placeholder="you@example.com"
              />
            </div>
            <div>
              <label className="block text-foreground/80 text-sm mb-1.5 font-medium">Password</label>
              <input
                type="password"
                value={password}
                onChange={e => setPassword(e.target.value)}
                required
                minLength={6}
                className="w-full h-12 px-4 rounded-xl text-base bg-secondary border border-transparent text-foreground placeholder:text-muted-foreground text-sm focus:outline-none focus:border-primary/50 focus:bg-card transition-colors"
                placeholder="At least 6 characters"
              />
            </div>

            {error && (
              <p className="text-destructive text-sm">{error}</p>
            )}
            {success && (
              <p className="text-primary text-sm">{success}</p>
            )}

            <button
              type="submit"
              disabled={loading}
              className="w-full h-12 rounded-full bg-primary text-primary-foreground font-semibold text-base shadow-soft active:scale-[0.98] transition-transform duration-200 disabled:opacity-50 cursor-pointer border-none"
            >
              {loading ? 'Creating account...' : 'Create account'}
            </button>
          </form>
        </div>

        {/* Opens in a new tab so a half-filled form survives the read. The
            hash router serves /terms and /privacy at #/terms and #/privacy. */}
        <p className="text-center mt-5 text-muted-foreground text-xs leading-relaxed" data-testid="signup-legal">
          By creating an account, or continuing with Google, you agree to the{' '}
          <a href="#/terms" target="_blank" rel="noopener noreferrer" className="inline-flex items-center min-h-11 px-0.5 text-foreground underline underline-offset-2">Terms</a>
          {' '}and the{' '}
          <a href="#/privacy" target="_blank" rel="noopener noreferrer" className="inline-flex items-center min-h-11 px-0.5 text-foreground underline underline-offset-2">Privacy Policy</a>.
        </p>

        <p className="text-center mt-2 text-muted-foreground text-sm">
          Already have an account?{' '}
          <Link href="/login" className="inline-flex items-center min-h-11 px-1 text-primary font-medium no-underline hover:underline">Log in</Link>
        </p>
      </div>
    </div>
  );
}
