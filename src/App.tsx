import { useCallback, useEffect, useState } from 'react';
import { AuthProvider } from './context/AuthContext';
import { ToastProvider } from './context/ToastContext';
import { ErrorBoundary } from './components/ui/ErrorBoundary';
import { type AppRoute, Navbar } from './components/layout/Navbar';
import { LandingPage } from './pages/LandingPage';
import { PatientRegisterPage } from './pages/PatientRegisterPage';
import { PatientLoginPage } from './pages/PatientLoginPage';
import { PatientDashboardPage } from './pages/PatientDashboardPage';
import { BookAppointmentPage } from './pages/BookAppointmentPage';
import { AdminLoginPage } from './pages/AdminLoginPage';
import { AdminDashboardPage } from './pages/AdminDashboardPage';

const KNOWN_ROUTES: AppRoute[] = [
  '/',
  '/register',
  '/login',
  '/dashboard',
  '/book',
  '/book/success',
  '/admin/login',
  '/admin',
];

function normalizeRoute(pathname: string): AppRoute {
  if (KNOWN_ROUTES.includes(pathname as AppRoute)) {
    return pathname as AppRoute;
  }
  return '/';
}

function CarePulseShell() {
  const [currentRoute, setCurrentRoute] = useState<AppRoute>(() =>
    normalizeRoute(window.location.pathname)
  );
  const [preselectedDoctorId, setPreselectedDoctorId] = useState<string | null>(null);

  useEffect(() => {
    const onPopState = () => {
      setCurrentRoute(normalizeRoute(window.location.pathname));
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  const navigate = useCallback(
    (path: AppRoute, options?: { preselectedDoctorId?: string }) => {
      if (options?.preselectedDoctorId) {
        setPreselectedDoctorId(options.preselectedDoctorId);
      } else if (path !== '/book') {
        setPreselectedDoctorId(null);
      }

      if (window.location.pathname !== path) {
        window.history.pushState({}, '', path);
      }
      setCurrentRoute(path);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    },
    []
  );

  return (
    <div className="min-h-screen flex flex-col bg-slate-50 text-slate-900">
      <Navbar currentPath={currentRoute} onNavigate={navigate} />

      <main className="flex-1">
        {currentRoute === '/' && <LandingPage onNavigate={navigate} />}
        {currentRoute === '/register' && <PatientRegisterPage onNavigate={navigate} />}
        {currentRoute === '/login' && <PatientLoginPage onNavigate={navigate} />}
        {currentRoute === '/dashboard' && <PatientDashboardPage onNavigate={navigate} />}
        {(currentRoute === '/book' || currentRoute === '/book/success') && (
          <BookAppointmentPage
            preselectedDoctorId={preselectedDoctorId}
            onNavigate={navigate}
          />
        )}
        {currentRoute === '/admin/login' && <AdminLoginPage onNavigate={navigate} />}
        {currentRoute === '/admin' && <AdminDashboardPage onNavigate={navigate} />}
      </main>

      <footer className="border-t border-slate-200 bg-white py-6 px-4 sm:px-6">
        <div className="mx-auto max-w-7xl flex flex-col sm:flex-row items-center justify-between gap-3 text-xs text-slate-500">
          <p>© {new Date().getFullYear()} CarePulse Healthcare Management System</p>
          <div className="flex items-center gap-4">
            <button
              type="button"
              onClick={() => navigate('/register')}
              className="hover:text-slate-900"
            >
              Patient Registration
            </button>
            <button
              type="button"
              onClick={() => navigate('/book')}
              className="hover:text-slate-900"
            >
              Schedule Visit
            </button>
            <button
              type="button"
              onClick={() => navigate('/admin/login')}
              className="hover:text-slate-900"
            >
              Admin Sign In
            </button>
          </div>
        </div>
      </footer>
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <AuthProvider>
        <ToastProvider>
          <CarePulseShell />
        </ToastProvider>
      </AuthProvider>
    </ErrorBoundary>
  );
}
