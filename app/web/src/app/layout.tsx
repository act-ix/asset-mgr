import { useEffect, useRef, useState } from 'react';
import { Link, NavLink, Outlet } from 'react-router';
import { useSessionUser } from '@/features/auth/session-provider';
import { NotificationBell } from '@/features/notifications/notification-bell';
import { apiPost } from '@/lib/api';
import { cn } from '@/lib/utils';

const navLinkClass = ({ isActive }: { isActive: boolean }): string =>
  cn(
    'block rounded-md px-3 py-2 text-sm font-medium',
    isActive
      ? 'bg-surface-raised text-text'
      : 'text-text-muted hover:bg-surface-raised hover:text-text',
  );

/**
 * Application shell (D§11.2): left sidebar navigation with the bottom-left
 * user menu; header with the page outlet. Links for phases not yet built
 * (Reports P7, Notifications P6, Settings P8) appear as they land — the
 * server enforces roles regardless of what the client renders (FR-166).
 */
export function AppLayout() {
  const user = useSessionUser();
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement | null>(null);

  // Close the popover on outside click or Escape (FR-175).
  useEffect(() => {
    if (!menuOpen) return;
    const onPointerDown = (e: PointerEvent): void => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) setMenuOpen(false);
    };
    const onKeyDown = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') setMenuOpen(false);
    };
    window.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [menuOpen]);

  const signOut = (): void => {
    apiPost<void>('/api/v1/auth/logout', {})
      .catch(() => undefined) // a dead session is signed out already
      .finally(() => window.location.assign('/login'));
  };

  return (
    <div className="flex min-h-screen bg-background text-text">
      <aside className="flex w-56 flex-col border-r border-border-token bg-surface">
        <div className="px-4 py-5 text-lg font-semibold">Asset Manager</div>
        <nav aria-label="Primary" className="flex-1 space-y-1 px-2">
          <NavLink to="/" end className={navLinkClass}>
            Dashboard
          </NavLink>
          <NavLink to="/assets" className={navLinkClass}>
            Assets
          </NavLink>
          <NavLink to="/reports" className={navLinkClass}>
            Reports
          </NavLink>
          {user?.role === 'APP_ADMIN' && (
            <NavLink to="/settings" className={navLinkClass}>
              Settings
            </NavLink>
          )}
        </nav>
        <div ref={menuRef} className="relative border-t border-border-token p-3">
          <button
            type="button"
            onClick={() => setMenuOpen((open) => !open)}
            aria-expanded={menuOpen}
            aria-haspopup="menu"
            className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm hover:bg-surface-raised"
          >
            <span
              aria-hidden="true"
              className="flex h-7 w-7 items-center justify-center rounded-full bg-primary text-xs font-semibold text-white dark:text-slate-900"
            >
              {user?.displayName?.slice(0, 1).toUpperCase() ?? '?'}
            </span>
            <span className="min-w-0">
              <span className="block truncate font-medium">{user?.displayName}</span>
              <span className="block truncate text-xs text-text-muted">{user?.email}</span>
            </span>
          </button>
          {menuOpen && (
            <div
              role="menu"
              aria-label="User menu"
              className="absolute bottom-full left-3 right-3 mb-1 rounded-md border border-border-token bg-surface py-1 shadow-lg"
            >
              <Link
                to="/profile"
                role="menuitem"
                onClick={() => setMenuOpen(false)}
                className="block w-full px-3 py-2 text-left text-sm text-text-muted hover:bg-surface-raised hover:text-text"
              >
                Profile
              </Link>
              {user?.role === 'APP_ADMIN' && (
                <Link
                  to="/settings"
                  role="menuitem"
                  onClick={() => setMenuOpen(false)}
                  className="block w-full px-3 py-2 text-left text-sm text-text-muted hover:bg-surface-raised hover:text-text"
                >
                  System Settings
                </Link>
              )}
              <button
                type="button"
                role="menuitem"
                onClick={signOut}
                className="block w-full px-3 py-2 text-left text-sm text-text-muted hover:bg-surface-raised hover:text-text"
              >
                Sign out
              </button>
            </div>
          )}
        </div>
      </aside>
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Header (D§11.2): notification bell with open count (FR-130/143). */}
        <header className="flex h-12 items-center justify-end border-b border-border-token bg-surface px-4">
          <NotificationBell />
        </header>
        <main className="min-w-0 flex-1 p-6">
          <Outlet />
        </main>
      </div>
    </div>
  );
}
