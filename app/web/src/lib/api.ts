/**
 * Fetch wrapper per D§11.1. The CSRF custom header is attached to every
 * request from day one (D§7.4 requires it on mutations; sending it on all
 * requests is harmless and keeps the wrapper simple). Problem-details
 * error mapping (NFR-215) is completed in P0-08.
 */
const CSRF_HEADER = 'x-asset-mgr-csrf';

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
    throw new Error(`Request failed: ${response.status}`);
  }
  return (await response.json()) as T;
}

export function apiGet<T>(path: string): Promise<T> {
  return request<T>(path);
}
