/**
 * Fetch wrapper per D§11.1. The CSRF custom header (D§7.4:
 * `X-Requested-With: XMLHttpRequest`) is attached to every request — the
 * server requires it on mutations; sending it on all requests is harmless
 * and keeps the wrapper simple. Non-OK responses are parsed as RFC 7807
 * problem-details into ApiError (NFR-215).
 */
const CSRF_HEADER = 'X-Requested-With';

export interface ProblemDetails {
  type: string;
  title: string;
  status: number;
  detail?: string;
  traceId?: string;
  errors?: { field: string; message: string }[];
}

export class ApiError extends Error {
  constructor(readonly problem: ProblemDetails) {
    super(problem.title);
    this.name = 'ApiError';
  }

  get traceId(): string | undefined {
    return this.problem.traceId;
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(path, {
    ...init,
    headers: {
      Accept: 'application/json',
      [CSRF_HEADER]: 'XMLHttpRequest',
      ...init?.headers,
    },
    credentials: 'same-origin',
  });
  if (!response.ok) {
    let problem: ProblemDetails = {
      type: 'internal/unexpected',
      title: `Request failed: ${response.status}`,
      status: response.status,
      traceId: response.headers.get('x-trace-id') ?? undefined,
    };
    try {
      const body = (await response.json()) as Partial<ProblemDetails>;
      if (body.type && body.status) {
        problem = { ...problem, ...(body as ProblemDetails) };
      }
    } catch {
      // non-JSON error body: keep the fallback problem
    }
    // Global 401 handling (P3-05, D§7.3): an expired/absent session anywhere
    // sends the user to the login page. The error still propagates so
    // callers can settle their own state. The setup wizard (P8-09) is
    // pre-auth by design — its 401s (token gate) stay on the page.
    if (
      response.status === 401 &&
      !window.location.pathname.startsWith('/login') &&
      !window.location.pathname.startsWith('/setup')
    ) {
      window.location.assign('/login?reason=expired');
    }
    throw new ApiError(problem);
  }
  if (response.status === 204) return undefined as T;
  return (await response.json()) as T;
}

export function apiGet<T>(path: string): Promise<T> {
  return request<T>(path);
}

export function apiPost<T>(path: string, body: unknown): Promise<T> {
  return request<T>(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

export function apiPut<T>(path: string, body: unknown): Promise<T> {
  return request<T>(path, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

export function apiPatch<T>(path: string, body: unknown): Promise<T> {
  return request<T>(path, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

export function apiDelete(path: string): Promise<void> {
  return request<void>(path, { method: 'DELETE' });
}
