import { AsyncLocalStorage } from 'node:async_hooks';

export interface TraceStore {
  traceId: string;
}

/** Request-scoped trace context (D§4.2): one traceId per request, carried
 *  through logs and returned in problem-details bodies (NFR-215/225). */
export const traceContext = new AsyncLocalStorage<TraceStore>();

export function currentTraceId(): string | undefined {
  return traceContext.getStore()?.traceId;
}
