import { AsyncLocalStorage } from 'node:async_hooks';

export interface AuditRequestContext {
  actorId?: string;
  sourceIp?: string;
}

/** Per-request actor/IP context, populated by AuditInterceptor so services
 *  writing audit rows never need the request object plumbed through. */
export const auditContext = new AsyncLocalStorage<AuditRequestContext>();
