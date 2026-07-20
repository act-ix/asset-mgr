/**
 * Client-error reporting (NFR-215 #4, D§11.6): posts exception reports to
 * the rate-limited intake endpoint so client failures are operator-visible.
 * Debounced by message and capped per session; reporting failures are
 * swallowed — the reporter must never create an error loop.
 */
import { ApiError } from './api';

const MAX_REPORTS_PER_SESSION = 20;
const DEDUPE_WINDOW_MS = 10_000;

let sessionReportCount = 0;
const recentMessages = new Map<string, number>();

export function reportClientError(error: unknown, route?: string): void {
  if (sessionReportCount >= MAX_REPORTS_PER_SESSION) return;

  const err = error instanceof Error ? error : new Error(String(error));
  const now = Date.now();
  const lastSent = recentMessages.get(err.message);
  if (lastSent && now - lastSent < DEDUPE_WINDOW_MS) return;
  recentMessages.set(err.message, now);
  sessionReportCount += 1;

  const traceId = error instanceof ApiError ? error.traceId : undefined;
  const payload = {
    message: err.message.slice(0, 2000),
    stack: err.stack?.slice(0, 20000),
    route: route ?? window.location.pathname,
    ...(traceId ? { traceId } : {}),
  };

  void fetch('/api/v1/client-errors', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'XMLHttpRequest' },
    body: JSON.stringify(payload),
    credentials: 'same-origin',
    keepalive: true,
  }).catch(() => undefined);
}

/** Wire window-level capture; call once at app bootstrap. */
export function installGlobalErrorReporting(): void {
  window.addEventListener('error', (event) => {
    reportClientError(event.error ?? event.message);
  });
  window.addEventListener('unhandledrejection', (event) => {
    reportClientError(event.reason);
  });
}
