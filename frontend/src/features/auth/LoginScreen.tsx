import { useState, type FormEvent } from 'react';
import { Compass, KeyRound, Lock, ShieldCheck } from 'lucide-react';
import { useAuth } from './AuthContext';

type LoginViewMode = 'signin' | 'forgot_request' | 'forgot_confirm';

function validatePasswordStrength(password: string): string | null {
  if (password.length < 8) return 'Password must be at least 8 characters long.';
  if (!/[a-z]/.test(password)) return 'Password must include a lowercase letter.';
  if (!/[A-Z]/.test(password)) return 'Password must include an uppercase letter.';
  if (!/[0-9]/.test(password)) return 'Password must include a number.';
  return null;
}

export function LoginScreen() {
  const {
    status,
    pendingEmail,
    error,
    clearError,
    signIn,
    completeNewPassword,
    requestPasswordReset,
    confirmPasswordReset,
  } = useAuth();

  const [mode, setMode] = useState<LoginViewMode>('signin');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [resetCode, setResetCode] = useState('');
  const [localMessage, setLocalMessage] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const handleSignIn = async (event: FormEvent) => {
    event.preventDefault();
    setLocalMessage(null);
    setSubmitting(true);
    try {
      await signIn(email, password);
    } finally {
      setSubmitting(false);
    }
  };

  const handleCompleteNewPassword = async (event: FormEvent) => {
    event.preventDefault();
    setLocalMessage(null);
    const validationErr = validatePasswordStrength(newPassword);
    if (validationErr) {
      setLocalMessage(validationErr);
      return;
    }
    if (newPassword !== confirmPassword) {
      setLocalMessage('Passwords do not match.');
      return;
    }
    setSubmitting(true);
    try {
      await completeNewPassword(newPassword);
    } finally {
      setSubmitting(false);
    }
  };

  const handleRequestReset = async (event: FormEvent) => {
    event.preventDefault();
    setLocalMessage(null);
    setSubmitting(true);
    try {
      await requestPasswordReset(email);
      setLocalMessage('If your account exists, a verification code has been emailed.');
      setMode('forgot_confirm');
    } catch {
      // Handled via AuthContext error
    } finally {
      setSubmitting(false);
    }
  };

  const handleConfirmReset = async (event: FormEvent) => {
    event.preventDefault();
    setLocalMessage(null);
    const validationErr = validatePasswordStrength(newPassword);
    if (validationErr) {
      setLocalMessage(validationErr);
      return;
    }
    setSubmitting(true);
    try {
      await confirmPasswordReset(email, resetCode, newPassword);
      setLocalMessage('Password updated. Sign in with your new password.');
      setPassword('');
      setNewPassword('');
      setResetCode('');
      setMode('signin');
    } catch {
      // Handled via AuthContext error
    } finally {
      setSubmitting(false);
    }
  };

  const isFirstLoginChallenge = status === 'new_password_required';

  return (
    <div className="min-h-dvh bg-sand flex flex-col justify-center px-4 py-8">
      <div className="mx-auto w-full max-w-md">
        <div className="mb-6 text-center">
          <div className="mx-auto mb-3 flex h-16 w-16 items-center justify-center rounded-2xl bg-gulf-deep text-white shadow-md">
            <Compass className="h-9 w-9" aria-hidden="true" />
          </div>
          <h1 className="text-2xl font-bold tracking-tight text-gulf-deep">
            Wildlife Dex
          </h1>
          <p className="mt-1 text-sm font-medium text-ink-muted">
            Southwest Florida Coastal Field-Dex
          </p>
        </div>

        <div className="rounded-2xl border-2 border-border-coastal bg-surface p-6 shadow-sm">
          {error && (
            <div
              role="alert"
              className="mb-4 rounded-xl border border-coral bg-coral-light px-4 py-3 text-sm font-medium text-ink"
            >
              {error}
            </div>
          )}

          {localMessage && (
            <div
              role="status"
              className="mb-4 rounded-xl border border-mangrove bg-mangrove-light px-4 py-3 text-sm font-medium text-ink"
            >
              {localMessage}
            </div>
          )}

          {isFirstLoginChallenge ? (
            <form onSubmit={handleCompleteNewPassword} className="space-y-4">
              <div className="flex items-start gap-3 rounded-xl bg-gulf-light p-3">
                <ShieldCheck className="mt-0.5 h-5 w-5 shrink-0 text-gulf-deep" aria-hidden="true" />
                <div className="text-sm text-ink">
                  <p className="font-semibold">Set Your Permanent Password</p>
                  <p className="mt-0.5 text-ink-muted">
                    Welcome{pendingEmail ? `, ${pendingEmail}` : ''}. Choose a new password to finish activating your account.
                  </p>
                </div>
              </div>

              <div>
                <label htmlFor="new-password" className="block text-sm font-semibold text-ink">
                  New password
                </label>
                <input
                  id="new-password"
                  name="new-password"
                  type="password"
                  autoComplete="new-password"
                  required
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  className="mt-1.5 min-h-[44px] w-full rounded-xl border-2 border-border-coastal bg-white px-3.5 py-2.5 text-base text-ink focus:border-gulf-deep focus:outline-none"
                  placeholder="At least 8 chars, upper, lower, number"
                />
              </div>

              <div>
                <label htmlFor="confirm-password" className="block text-sm font-semibold text-ink">
                  Confirm new password
                </label>
                <input
                  id="confirm-password"
                  name="confirm-password"
                  type="password"
                  autoComplete="new-password"
                  required
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  className="mt-1.5 min-h-[44px] w-full rounded-xl border-2 border-border-coastal bg-white px-3.5 py-2.5 text-base text-ink focus:border-gulf-deep focus:outline-none"
                />
              </div>

              <button
                type="submit"
                disabled={submitting}
                className="min-h-[48px] w-full rounded-xl bg-mangrove px-4 py-3 text-base font-bold text-white shadow-sm transition hover:bg-gulf-deep disabled:opacity-60"
              >
                {submitting ? 'Saving password…' : 'Set Password & Sign In'}
              </button>
            </form>
          ) : mode === 'signin' ? (
            <form onSubmit={handleSignIn} className="space-y-4">
              <div className="flex items-center gap-2 text-gulf-deep">
                <Lock className="h-5 w-5" aria-hidden="true" />
                <h2 className="text-lg font-bold">Sign In</h2>
              </div>

              <div>
                <label htmlFor="email" className="block text-sm font-semibold text-ink">
                  Email address
                </label>
                <input
                  id="email"
                  name="email"
                  type="email"
                  autoComplete="username"
                  inputMode="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className="mt-1.5 min-h-[44px] w-full rounded-xl border-2 border-border-coastal bg-white px-3.5 py-2.5 text-base text-ink focus:border-gulf-deep focus:outline-none"
                  placeholder="you@example.com"
                />
              </div>

              <div>
                <label htmlFor="password" className="block text-sm font-semibold text-ink">
                  Password
                </label>
                <input
                  id="password"
                  name="password"
                  type="password"
                  autoComplete="current-password"
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className="mt-1.5 min-h-[44px] w-full rounded-xl border-2 border-border-coastal bg-white px-3.5 py-2.5 text-base text-ink focus:border-gulf-deep focus:outline-none"
                />
              </div>

              <button
                type="submit"
                disabled={submitting}
                className="min-h-[48px] w-full rounded-xl bg-gulf-deep px-4 py-3 text-base font-bold text-white shadow-sm transition hover:bg-gulf-mid disabled:opacity-60"
              >
                {submitting ? 'Signing in…' : 'Sign In'}
              </button>

              <div className="pt-1 text-center">
                <button
                  type="button"
                  onClick={() => {
                    clearError();
                    setLocalMessage(null);
                    setMode('forgot_request');
                  }}
                  className="min-h-[44px] px-3 text-sm font-semibold text-gulf-mid underline-offset-4 hover:underline"
                >
                  Forgot password?
                </button>
              </div>
            </form>
          ) : mode === 'forgot_request' ? (
            <form onSubmit={handleRequestReset} className="space-y-4">
              <div className="flex items-center gap-2 text-gulf-deep">
                <KeyRound className="h-5 w-5" aria-hidden="true" />
                <h2 className="text-lg font-bold">Reset Password</h2>
              </div>

              <div>
                <label htmlFor="reset-email" className="block text-sm font-semibold text-ink">
                  Email address
                </label>
                <input
                  id="reset-email"
                  name="email"
                  type="email"
                  autoComplete="username"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className="mt-1.5 min-h-[44px] w-full rounded-xl border-2 border-border-coastal bg-white px-3.5 py-2.5 text-base text-ink focus:border-gulf-deep focus:outline-none"
                />
              </div>

              <button
                type="submit"
                disabled={submitting}
                className="min-h-[48px] w-full rounded-xl bg-gulf-deep px-4 py-3 text-base font-bold text-white shadow-sm transition hover:bg-gulf-mid disabled:opacity-60"
              >
                {submitting ? 'Sending code…' : 'Send Verification Code'}
              </button>

              <button
                type="button"
                onClick={() => {
                  clearError();
                  setLocalMessage(null);
                  setMode('signin');
                }}
                className="min-h-[44px] w-full text-sm font-semibold text-gulf-mid hover:underline"
              >
                Back to sign in
              </button>
            </form>
          ) : (
            <form onSubmit={handleConfirmReset} className="space-y-4">
              <div className="flex items-center gap-2 text-gulf-deep">
                <KeyRound className="h-5 w-5" aria-hidden="true" />
                <h2 className="text-lg font-bold">Enter Verification Code</h2>
              </div>

              <div>
                <label htmlFor="reset-code" className="block text-sm font-semibold text-ink">
                  Verification code
                </label>
                <input
                  id="reset-code"
                  name="code"
                  type="text"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  required
                  value={resetCode}
                  onChange={(e) => setResetCode(e.target.value)}
                  className="mt-1.5 min-h-[44px] w-full rounded-xl border-2 border-border-coastal bg-white px-3.5 py-2.5 text-base text-ink focus:border-gulf-deep focus:outline-none"
                />
              </div>

              <div>
                <label htmlFor="reset-new-password" className="block text-sm font-semibold text-ink">
                  New password
                </label>
                <input
                  id="reset-new-password"
                  name="new-password"
                  type="password"
                  autoComplete="new-password"
                  required
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  className="mt-1.5 min-h-[44px] w-full rounded-xl border-2 border-border-coastal bg-white px-3.5 py-2.5 text-base text-ink focus:border-gulf-deep focus:outline-none"
                />
              </div>

              <button
                type="submit"
                disabled={submitting}
                className="min-h-[48px] w-full rounded-xl bg-mangrove px-4 py-3 text-base font-bold text-white shadow-sm transition hover:bg-gulf-deep disabled:opacity-60"
              >
                {submitting ? 'Updating…' : 'Update Password'}
              </button>

              <button
                type="button"
                onClick={() => {
                  clearError();
                  setLocalMessage(null);
                  setMode('signin');
                }}
                className="min-h-[44px] w-full text-sm font-semibold text-gulf-mid hover:underline"
              >
                Back to sign in
              </button>
            </form>
          )}
        </div>

        <p className="mt-5 text-center text-xs font-medium text-ink-muted">
          Invite-only field log. Contact the administrator for account access.
        </p>
      </div>
    </div>
  );
}
