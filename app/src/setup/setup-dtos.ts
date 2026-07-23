/**
 * Setup wizard DTOs (P8-09, FR-183, D§13a). Kept dependency-light (zod +
 * settings-dtos only) so the OpenAPI document and contract tests can import
 * them without dragging the service graph — which transitively reaches the
 * ESM-only `openid-client` and breaks CJS Jest suites (P8-04/P8-08
 * precedent).
 */
import { z } from 'zod';
import { putDatabaseSchema } from '../settings/settings-dtos';

export const setupTokenEntrySchema = z
  .object({ token: z.string().trim().min(1).max(600) })
  .strict();

export const setupModeChoiceSchema = z.object({ mode: z.enum(['GUIDED', 'AUTOMATIC']) }).strict();

export const setupDatabaseStepSchema = putDatabaseSchema
  .extend({ initializeSchema: z.boolean().optional() })
  .strict();

export const setupObjectStorageSchema = z
  .object({
    mode: z.enum(['EXISTING', 'CREATE']),
    bucket: z
      .string()
      .trim()
      .min(3)
      .max(63)
      .regex(/^[a-z0-9.-]+$/),
    region: z
      .string()
      .trim()
      .min(1)
      .max(30)
      .regex(/^[a-z0-9-]+$/),
  })
  .strict();

export const setupStatusSchema = z.object({ setupMode: z.boolean() }).strict();

/** Temporary elevated credentials for automatic mode (P8-10, FR-183 #7):
 *  either an assumable role ARN (preferred) or temporary access keys.
 *  Values go to the in-process store only — never persisted or logged. */
export const setupCredentialsSchema = z.union([
  z
    .object({
      roleArn: z
        .string()
        .trim()
        .regex(/^arn:aws:iam::\d{12}:role\/[\w+=,.@/-]+$/),
    })
    .strict(),
  z
    .object({
      accessKeyId: z.string().trim().min(16).max(128),
      secretAccessKey: z.string().trim().min(16).max(256),
      sessionToken: z.string().trim().min(1).max(4096).optional(),
    })
    .strict(),
]);

export const setupCredentialsResultSchema = z
  .object({
    configured: z.boolean(),
    source: z.enum(['ASSUMED_ROLE', 'ACCESS_KEYS']),
    expiresAt: z.string(),
  })
  .strict();

export const completionReportSchema = z
  .object({
    completedAt: z.string(),
    steps: z.array(
      z
        .object({
          step: z.string(),
          status: z.enum(['pending', 'in_progress', 'passed', 'skipped', 'failed']),
          actor: z.enum(['administrator', 'installer']),
          summary: z.string().nullable(),
          output: z.string().nullable(),
        })
        .strict(),
    ),
    verification: z.array(
      z.object({ check: z.string(), ok: z.boolean(), detail: z.string() }).strict(),
    ),
    policy: z.record(z.string(), z.unknown()),
    revocation: z.array(z.string()),
  })
  .strict();

const checkResultSchema = z
  .object({
    id: z.string(),
    label: z.string(),
    status: z.enum(['ok', 'failed', 'skipped']),
    detail: z.string(),
  })
  .strict();

const stepRecordSchema = z
  .object({
    status: z.enum(['pending', 'in_progress', 'passed', 'skipped', 'failed']),
    summary: z.string().optional(),
    output: z.string().optional(),
    actor: z.enum(['administrator', 'installer']),
    updatedAt: z.string(),
  })
  .strict();

export const setupDescriptionSchema = z
  .object({
    setupMode: z.boolean(),
    mode: z.enum(['GUIDED', 'AUTOMATIC']).nullable(),
    requiredSteps: z.array(z.string()),
    deferrableSteps: z.array(z.string()),
    steps: z.record(z.string(), stepRecordSchema),
    boundUserId: z.string().nullable(),
    completedAt: z.string().nullable(),
    prerequisites: z.array(checkResultSchema),
    migrations: z
      .object({
        applied: z.number(),
        available: z.number(),
        pending: z.array(z.string()),
        current: z.boolean(),
      })
      .strict(),
    automaticState: z.enum(['waiting_for_sso', 'resumed']).nullable(),
    credentialsConfigured: z.boolean(),
  })
  .strict();
