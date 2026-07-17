/**
 * Fetch wrapper per D§11.1. The CSRF custom header is attached to every
 * request from day one (D§7.4 requires it on mutations; sending it on all
 * requests is harmless and keeps the wrapper simple). Non-OK responses are
 * parsed as RFC 7807 problem-details into ApiError (NFR-215).
 */
const CSRF_HEADER = 'x-asset-mgr-csrf';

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
      [CSRF_HEADER]: '1',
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
    throw new ApiError(problem);
  }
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
