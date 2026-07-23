import { z } from 'zod';

/**
 * System Settings — integrations DTOs (P8-04, FR-180/181/182, D§13).
 * Every secret-bearing field is WRITE-ONLY: it appears in request schemas
 * but never in a response schema — reads return only the SecretMetadata
 * shape { configured, lastFour, updatedAt } (FR-180, contract-tested).
 */

// ---------- shared ----------

export const secretMetadataSchema = z
  .object({
    configured: z.boolean(),
    lastFour: z.string().nullable(),
    updatedAt: z.string().nullable(),
  })
  .strict();

export const probeResultSchema = z.object({ ok: z.boolean(), message: z.string() }).strict();
export type ProbeResult = z.infer<typeof probeResultSchema>;

// ---------- AI providers (FR-180 #1) ----------

export const AI_PROVIDERS = ['openai', 'anthropic', 'gemini'] as const;
export type AiProvider = (typeof AI_PROVIDERS)[number];
export const aiProviderSchema = z.enum(AI_PROVIDERS);

export const putAiKeySchema = z.object({ apiKey: z.string().trim().min(8).max(500) }).strict();
export type PutAiKey = z.infer<typeof putAiKeySchema>;

export const testAiSchema = z
  .object({ apiKey: z.string().trim().min(8).max(500).optional() })
  .strict();
export type TestAi = z.infer<typeof testAiSchema>;

export const aiSectionSchema = z
  .object({
    openai: secretMetadataSchema,
    anthropic: secretMetadataSchema,
    gemini: secretMetadataSchema,
  })
  .strict();

// ---------- Database (FR-180 #2) ----------

export const SSL_MODES = ['disable', 'require', 'verify-full'] as const;

const databaseFieldsSchema = z.object({
  host: z.string().trim().min(1).max(255),
  port: z.coerce.number().int().min(1).max(65535),
  database: z.string().trim().min(1).max(128),
  username: z.string().trim().min(1).max(128),
  sslMode: z.enum(SSL_MODES).default('require'),
  poolSize: z.coerce.number().int().min(1).max(100).default(10),
});

export const putDatabaseSchema = databaseFieldsSchema
  .extend({ password: z.string().min(1).max(500).optional() }) // write-only
  .strict();
export type PutDatabase = z.infer<typeof putDatabaseSchema>;

export const testDatabaseSchema = putDatabaseSchema;

export const databaseSectionSchema = databaseFieldsSchema
  .partial()
  .extend({ password: secretMetadataSchema })
  .strict();

// ---------- Google Workspace (FR-180 #3) ----------

export const putWorkspaceSchema = z
  .object({
    domain: z.string().trim().min(1).max(255),
    delegatedAdmin: z.email().max(255),
    /** Daily sync hour, UTC (FR-180 #3 "sync schedule"). */
    syncHourUtc: z.coerce.number().int().min(0).max(23).default(1),
    /** Full service-account JSON key file content — write-only. */
    serviceAccountKey: z.string().min(2).max(20_000).optional(),
  })
  .strict();
export type PutWorkspace = z.infer<typeof putWorkspaceSchema>;

export const syncStatusSchema = z
  .object({
    lastSuccessAt: z.string().nullable(),
    lastError: z.string().nullable(),
    lastErrorAt: z.string().nullable(),
    consecutiveFailures: z.number().int(),
  })
  .strict();

export const workspaceSectionSchema = z
  .object({
    domain: z.string().nullable(),
    delegatedAdmin: z.string().nullable(),
    syncHourUtc: z.number().int(),
    serviceAccountKey: secretMetadataSchema,
    syncStatus: syncStatusSchema,
  })
  .strict();

export const syncNowResponseSchema = z
  .object({
    started: z.boolean(),
    result: z
      .object({
        upserted: z.number().int(),
        deactivated: z.number().int(),
        flaggedAssets: z.number().int(),
      })
      .strict()
      .nullable(),
  })
  .strict();

// ---------- Identity Providers (FR-180 #6) ----------

export const IDP_NAMES = ['google', 'microsoft'] as const;
export const idpNameSchema = z.enum(IDP_NAMES);

export const putGoogleIdpSchema = z
  .object({
    enabled: z.boolean(),
    clientId: z.string().trim().min(1).max(255),
    hd: z.string().trim().min(1).max(255).optional(),
    clientSecret: z.string().min(1).max(500).optional(), // write-only
  })
  .strict();

export const putMicrosoftIdpSchema = z
  .object({
    enabled: z.boolean(),
    clientId: z.string().trim().min(1).max(255),
    tenantId: z.string().trim().min(1).max(255),
    clientSecret: z.string().min(1).max(500).optional(), // write-only
  })
  .strict();
