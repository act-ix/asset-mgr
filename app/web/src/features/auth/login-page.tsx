import { useSearchParams } from 'react-router';
import { messageForProblemType } from '@/lib/error-catalog';

const REASON_MESSAGES: Record<string, string> = {
  timeout: 'You were signed out after a period of inactivity. Please sign in again.',
  expired: 'Your session has ended. Please sign in again.',
};

/** Login page (P3-05, D§7.1): full-page navigations to the OIDC start
 *  endpoints. Failed callbacks land back here with ?error=<catalog slug>. */
export function LoginPage() {
  const [params] = useSearchParams();
  const error = params.get('error');
  const reason = params.get('reason');
  const notice = error
    ? messageForProblemType(`auth/${error}`)
    : reason
      ? REASON_MESSAGES[reason]
      : null;

  return (
    <div className="flex min-h-screen items-center justify-center bg-background px-4 text-text">
      <div className="w-full max-w-sm">
        <h1 className="text-center text-2xl font-semibold text-text">Asset Manager</h1>
        <p className="mt-1 text-center text-sm text-text-muted">Sign in to continue</p>

        {notice && (
          <p
            role="alert"
            className="mt-4 rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-200"
          >
            {notice}
          </p>
        )}

        <div className="mt-6 space-y-3">
          <a
            href="/api/v1/auth/login/google"
            className="flex w-full items-center justify-center rounded-md border border-border-token bg-surface px-4 py-2 text-sm font-medium text-text hover:bg-surface-raised"
          >
            Sign in with Google
          </a>
          <a
            href="/api/v1/auth/login/microsoft"
            className="flex w-full items-center justify-center rounded-md border border-border-token bg-surface px-4 py-2 text-sm font-medium text-text hover:bg-surface-raised"
          >
            Sign in with Microsoft
          </a>
        </div>
      </div>
    </div>
  );
}
