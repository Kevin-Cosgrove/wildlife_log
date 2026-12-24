import { NavLink, Outlet } from 'react-router-dom';
import { BookOpen, Camera, Compass, LogOut, MapPin, User } from 'lucide-react';
import { useAuth } from '../features/auth/AuthContext';

const navItems = [
  { to: '/', label: 'Dex', icon: BookOpen, end: true },
  { to: '/log', label: 'Log Sighting', icon: Camera, end: false },
  { to: '/map', label: 'Map', icon: MapPin, end: false },
  { to: '/account', label: 'Account', icon: User, end: false },
];

export function AppShell() {
  const { user, signOut } = useAuth();

  return (
    <div className="min-h-dvh bg-sand text-ink flex flex-col">
      <header className="sticky top-0 z-30 border-b-2 border-gulf-mid bg-gulf-deep text-white shadow-sm">
        <div className="mx-auto flex max-w-5xl items-center justify-between px-4 py-3">
          <div className="flex items-center gap-2.5">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-mangrove text-white">
              <Compass className="h-6 w-6" aria-hidden="true" />
            </div>
            <div>
              <span className="block text-base font-bold leading-tight tracking-tight">
                Wildlife Dex
              </span>
              <span className="block text-xs font-medium text-gulf-light">
                Southwest Florida
              </span>
            </div>
          </div>

          <div className="flex items-center gap-3">
            <nav aria-label="Primary desktop navigation" className="hidden md:flex items-center gap-1">
              {navItems.map(({ to, label, icon: Icon, end }) => (
                <NavLink
                  key={to}
                  to={to}
                  end={end}
                  className={({ isActive }) =>
                    `inline-flex min-h-[44px] items-center gap-2 rounded-xl px-3.5 py-2 text-sm font-semibold transition ${
                      isActive
                        ? 'bg-mangrove text-white'
                        : 'text-gulf-light hover:bg-gulf-mid hover:text-white'
                    }`
                  }
                >
                  <Icon className="h-4 w-4" aria-hidden="true" />
                  <span>{label}</span>
                </NavLink>
              ))}
            </nav>

            <button
              type="button"
              onClick={signOut}
              aria-label="Sign out"
              className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center gap-2 rounded-xl border border-gulf-mid bg-gulf-mid/60 px-3 py-2 text-sm font-semibold text-white transition hover:bg-coral"
            >
              <LogOut className="h-4 w-4" aria-hidden="true" />
              <span className="hidden sm:inline">Sign Out</span>
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto w-full max-w-5xl flex-1 px-4 pb-24 pt-5 md:pb-8">
        <Outlet />
      </main>

      <nav
        aria-label="Primary mobile navigation"
        className="pb-safe fixed inset-x-0 bottom-0 z-30 border-t-2 border-border-coastal bg-surface shadow-lg md:hidden"
      >
        <div className="mx-auto grid max-w-md grid-cols-4 gap-1 px-2 pt-1.5">
          {navItems.map(({ to, label, icon: Icon, end }) => (
            <NavLink
              key={to}
              to={to}
              end={end}
              className={({ isActive }) =>
                `flex min-h-[48px] min-w-[44px] flex-col items-center justify-center gap-0.5 rounded-xl px-1 py-1.5 text-xs font-bold transition ${
                  isActive
                    ? 'bg-gulf-light text-gulf-deep'
                    : 'text-ink-muted hover:text-gulf-deep'
                }`
              }
            >
              <Icon className="h-5 w-5" aria-hidden="true" />
              <span className="truncate">{label}</span>
            </NavLink>
          ))}
        </div>
      </nav>

      {user?.email && (
        <span className="sr-only" data-testid="authenticated-user-email">
          Signed in as {user.email}
        </span>
      )}
    </div>
  );
}
