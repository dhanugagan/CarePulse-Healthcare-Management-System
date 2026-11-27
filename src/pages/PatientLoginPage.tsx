import React, { useState } from 'react';
import { ArrowRight, LockKeyhole } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import type { AppRoute } from '../components/layout/Navbar';

interface PatientLoginPageProps {
  onNavigate: (path: AppRoute) => void;
}

export function PatientLoginPage({ onNavigate }: PatientLoginPageProps) {
  const { user, signInWithGoogle, signInWithEmail } = useAuth();
  const { showToast } = useToast();
  const [showEmailForm, setShowEmailForm] = useState(false);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleGoogleSignIn = async () => {
    setError(null);
    setSubmitting(true);
    try {
      const signedUser = await signInWithGoogle();
      showToast({
        variant: 'success',
        title: `Signed in as ${signedUser.name}`,
      });
      if (signedUser.patient) {
        onNavigate('/dashboard');
      } else {
        onNavigate('/register');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Firebase Google sign-in failed.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleEmailSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      const signedUser = await signInWithEmail(email, password);
      if (!signedUser.emailVerified) {
        setError('Please verify your email address from the verification link sent to your inbox.');
        return;
      }
      showToast({ variant: 'success', title: `Welcome back, ${signedUser.name}` });
      onNavigate(signedUser.patient ? '/dashboard' : '/register');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to sign in.';
      if (msg.includes('operation-not-allowed')) {
        setError(
          'Email/Password sign-in is not enabled in Firebase Console yet. Use Google Sign-In above or enable Email/Password under Authentication → Sign-in method.'
        );
      } else {
        setError(msg);
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="mx-auto max-w-md px-4 sm:px-6 py-14">
      <div className="rounded-2xl border border-slate-200 bg-white p-8 shadow-sm">
        <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-teal-50 text-teal-700">
          <LockKeyhole className="h-5 w-5" aria-hidden="true" />
        </div>
        <h1 className="mt-5 text-2xl font-bold tracking-tight text-slate-900">
          Patient Portal Sign In
        </h1>
        <p className="mt-1.5 text-sm text-slate-600">
          Sign in with Firebase Authentication to access your appointments, clinical profile, and
          private medical documents.
        </p>

        {user && (
          <div className="mt-4 rounded-lg border border-teal-200 bg-teal-50 px-3.5 py-2.5 text-xs text-teal-900">
            Signed in as <strong>{user.email}</strong>.{' '}
            <button
              type="button"
              onClick={() => onNavigate(user.patient ? '/dashboard' : '/register')}
              className="font-semibold underline ml-1"
            >
              {user.patient ? 'Go to Dashboard' : 'Complete Patient Registration'}
            </button>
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

        <div className="mt-6 space-y-4">
          <button
            type="button"
            disabled={submitting}
            onClick={handleGoogleSignIn}
            className="w-full inline-flex items-center justify-center gap-2 rounded-lg bg-teal-700 px-4 py-2.5 text-sm font-semibold text-white hover:bg-teal-800 transition-colors disabled:opacity-50"
          >
            {submitting ? 'Signing In...' : 'Continue with Google (Firebase Auth)'}
            <ArrowRight className="h-4 w-4" aria-hidden="true" />
          </button>

          <button
            type="button"
            onClick={() => setShowEmailForm((prev) => !prev)}
            className="w-full text-center text-xs font-medium text-slate-600 hover:text-slate-900"
          >
            {showEmailForm ? 'Hide Email & Password Sign-In' : 'Use Email & Password instead'}
          </button>

          {showEmailForm && (
            <form onSubmit={handleEmailSubmit} className="space-y-3 pt-3 border-t border-slate-100">
              <div>
                <label htmlFor="login-email" className="block text-xs font-medium text-slate-700 mb-1">
                  Email Address
                </label>
                <input
                  id="login-email"
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-3.5 py-2.5 text-sm"
                />
              </div>
              <div>
                <label htmlFor="login-password" className="block text-xs font-medium text-slate-700 mb-1">
                  Password
                </label>
                <input
                  id="login-password"
                  type="password"
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-3.5 py-2.5 text-sm"
                />
              </div>
              <button
                type="submit"
                disabled={submitting}
                className="w-full rounded-lg border border-slate-300 bg-white px-4 py-2.5 text-sm font-semibold text-slate-800 hover:bg-slate-50"
              >
                Sign In with Email
              </button>
            </form>
          )}
        </div>

        <div className="mt-6 pt-5 border-t border-slate-100 flex items-center justify-between text-xs text-slate-600">
          <span>New patient at CarePulse?</span>
          <button
            type="button"
            onClick={() => onNavigate('/register')}
            className="font-semibold text-teal-700 hover:text-teal-800"
          >
            Register Patient Profile
          </button>
        </div>
      </div>
    </div>
  );
}
