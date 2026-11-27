import { useState } from 'react';
import { HeartPulse, Menu, X } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';

export type AppRoute =
  | '/'
  | '/register'
  | '/login'
  | '/dashboard'
  | '/book'
  | '/book/success'
  | '/admin/login'
  | '/admin';

interface NavbarProps {
  currentPath: string;
  onNavigate: (path: AppRoute) => void;
}

export function Navbar({ currentPath, onNavigate }: NavbarProps) {
  const { user, logout } = useAuth();
  const [mobileOpen, setMobileOpen] = useState(false);

  const navLinks: Array<{ label: string; path: AppRoute }> = [
    { label: 'Home', path: '/' },
    { label: 'Register', path: '/register' },
    { label: 'Book Visit', path: '/book' },
    { label: 'Patient Portal', path: '/dashboard' },
    { label: 'Admin Console', path: '/admin' },
  ];

  const handleLinkClick = (path: AppRoute) => {
    setMobileOpen(false);
    onNavigate(path);
  };

  const handlePrimaryAction = async () => {
    setMobileOpen(false);
    if (user) {
      await logout();
      onNavigate('/');
    } else {
      onNavigate('/login');
    }
  };

  return (
    <header className="sticky top-0 z-40 border-b border-slate-200 bg-white/95 backdrop-blur-sm">
      <div className="mx-auto flex max-w-7xl items-center justify-between gap-8 px-4 sm:px-6 h-16">
        {/* Zone 1: Brand Wordmark */}
        <button
          type="button"
          onClick={() => handleLinkClick('/')}
          className="inline-flex items-center gap-2.5 text-lg font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600 rounded-md px-1"
        >
          <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-teal-700 text-white">
            <HeartPulse className="h-4.5 w-4.5" aria-hidden="true" />
          </span>
          <span className="font-display">CarePulse</span>
        </button>

        {/* Zone 2: Single-line Text Navigation Links */}
        <nav className="hidden md:flex items-center gap-6" aria-label="Primary navigation">
          {navLinks.map((link) => {
            const active =
              currentPath === link.path ||
              (link.path === '/admin' && currentPath === '/admin/login') ||
              (link.path === '/book' && currentPath === '/book/success');
            return (
              <button
                key={link.path}
                type="button"
                onClick={() => handleLinkClick(link.path)}
                className={`text-sm font-medium whitespace-nowrap shrink-0 pb-0.5 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600 rounded ${
                  active
                    ? 'text-teal-800 border-b-2 border-teal-700'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {link.label}
              </button>
            );
          })}
        </nav>

        {/* Zone 3: Single Primary Action */}
        <div className="hidden md:flex items-center shrink-0">
          <button
            type="button"
            onClick={() => void handlePrimaryAction()}
            className="rounded-lg bg-slate-900 px-4 py-2 text-sm font-medium text-white hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600"
          >
            {user ? 'Sign Out' : 'Sign In'}
          </button>
        </div>

        {/* Mobile Drawer Trigger */}
        <button
          type="button"
          onClick={() => setMobileOpen((prev) => !prev)}
          aria-label={mobileOpen ? 'Close navigation menu' : 'Open navigation menu'}
          aria-expanded={mobileOpen}
          className="md:hidden inline-flex h-11 w-11 items-center justify-center rounded-lg border border-slate-200 text-slate-700 hover:bg-slate-50"
        >
          {mobileOpen ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
        </button>
      </div>

      {/* Responsive Mobile Navigation Drawer */}
      {mobileOpen && (
        <div className="md:hidden border-t border-slate-200 bg-white px-4 py-3 space-y-1">
          {navLinks.map((link) => {
            const active =
              currentPath === link.path ||
              (link.path === '/admin' && currentPath === '/admin/login') ||
              (link.path === '/book' && currentPath === '/book/success');
            return (
              <button
                key={link.path}
                type="button"
                onClick={() => handleLinkClick(link.path)}
                className={`block w-full text-left rounded-lg px-3 py-2.5 text-sm font-medium transition-colors ${
                  active
                    ? 'bg-teal-50 text-teal-800'
                    : 'text-slate-700 hover:bg-slate-50'
                }`}
              >
                {link.label}
              </button>
            );
          })}
          <div className="pt-2 border-t border-slate-100">
            <button
              type="button"
              onClick={() => void handlePrimaryAction()}
              className="w-full rounded-lg bg-slate-900 px-4 py-2.5 text-sm font-medium text-white hover:bg-slate-800 transition-colors"
            >
              {user ? `Sign Out (${user.name})` : 'Sign In'}
            </button>
          </div>
        </div>
      )}
    </header>
  );
}
