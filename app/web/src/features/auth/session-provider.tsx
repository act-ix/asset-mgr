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

/** Client-side timeout choreography (P3-05, NFR-202, D§7.3): warn at 55 min
 *  idle, sign out at 60 min to match the server's rolling window. */
export const IDLE_WARN_MS = 55 * 60 * 1000;
export const IDLE_LOGOUT_MS = 60 * 60 * 1000;
const CHECK_INTERVAL_MS = 15 * 1000;
const ACTIVITY_EVENTS = ['pointerdown', 'keydown', 'wheel', 'touchstart'] as const;

export interface SessionUser {
  id: string;
  email: string;
  displayName: string;
  role: string;
  preferences: unknown;
}

const SessionContext = createContext<SessionUser | null>(null);

export function useSessionUser(): SessionUser | null {
  return useContext(SessionContext);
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
        if (!cancelled) setUser(me);
      })
      .catch(() => {
        // ApiError 401 already redirected; anything else falls through to
        // the route error boundary on first real API use.
      });
    return () => {
      cancelled = true;
    };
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
      <div className="flex min-h-screen items-center justify-center text-sm text-slate-500">
        Loading…
      </div>
    );
  }

  return (
    <SessionContext.Provider value={user}>
      {children}
      {warned && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="idle-warning-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60"
        >
          <div className="w-full max-w-sm rounded-lg bg-white p-6 shadow-xl">
            <h2 id="idle-warning-title" className="text-lg font-semibold">
              Still there?
            </h2>
            <p className="mt-2 text-sm text-slate-600">
              You have been inactive for a while. For your security you will be signed out in 5
              minutes.
            </p>
            <div className="mt-4 flex justify-end">
              <button
                type="button"
                onClick={staySignedIn}
                disabled={extending}
                className="rounded-md bg-slate-900 px-4 py-2 text-sm font-medium text-white hover:bg-slate-700 disabled:opacity-50"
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
