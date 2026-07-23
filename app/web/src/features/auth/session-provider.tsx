import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { apiGet, ApiError } from '@/lib/api';
import { applyTheme, isThemePreference, watchSystemTheme } from '@/lib/theme';

/** Client-side timeout choreography (P3-05, NFR-202, D§7.3): warn at 55 min
 *  idle, sign out at 60 min to match the server's rolling window. */
export const IDLE_WARN_MS = 55 * 60 * 1000;
export const IDLE_LOGOUT_MS = 60 * 60 * 1000;
const CHECK_INTERVAL_MS = 15 * 1000;
const ACTIVITY_EVENTS = ['pointerdown', 'keydown', 'wheel', 'touchstart'] as const;

export interface UserPreferences {
  theme?: 'light' | 'dark' | 'system';
  emailNotifications?: boolean;
}

export interface SessionUser {
  id: string;
  email: string;
  displayName: string;
  role: string;
  preferences: UserPreferences | null;
}

const SessionContext = createContext<SessionUser | null>(null);
const SessionUpdateContext = createContext<(prefs: UserPreferences) => void>(() => undefined);

export function useSessionUser(): SessionUser | null {
  return useContext(SessionContext);
}

/** Lets the profile page push saved preferences back into the session
 *  context (and the theme) without a full /me refetch (FR-176). */
export function useUpdateSessionPreferences(): (prefs: UserPreferences) => void {
  return useContext(SessionUpdateContext);
}

/** Server value is authoritative (FR-177): apply + mirror on every load. */
function syncTheme(preferences: UserPreferences | null): void {
  const pref = preferences?.theme;
  applyTheme(isThemePreference(pref) ? pref : 'system');
}

function redirectToLogin(reason: string): void {
  window.location.assign(`/login?reason=${reason}`);
}

/**
 * Loads the current user (any 401 redirects to /login via the api wrapper),
 * tracks user activity, and renders the 55-minute idle warning modal. "Stay
 * signed in" calls GET /me, which refreshes the server's rolling window.
 * Once the warning is showing, ambient activity no longer counts — only the
 * explicit button press extends the session.
 */
export function SessionProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<SessionUser | null>(null);
  const [warned, setWarned] = useState(false);
  const [extending, setExtending] = useState(false);
  const lastActivityRef = useRef(0);
  const warnedRef = useRef(false);

  useEffect(() => {
    let cancelled = false;
    apiGet<SessionUser>('/api/v1/me')
      .then((me) => {
        if (cancelled) return;
        setUser(me);
        syncTheme(me.preferences);
      })
      .catch((err: unknown) => {
        // First-run setup mode (FR-183 #1): the API refuses non-exempt
        // routes with setup/incomplete — send the browser to the wizard.
        if (err instanceof ApiError && err.problem.type.includes('setup/incomplete')) {
          window.location.assign('/setup');
        }
        // ApiError 401 already redirected; anything else falls through to
        // the route error boundary on first real API use.
      });
    return () => {
      cancelled = true;
    };
  }, []);

  // Follow OS scheme changes while the preference is `system` (D§11.3).
  const userRef = useRef<SessionUser | null>(null);
  useEffect(() => {
    userRef.current = user;
  }, [user]);
  useEffect(() => {
    return watchSystemTheme(() => {
      const pref = userRef.current?.preferences?.theme;
      return isThemePreference(pref) ? pref : 'system';
    });
  }, []);

  const updatePreferences = useCallback((prefs: UserPreferences) => {
    setUser((current) => {
      if (!current) return current;
      const merged = { ...current.preferences, ...prefs };
      syncTheme(merged);
      return { ...current, preferences: merged };
    });
  }, []);

  useEffect(() => {
    lastActivityRef.current = Date.now();
    const onActivity = (): void => {
      if (!warnedRef.current) lastActivityRef.current = Date.now();
    };
    for (const event of ACTIVITY_EVENTS) window.addEventListener(event, onActivity, true);

    const timer = window.setInterval(() => {
      const idle = Date.now() - lastActivityRef.current;
      if (idle >= IDLE_LOGOUT_MS) {
        redirectToLogin('timeout');
      } else if (idle >= IDLE_WARN_MS) {
        warnedRef.current = true;
        setWarned(true);
      }
    }, CHECK_INTERVAL_MS);

    return () => {
      for (const event of ACTIVITY_EVENTS) window.removeEventListener(event, onActivity, true);
      window.clearInterval(timer);
    };
  }, []);

  const staySignedIn = useCallback(() => {
    setExtending(true);
    apiGet<SessionUser>('/api/v1/me')
      .then(() => {
        lastActivityRef.current = Date.now();
        warnedRef.current = false;
        setWarned(false);
      })
      .catch((err: unknown) => {
        if (err instanceof ApiError && err.problem.status === 401) {
          redirectToLogin('expired');
        }
      })
      .finally(() => setExtending(false));
  }, []);

  if (!user) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-background text-sm text-text-muted">
        Loading…
      </div>
    );
  }

  return (
    <SessionContext.Provider value={user}>
      <SessionUpdateContext.Provider value={updatePreferences}>
        {children}
      </SessionUpdateContext.Provider>
      {warned && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="idle-warning-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60"
        >
          <div className="w-full max-w-sm rounded-lg border border-border-token bg-surface p-6 text-text shadow-xl">
            <h2 id="idle-warning-title" className="text-lg font-semibold">
              Still there?
            </h2>
            <p className="mt-2 text-sm text-text-muted">
              You have been inactive for a while. For your security you will be signed out in 5
              minutes.
            </p>
            <div className="mt-4 flex justify-end">
              <button
                type="button"
                onClick={staySignedIn}
                disabled={extending}
                className="rounded-md bg-primary px-4 py-2 text-sm font-medium text-white disabled:opacity-50 dark:text-slate-900"
              >
                {extending ? 'One moment…' : 'Stay signed in'}
              </button>
            </div>
          </div>
        </div>
      )}
    </SessionContext.Provider>
  );
}
