import { useEffect } from 'react';
import { useLocation, useNavigate, useRouteError } from 'react-router';
import { ApiError } from '@/lib/api';
import { reportClientError } from '@/lib/client-errors';
import { messageForProblemType } from '@/lib/error-catalog';

/**
 * Route-level error boundary (NFR-215 #3, D§11.6): friendly error state with
 * a Retry action and the traceId; rendered inside the layout so the shell
 * stays interactive. Also reports the failure to the client-error intake.
 */
export function RouteErrorBoundary() {
  const error = useRouteError();
  const navigate = useNavigate();
  const location = useLocation();

  useEffect(() => {
    reportClientError(error, location.pathname);
  }, [error, location.pathname]);

  const problem = error instanceof ApiError ? error.problem : undefined;
  const message = problem
    ? messageForProblemType(problem.type)
    : 'Something went wrong while showing this page.';
  const traceId = problem?.traceId;

  return (
    <div role="alert" className="mx-auto mt-16 max-w-md rounded-lg border p-6 text-center">
      <h2 className="text-lg font-semibold">Something went wrong</h2>
      <p className="mt-2 text-sm opacity-80">{message}</p>
      {traceId ? (
        <p className="mt-2 font-mono text-xs opacity-60" data-testid="trace-id">
          Trace ID: {traceId}
        </p>
      ) : null}
      <button
        type="button"
        className="mt-4 rounded-md border px-4 py-2 text-sm font-medium"
        onClick={() => void navigate(0)}
      >
        Retry
      </button>
    </div>
  );
}