export type PutGoogleIdp = z.infer<typeof putGoogleIdpSchema>;
export type PutMicrosoftIdp = z.infer<typeof putMicrosoftIdpSchema>;

export const idpsSectionSchema = z
  .object({
    google: z
      .object({
        enabled: z.boolean(),
        clientId: z.string().nullable(),
        hd: z.string().nullable(),
        clientSecret: secretMetadataSchema,
      })
      .strict(),
    microsoft: z
      .object({
        enabled: z.boolean(),
        clientId: z.string().nullable(),
        tenantId: z.string().nullable(),
        clientSecret: secretMetadataSchema,
      })
      .strict(),
  })
  .strict();

// ---------- Logging destination (FR-182) ----------

export const LOG_DESTINATIONS = ['CLOUDWATCH', 'SMB', 'S3'] as const;
export const S3_CREDENTIAL_SOURCES = ['TASK_ROLE', 'ROLE_ARN', 'ACCESS_KEYS'] as const;

const smbFieldsSchema = z
  .object({
    host: z.string().trim().min(1).max(255),
    share: z.string().trim().min(1).max(255),
    /** Base directory all log-type folders live under — REQUIRED
     *  (stakeholder CR 2026-07-23: one directory, per-type subfolders). */
    basePath: z.string().trim().min(1).max(500),
    domain: z.string().trim().max(255).optional(),
    username: z.string().trim().min(1).max(255),
    password: z.string().min(1).max(500).optional(), // write-only
  })
  .strict();

const s3FieldsSchema = z
  .object({
    bucket: z.string().trim().min(3).max(255),
    region: z.string().trim().min(1).max(64),
    /** Key prefix all log-type folders live under — REQUIRED
     *  (stakeholder CR 2026-07-23: one directory, per-type subfolders). */
    prefix: z.string().trim().min(1).max(500),
    credentialSource: z.enum(S3_CREDENTIAL_SOURCES).default('TASK_ROLE'),
    roleArn: z.string().trim().max(2048).optional(),
    accessKeyId: z.string().trim().max(128).optional(),
    secretAccessKey: z.string().min(1).max(500).optional(), // write-only
  })
  .strict();

export const putLoggingSchema = z
  .object({
    destination: z.enum(LOG_DESTINATIONS),
    /** App log-group retention in days — applies to the application group
     *  only, never the audit group (FR-182 #5). */
    retentionDays: z.coerce.number().int().min(1).max(3653).default(90),
    smb: smbFieldsSchema.optional(),
    s3: s3FieldsSchema.optional(),
  })
  .strict()
  .superRefine((val, ctx) => {
    if (val.destination === 'SMB' && !val.smb) {
      ctx.addIssue({ code: 'custom', path: ['smb'], message: 'required when destination is SMB' });
    }
    if (val.destination === 'S3' && !val.s3) {
      ctx.addIssue({ code: 'custom', path: ['s3'], message: 'required when destination is S3' });
    }
    if (val.s3?.credentialSource === 'ROLE_ARN' && !val.s3.roleArn) {
      ctx.addIssue({ code: 'custom', path: ['s3', 'roleArn'], message: 'required for ROLE_ARN' });
    }
    if (val.s3?.credentialSource === 'ACCESS_KEYS' && !val.s3.accessKeyId) {
      ctx.addIssue({
        code: 'custom',
        path: ['s3', 'accessKeyId'],
        message: 'required for ACCESS_KEYS',
      });
    }
  });
export type PutLogging = z.infer<typeof putLoggingSchema>;

export const testLoggingSchema = putLoggingSchema;

export const loggingSectionSchema = z
  .object({
    destination: z.enum(LOG_DESTINATIONS),
    retentionDays: z.number().int(),
    smb: smbFieldsSchema.omit({ password: true }).extend({}).nullable(),
    s3: s3FieldsSchema.omit({ secretAccessKey: true }).extend({}).nullable(),
    smbPassword: secretMetadataSchema,
    s3SecretAccessKey: secretMetadataSchema,
    lastExport: z
      .object({ lastSuccessAt: z.string().nullable(), lastError: z.string().nullable() })
      .strict()
      .nullable(),
  })
  .strict();

// ---------- aggregate ----------

export const integrationsResponseSchema = z
  .object({
    ai: aiSectionSchema,
    database: databaseSectionSchema,
    workspace: workspaceSectionSchema,
    idps: idpsSectionSchema,
    logging: loggingSectionSchema,
  })
  .strict();
export type IntegrationsResponse = z.infer<typeof integrationsResponseSchema>;
