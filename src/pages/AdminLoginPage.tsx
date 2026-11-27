import { useState } from 'react';
import { ArrowRight, ShieldAlert, ShieldCheck } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import type { AppRoute } from '../components/layout/Navbar';

interface AdminLoginPageProps {
  onNavigate: (path: AppRoute) => void;
}

export function AdminLoginPage({ onNavigate }: AdminLoginPageProps) {
  const { user, signInWithGoogle, logout } = useAuth();
  const { showToast } = useToast();
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleAdminGoogleSignIn = async () => {
    setError(null);
    setSubmitting(true);
    try {
      const signed = await signInWithGoogle();
      if (!signed.isAdmin) {
        setError(
          `Signed in as ${signed.email}, which does not hold CarePulse Administrator permissions. Sign in with the authorized administrator Google account.`
        );
        return;
      }
      showToast({
        variant: 'success',
        title: 'Signed in as Clinical Administrator',
      });
      onNavigate('/admin');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Administrator sign-in failed.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="mx-auto max-w-md px-4 sm:px-6 py-14">
      <div className="rounded-2xl border border-slate-200 bg-white p-8 shadow-sm">
        <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-sky-50 text-sky-700">
          <ShieldCheck className="h-5 w-5" aria-hidden="true" />
        </div>

        <h1 className="mt-5 text-2xl font-bold tracking-tight text-slate-900">
          Administrator Sign In
        </h1>
        <p className="mt-1.5 text-sm text-slate-600 leading-relaxed">
          Authenticate with your verified CarePulse Administrator Firebase account to manage
          appointments, inspect patient charts, dispatch SMS alerts, and audit logs.
        </p>

        {user && !user.isAdmin && (
          <div className="mt-4 flex items-start gap-2.5 rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-950">
            <ShieldAlert className="h-4 w-4 text-amber-700 shrink-0 mt-0.5" aria-hidden="true" />
            <div>
              <p>
                Currently signed in as <strong>{user.email}</strong> (Patient role).
              </p>
              <button
                type="button"
                onClick={() => logout()}
                className="mt-1 font-semibold underline"
              >
                Sign out to switch account
              </button>
            </div>
          </div>
        )}

        {user?.isAdmin && (
          <div className="mt-4 rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-xs text-emerald-900">
            Verified Administrator session active (<strong>{user.email}</strong>).
          </div>
        )}

        {error && (
          <div
            role="alert"
            className="mt-5 rounded-lg border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs font-medium text-rose-800"
          >
            {error}
          </div>
        )}

        <div className="mt-6 space-y-3">
          {user?.isAdmin ? (
            <button
              type="button"
              onClick={() => onNavigate('/admin')}
              className="w-full inline-flex items-center justify-center gap-2 rounded-lg bg-slate-900 px-4 py-2.5 text-sm font-semibold text-white hover:bg-slate-800 transition-colors"
            >
              Open Admin Console
              <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </button>
          ) : (
            <button
              type="button"
              disabled={submitting}
              onClick={handleAdminGoogleSignIn}
              className="w-full inline-flex items-center justify-center gap-2 rounded-lg bg-slate-900 px-4 py-2.5 text-sm font-semibold text-white hover:bg-slate-800 transition-colors disabled:opacity-50"
            >
              {submitting ? 'Verifying Role...' : 'Sign in with Google (Admin Access)'}
              <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
