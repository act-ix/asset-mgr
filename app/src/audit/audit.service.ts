import { Injectable } from '@nestjs/common';
import type { PoolClient } from 'pg';
import { auditContext } from './audit-context';

/** Keys whose values must never appear in audit rows (NFR-206, D§5.1). */
const SECRET_KEY_PATTERN = /secret|token|password|credential|apikey|api_key/i;
const REDACTED = '[REDACTED]';

export interface AuditEntry {
  action: string; // e.g. 'asset.update', 'user.preferences_update'
  entityType: string;
  entityId?: string;
  before?: unknown;
  after?: unknown;
}

/** Deep-copy with secret-named keys replaced by "[REDACTED]". */
export function redactSecrets(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(redactSecrets);
  if (value !== null && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>).map(([k, v]) => [
        k,
        SECRET_KEY_PATTERN.test(k) ? REDACTED : redactSecrets(v),
      ]),
    );
  }
  return value;
}

/** Restrict before/after objects to the fields that actually changed. */
export function changedFields(
  before: unknown,
  after: unknown,
): { before: unknown; after: unknown } {
  const isPlain = (v: unknown): v is Record<string, unknown> =>
    v !== null && typeof v === 'object' && !Array.isArray(v);
  if (!isPlain(before) || !isPlain(after)) return { before, after };

  const beforeDiff: Record<string, unknown> = {};
  const afterDiff: Record<string, unknown> = {};
  for (const key of new Set([...Object.keys(before), ...Object.keys(after)])) {
    if (JSON.stringify(before[key]) !== JSON.stringify(after[key])) {
      beforeDiff[key] = before[key];
      afterDiff[key] = after[key];
    }
  }
  return { before: beforeDiff, after: afterDiff };
}

/**
 * Append-only audit writer (P3-08, NFR-206, D§4.2). `record` takes the
 * caller's transaction client so the audit row commits or rolls back with
 * the mutation it describes. Actor and IP come from the interceptor's ALS
 * context; secret fields are redacted before storage.
 */
@Injectable()
export class AuditService {
  /** The request's session user from the interceptor's ALS context —
   *  shared source for audit rows and created_by/updated_by columns. */
  currentActorId(): string | undefined {
    return auditContext.getStore()?.actorId;
  }

  async record(client: PoolClient, entry: AuditEntry): Promise<void> {
    const ctx = auditContext.getStore() ?? {};
    const { before, after } =
      entry.before !== undefined && entry.after !== undefined
        ? changedFields(entry.before, entry.after)
        : { before: entry.before, after: entry.after };

    await client.query(
      `INSERT INTO audit_log (actor_id, action, entity_type, entity_id, before, after, source_ip)
       VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [
        ctx.actorId ?? null,
        entry.action,
        entry.entityType,
        entry.entityId ?? null,
        before === undefined ? null : JSON.stringify(redactSecrets(before)),
        after === undefined ? null : JSON.stringify(redactSecrets(after)),
        ctx.sourceIp ?? null,
      ],
    );
  }
}
