import { z, ZodType } from 'zod';
import {
  assetDetailSchema,
  assetListResponseSchema,
  createAssetSchema,
  listAssetsQuerySchema,
  updateAssetSchema,
} from '../assets/asset-dtos';
import {
  attachmentSchema,
  createAttachmentResultSchema,
  createAttachmentSchema,
} from '../attachments/attachment-dtos';
import { dashboardChartsSchema, dashboardSummarySchema } from '../dashboard/dashboard-dtos';
import {
  decommissionDetailSchema,
  decommissionPatchSchema,
  decommissionRequestSchema,
} from '../decommissions/decommission-dtos';
import { employeesQuerySchema, employeesResponseSchema } from '../workspace/employees.controller';
import {
  applicationSettingsSchema,
  putApplicationSettingsSchema,
} from '../settings/application-settings.controller';
import {
  adminUserSchema,
  userPatchSchema,
  usersResponseSchema,
} from '../users/users-admin.controller';
import {
  completionReportSchema,
  setupCredentialsResultSchema,
  setupCredentialsSchema,
  setupDatabaseStepSchema,
  setupDescriptionSchema,
  setupModeChoiceSchema,
  setupObjectStorageSchema,
  setupStatusSchema,
  setupTokenEntrySchema,
} from '../setup/setup-dtos';
import {
  databaseSectionSchema,
  idpsSectionSchema,
  integrationsResponseSchema,
  loggingSectionSchema,
  probeResultSchema,
  putAiKeySchema,
  putDatabaseSchema,
  putGoogleIdpSchema,
  putLoggingSchema,
  putMicrosoftIdpSchema,
  putWorkspaceSchema,
  secretMetadataSchema,
  syncNowResponseSchema,
  testAiSchema,
  workspaceSectionSchema,
} from '../settings/settings-dtos';
import {
  ageReportQuerySchema,
  ageReportSchema,
  assignmentReportQuerySchema,
  assignmentReportSchema,
  decommissionReportQuerySchema,
  decommissionReportSchema,
  depreciationReportQuerySchema,
  depreciationReportSchema,
  depreciationScheduleTableSchema,
  inventoryReportQuerySchema,
  inventoryReportSchema,
  lifecycleReportQuerySchema,
  lifecycleReportSchema,
  valueReportQuerySchema,
  valueReportSchema,
  warrantyReportQuerySchema,
  warrantyReportSchema,
} from '../reports/report-dtos';
import {
  clearAcknowledgedResponseSchema,
  notificationListResponseSchema,
  notificationSchema,
} from '../notifications/notification-dtos';
import {
  assignCategorySchema,
  bulkScheduleSchema,
  createScheduleSchema,
  scheduleResponseSchema,
  updateScheduleSchema,
} from '../schedules/schedule-dtos';

/**
 * OpenAPI 3.1 document (D§6, P4-04). Generated from the *same* zod schemas
 * the runtime validates with (zod 4 native JSON Schema export), so the
 * spec cannot drift from behavior — the contract suite (test/contract/)
 * asserts both directions. Regenerate the checked-in artifact with
 * `npm run openapi` whenever the API changes (Definition of Done).
 *
 * Design note: D§6 calls for a NestJS-generated spec. With zod as the
 * validation layer (D§4.2), decorator-based generation (@nestjs/swagger)
 * would duplicate every schema by hand and drift; deriving the document
 * from the zod source keeps one truth and adds no dependency.
 */

const toSchema = (schema: ZodType): Record<string, unknown> =>
  z.toJSONSchema(schema, { target: 'draft-2020-12', io: 'input' });

const toOutputSchema = (schema: ZodType): Record<string, unknown> =>
  z.toJSONSchema(schema, { target: 'draft-2020-12', io: 'output' });

const problemDetails = {
  type: 'object',
  description: 'RFC 7807 problem details (NFR-215); type is a registered catalog slug.',
  properties: {
    type: { type: 'string' },
    title: { type: 'string' },
    status: { type: 'integer' },
    detail: { type: 'string' },
    traceId: { type: 'string' },
    errors: {
      type: 'array',
      items: {
        type: 'object',
        properties: { field: { type: 'string' }, message: { type: 'string' } },
      },
    },
  },
  required: ['type', 'title', 'status', 'traceId'],
} as const;

const problemResponse = (description: string): Record<string, unknown> => ({
  description,
  content: { 'application/problem+json': { schema: { $ref: '#/components/schemas/Problem' } } },
});

const json = (ref: string): Record<string, unknown> => ({
  content: { 'application/json': { schema: { $ref: `#/components/schemas/${ref}` } } },
});

/** Query parameter list derived from a strict zod object schema, so the
 *  whitelist in the spec is exactly the whitelist at runtime (D§6.1). */
function queryParams(schema: ZodType): Record<string, unknown>[] {
  const jsonSchema = toSchema(schema) as {
    properties?: Record<string, unknown>;
    required?: string[];
  };
  return Object.entries(jsonSchema.properties ?? {}).map(([name, paramSchema]) => ({
    name,
    in: 'query',
    required: (jsonSchema.required ?? []).includes(name),
    schema: paramSchema,
  }));
}

const uuidParam = {
  name: 'id',
  in: 'path',
  required: true,
  schema: { type: 'string', format: 'uuid' },
} as const;

const assetIdParam = {
  name: 'assetId',
  in: 'path',
  required: true,
  schema: { type: 'string', format: 'uuid' },
} as const;

const aiProviderParam = {
  name: 'provider',
  in: 'path',
  required: true,
  schema: { type: 'string', enum: ['openai', 'anthropic', 'gemini'] },
} as const;

const idpParam = {
  name: 'idp',
  in: 'path',
  required: true,
  schema: { type: 'string', enum: ['google', 'microsoft'] },
} as const;

const categoryParam = {
  name: 'category',
  in: 'path',
  required: true,
  schema: { type: 'string', enum: ['SMARTPHONE', 'TABLET', 'LAPTOP', 'DESKTOP'] },
} as const;

export function buildOpenApiDocument(): Record<string, unknown> {
  return {
    openapi: '3.1.0',
    info: {
      title: 'Asset Management API',
      version: '1.0.0',
      description: 'REST over HTTPS, JSON, versioned under /api/v1 (D§6).',
    },
    paths: {
      '/api/v1/assets': {
        get: {
          operationId: 'listAssets',
          summary: 'List assets with pagination and whitelisted filters/sorts (FR-100/135/137)',
          parameters: queryParams(listAssetsQuerySchema),
          responses: {
            '200': { description: 'Paginated asset list', ...json('AssetListResponse') },
            '400': problemResponse('Unknown or invalid parameter'),
            '401': problemResponse('Not signed in'),
          },
          'x-roles': ['VIEW_ONLY', 'HR_ADMIN', 'APP_ADMIN'],
        },
        post: {
          operationId: 'createAsset',
          summary:
            'Create an asset with nested purchase + warranty in one transaction (FR-100–110)',
          requestBody: {
            required: true,
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/CreateAsset' } },
            },
          },
          responses: {
            '201': { description: 'Created asset', ...json('AssetDetail') },
            '400': problemResponse(
              'Validation failure (incl. FR-110 warranty rules, FR-103 specs)',
            ),
            '401': problemResponse('Not signed in'),
            '403': problemResponse('Role not permitted (View Only, FR-165/AC-01)'),
            '409': problemResponse('Duplicate serial number (FR-101, asset/duplicate-serial)'),
          },
          'x-roles': ['HR_ADMIN', 'APP_ADMIN'],
        },
      },
      '/api/v1/assets/{id}': {
        get: {
          operationId: 'getAsset',
          summary: 'Full asset record (FR-101/111)',
          parameters: [uuidParam],
          responses: {
            '200': { description: 'Asset detail', ...json('AssetDetail') },
            '401': problemResponse('Not signed in'),
            '404': problemResponse('Unknown asset'),
          },
          'x-roles': ['VIEW_ONLY', 'HR_ADMIN', 'APP_ADMIN'],
        },
        patch: {
          operationId: 'updateAsset',
          summary: 'Update an asset; FR-105 status/assignment invariants enforced server-side',
          parameters: [uuidParam],
          requestBody: {
            required: true,
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/UpdateAsset' } },
            },
          },
          responses: {
            '200': { description: 'Updated asset', ...json('AssetDetail') },
            '400': problemResponse('Validation failure'),
            '401': problemResponse('Not signed in'),
            '403': problemResponse('Role not permitted, or decommissioned asset (read-only)'),
            '404': problemResponse('Unknown asset'),
            '409': problemResponse('FR-105 invalid transition or duplicate serial'),
          },
          'x-roles': ['HR_ADMIN', 'APP_ADMIN'],
        },
      },
      '/api/v1/assets/{id}/decommission': {
        post: {
          operationId: 'decommissionAsset',
          summary:
            'Guided decommission workflow — Sold/Disposed/Written Off in one transaction with the FR-155 book-value freeze (FR-150–156)',
          parameters: [uuidParam],
          requestBody: {
            required: true,
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/DecommissionRequest' } },
            },
          },
          responses: {
            '201': { description: 'Decommission record', ...json('DecommissionDetail') },
            '400': problemResponse(
              'Branch validation failure (FR-152/153/156, incl. missing buyer contact — AC-07)',
            ),
            '401': problemResponse('Not signed in'),
            '403': problemResponse('Role not permitted (View Only)'),
            '404': problemResponse('Unknown asset'),
            '409': problemResponse(
              'Already decommissioned, or branch/status mismatch (decommission/invalid-state)',
            ),
          },
          'x-roles': ['HR_ADMIN', 'APP_ADMIN'],
        },
        get: {
          operationId: 'getDecommission',
          summary:
            'Decommission record for the read-only asset view; buyer contact omitted for View Only (NFR-207)',
          parameters: [uuidParam],
          responses: {
            '200': { description: 'Decommission record', ...json('DecommissionDetail') },
            '401': problemResponse('Not signed in'),
            '404': problemResponse('Asset has no decommission record'),
          },
          'x-roles': ['VIEW_ONLY', 'HR_ADMIN', 'APP_ADMIN'],
        },
      },
      '/api/v1/decommissions/{id}': {
        patch: {
          operationId: 'correctDecommission',
          summary:
            'Audited App Admin corrections within the record’s branch; event-date changes re-freeze the book value (FR-154/155)',
          parameters: [uuidParam],
          requestBody: {
            required: true,
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/DecommissionPatch' } },
            },
          },
          responses: {
            '200': { description: 'Corrected record', ...json('DecommissionDetail') },
            '400': problemResponse('Off-branch field or merged branch invariant violated'),
            '401': problemResponse('Not signed in'),
            '403': problemResponse('App Admin only (FR-154)'),
            '404': problemResponse('Unknown decommission record'),
          },
          'x-roles': ['APP_ADMIN'],
        },
      },
      '/api/v1/employees': {
        get: {
          operationId: 'listEmployees',
          summary:
            'Active imported employees for the assignment typeahead, searchable by name/email (FR-172)',
          parameters: queryParams(employeesQuerySchema),
          responses: {
            '200': { description: 'Active employees', ...json('EmployeesResponse') },
            '400': problemResponse('Unknown or invalid parameter'),
            '401': problemResponse('Not signed in'),
            '403': problemResponse('Role not permitted (View Only)'),
          },
          'x-roles': ['HR_ADMIN', 'APP_ADMIN'],
        },
      },
      '/api/v1/settings/integrations': {
        get: {
          operationId: 'getIntegrationSettings',
          summary:
            'All integration sections; secrets appear only as { configured, lastFour, updatedAt } (FR-180)',
          responses: {
            '200': { description: 'Integration settings', ...json('IntegrationsResponse') },
            '401': problemResponse('Not signed in'),
            '403': problemResponse('App Admin only'),
          },
          'x-roles': ['APP_ADMIN'],
        },
      },
      '/api/v1/settings/ai/{provider}': {
        put: {
          operationId: 'putAiKey',
          summary: 'Store an AI provider API key — write-only, to Secrets Manager (FR-180 #1)',
          parameters: [aiProviderParam],
          requestBody: {
            required: true,
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/PutAiKey' } },
            },
          },
          responses: {
            '200': { description: 'Masked key metadata', ...json('SecretMetadata') },
            '400': problemResponse('Validation failed'),
            '401': problemResponse('Not signed in'),
            '403': problemResponse('App Admin only'),
            '404': problemResponse('Unknown provider'),
          },
          'x-roles': ['APP_ADMIN'],
        },
      },
      '/api/v1/settings/ai/{provider}/test': {
        post: {
          operationId: 'testAiKey',
          summary:
            'Minimal authenticated probe with the candidate or stored key; no application data transmitted (D§13, NFR-207)',
          parameters: [aiProviderParam],
          requestBody: {
            required: true,
            content: { 'application/json': { schema: { $ref: '#/components/schemas/TestAi' } } },
          },
          responses: {
            '200': { description: 'Probe outcome', ...json('ProbeResult') },
            '401': problemResponse('Not signed in'),
            '403': problemResponse('App Admin only'),
            '404': problemResponse('Unknown provider'),
          },
          'x-roles': ['APP_ADMIN'],
        },
      },
      '/api/v1/settings/database': {
        put: {
          operationId: 'putDatabaseSettings',
          summary:
            'Database connection settings; password write-only to Secrets Manager (FR-180 #2)',
          requestBody: {
            required: true,
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/PutDatabase' } },
            },
          },
          responses: {
            '200': {
              description: 'Saved section (password as metadata)',
              ...json('DatabaseSection'),
            },
            '400': problemResponse('Validation failed'),
            '401': problemResponse('Not signed in'),
            '403': problemResponse('App Admin only'),
          },
          'x-roles': ['APP_ADMIN'],
        },
      },
      '/api/v1/settings/database/test': {
        post: {
          operationId: 'testDatabaseSettings',
          summary: 'Throwaway connection with candidate values before saving (D§13)',
          requestBody: {
            required: true,
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/PutDatabase' } },
            },
          },
          responses: {
            '200': { description: 'Probe outcome', ...json('ProbeResult') },
            '401': problemResponse('Not signed in'),
            '403': problemResponse('App Admin only'),
          },
          'x-roles': ['APP_ADMIN'],
        },
      },
      '/api/v1/settings/workspace': {
        put: {
          operationId: 'putWorkspaceSettings',
          summary:
            'Workspace sync config; service-account key write-only to Secrets Manager (FR-180 #3)',
          requestBody: {
            required: true,
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/PutWorkspace' } },
            },
          },
          responses: {
            '200': { description: 'Saved section (key as metadata)', ...json('WorkspaceSection') },
            '400': problemResponse('Validation failed'),
            '401': problemResponse('Not signed in'),
            '403': problemResponse('App Admin only'),
            '422': problemResponse('Key file is not a valid service-account JSON key'),
          },
          'x-roles': ['APP_ADMIN'],
        },
      },
      '/api/v1/settings/workspace/sync': {
        post: {
          operationId: 'workspaceSyncNow',
          summary: 'Run the directory sync immediately (advisory-locked, FR-180 #3)',
          responses: {
            '200': { description: 'Sync outcome', ...json('SyncNowResponse') },
            '401': problemResponse('Not signed in'),
            '403': problemResponse('App Admin only'),
            '422': problemResponse('Sync failed (see Workspace section status)'),
          },
          'x-roles': ['APP_ADMIN'],
        },
      },
      '/api/v1/settings/idps/{idp}': {
        put: {
          operationId: 'putIdpSettings',
          summary:
            'Identity provider config; disabling the last enabled provider is rejected (FR-180 #6)',
          parameters: [idpParam],
          requestBody: {
            required: true,
            content: { 'application/json': { schema: { $ref: '#/components/schemas/PutIdp' } } },
          },
          responses: {
            '200': {
              description: 'Saved IdPs section (secrets as metadata)',
              ...json('IdpsSection'),
            },
            '400': problemResponse('Validation failed'),
            '401': problemResponse('Not signed in'),
            '403': problemResponse('App Admin only'),
            '404': problemResponse('Unknown identity provider'),
            '409': problemResponse('Would leave no enabled identity provider'),
          },
          'x-roles': ['APP_ADMIN'],
        },
      },
      '/api/v1/settings/logging': {
        put: {
          operationId: 'putLoggingSettings',
          summary:
            'Logging destination + app-log retention; credentials write-only; provisions folder structure (FR-182)',
          requestBody: {
            required: true,
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/PutLogging' } },
            },
          },
          responses: {
            '200': {
              description: 'Saved section with provisioning outcome',
              ...json('LoggingSection'),
            },
            '400': problemResponse('Validation failed'),
            '401': problemResponse('Not signed in'),
            '403': problemResponse('App Admin only'),
          },
          'x-roles': ['APP_ADMIN'],
        },
      },
      '/api/v1/settings/logging/test': {
        post: {
          operationId: 'testLoggingSettings',
          summary:
            'Probe write + remove against the candidate destination; unreachable hosts fail cleanly (FR-182 #3)',
          requestBody: {
            required: true,
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/PutLogging' } },
            },
          },
          responses: {
            '200': { description: 'Probe outcome', ...json('ProbeResult') },
            '401': problemResponse('Not signed in'),
            '403': problemResponse('App Admin only'),
          },
          'x-roles': ['APP_ADMIN'],
        },
      },
      '/api/v1/settings/application': {
        get: {
          operationId: 'getApplicationSettings',
          summary:
            'Global lifecycle months, residual value, notification intervals, currency, session timeout (FR-180 #5)',
          responses: {
            '200': { description: 'Application settings', ...json('ApplicationSettings') },
            '401': problemResponse('Not signed in'),
            '403': problemResponse('App Admin only'),
          },
          'x-roles': ['APP_ADMIN'],
        },
        put: {
          operationId: 'putApplicationSettings',
          summary:
            'Update global settings; changes take effect in computations immediately, frozen book values never move (AC-12)',
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: { $ref: '#/components/schemas/PutApplicationSettings' },
              },
            },
          },
          responses: {
            '200': { description: 'Saved settings', ...json('ApplicationSettings') },
            '400': problemResponse('Validation failed'),
            '401': problemResponse('Not signed in'),
            '403': problemResponse('App Admin only'),
          },
          'x-roles': ['APP_ADMIN'],
        },
      },
      '/api/v1/users': {
        get: {
          operationId: 'listUsers',
          summary: 'Application users with role and status (FR-180 #4)',
          responses: {
            '200': { description: 'Users', ...json('UsersResponse') },
            '401': problemResponse('Not signed in'),
            '403': problemResponse('App Admin only'),
          },
          'x-roles': ['APP_ADMIN'],
        },
      },
      '/api/v1/users/{id}': {
        patch: {
          operationId: 'patchUser',
          summary:
            'Role assignment and deactivation; removing the last active App Admin is rejected (FR-180 #4)',
          parameters: [uuidParam],
          requestBody: {
            required: true,
            content: { 'application/json': { schema: { $ref: '#/components/schemas/UserPatch' } } },
          },
          responses: {
            '200': { description: 'Updated user', ...json('AdminUser') },
            '400': problemResponse('Validation failed'),
            '401': problemResponse('Not signed in'),
            '403': problemResponse('App Admin only'),
            '404': problemResponse('Unknown user'),
            '409': problemResponse('Would remove the last active App Admin'),
          },
          'x-roles': ['APP_ADMIN'],
        },
      },
      '/api/v1/setup/status': {
        get: {
          operationId: 'getSetupStatus',
          summary: 'Whether first-run setup mode is active (FR-183 #1) — public',
          responses: {
            '200': { description: 'Setup-mode flag', ...json('SetupStatus') },
          },
          'x-roles': ['PUBLIC'],
        },
      },
      '/api/v1/setup/session': {
        post: {
          operationId: 'enterSetupSession',
          summary:
            'Present the one-time setup token (FR-183 #2); rate-limited 5/min; not a login credential',
          requestBody: {
            required: true,
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/SetupTokenEntry' } },
            },
          },
          responses: {
            '200': { description: 'Setup session established' },
            '401': problemResponse('Token invalid or expired'),
            '409': problemResponse('Setup already complete'),
            '429': problemResponse('Rate limited'),
          },
          'x-roles': ['PUBLIC'],
        },
      },
      '/api/v1/setup/state': {
        get: {
          operationId: 'getSetupState',
          summary: 'Wizard state: prerequisites detection, steps, mode (FR-183 #3)',
          responses: {
            '200': { description: 'Setup description', ...json('SetupDescription') },
            '401': problemResponse('Setup session required'),
            '409': problemResponse('Setup already complete'),
          },
          'x-roles': ['PUBLIC'],
        },
      },
      '/api/v1/setup/mode': {
        put: {
          operationId: 'setSetupMode',
          summary: 'Record the guided/automatic mode choice (FR-183 #3)',
          requestBody: {
            required: true,
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/SetupModeChoice' } },
            },
          },
          responses: {
            '200': { description: 'Setup description', ...json('SetupDescription') },
            '401': problemResponse('Setup session required'),
          },
          'x-roles': ['PUBLIC'],
        },
      },
      '/api/v1/setup/steps/environment-check/run': {
        post: {
          operationId: 'runSetupEnvironmentCheck',
          summary: 'Verify Secrets Manager access, DB/S3 reachability, log groups (FR-183 #3)',
          responses: {
            '200': { description: 'Setup description', ...json('SetupDescription') },
            '401': problemResponse('Setup session required'),
          },
          'x-roles': ['PUBLIC'],
        },
      },
      '/api/v1/setup/steps/database': {
        post: {
          operationId: 'runSetupDatabaseStep',
          summary:
            'Validate DB config; verify schema, consent-initialize via migrations (FR-184 #3)',
          requestBody: {
            required: true,
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/SetupDatabaseStep' } },
            },
          },
          responses: {
            '200': { description: 'Setup description', ...json('SetupDescription') },
            '400': problemResponse('Validation failed'),
            '401': problemResponse('Setup session required'),
          },
          'x-roles': ['PUBLIC'],
        },
      },
      '/api/v1/setup/steps/object-storage': {
        post: {
          operationId: 'runSetupObjectStorageStep',
          summary: 'Identify an existing bucket or verify-or-create one with INF-307 controls',
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: { $ref: '#/components/schemas/SetupObjectStorageStep' },
              },
            },
          },
          responses: {
            '200': { description: 'Setup description', ...json('SetupDescription') },
            '400': problemResponse('Validation failed'),
            '401': problemResponse('Setup session required'),
          },
          'x-roles': ['PUBLIC'],
        },
      },
      '/api/v1/setup/steps/logging': {
        post: {
          operationId: 'runSetupLoggingStep',
          summary: 'Configure and provision the logging destination (FR-182, FR-183 #3)',
          requestBody: {
            required: true,
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/PutLogging' } },
            },
          },
          responses: {
            '200': { description: 'Setup description', ...json('SetupDescription') },
            '400': problemResponse('Validation failed'),
            '401': problemResponse('Setup session required'),
          },
          'x-roles': ['PUBLIC'],
        },
      },
      '/api/v1/setup/steps/sso/{idp}': {
        post: {
          operationId: 'runSetupSsoStep',
          summary:
            'Save the OIDC client for a provider; validate via /auth/login/{idp}?validate=1, then bind (FR-183 #2/#3)',
          parameters: [
            {
              name: 'idp',
              in: 'path',
              required: true,
              schema: { type: 'string', enum: ['google', 'microsoft'] },
            },
          ],
          requestBody: {
            required: true,
            content: { 'application/json': { schema: {} } },
          },
          responses: {
            '200': { description: 'Setup description', ...json('SetupDescription') },
            '400': problemResponse('Validation failed'),
            '401': problemResponse('Setup session required'),
          },
          'x-roles': ['PUBLIC'],
        },
      },
      '/api/v1/setup/steps/{step}/skip': {
        post: {
          operationId: 'skipSetupStep',
          summary: 'Skip a deferrable step — workspace, email, ai (FR-183 #4)',
          parameters: [
            {
              name: 'step',
              in: 'path',
              required: true,
              schema: { type: 'string', enum: ['workspace', 'email', 'ai'] },
            },
          ],
          responses: {
            '200': { description: 'Setup description', ...json('SetupDescription') },
            '401': problemResponse('Setup session required'),
            '409': problemResponse('Step is not deferrable'),
          },
          'x-roles': ['PUBLIC'],
        },
      },
      '/api/v1/setup/bind': {
        post: {
          operationId: 'bindSetupAdmin',
          summary:
            'Bind the signed-in account as the future first App Admin (FR-183 #2, FR-161 exception)',
          responses: {
            '200': { description: 'Setup description', ...json('SetupDescription') },
            '401': problemResponse('Setup session required'),
            '409': problemResponse('No signed-in account to bind'),
          },
          'x-roles': ['PUBLIC'],
        },
      },
      '/api/v1/setup/complete': {
        post: {
          operationId: 'completeSetup',
          summary:
            'Self-verify, grant App Admin exactly once, invalidate the token, exit setup mode (FR-183 #6)',
          responses: {
            '200': { description: 'Setup description', ...json('SetupDescription') },
            '401': problemResponse('Setup session required'),
            '409': problemResponse('Required steps incomplete or already complete'),
          },
          'x-roles': ['PUBLIC'],
        },
      },
      '/api/v1/setup/credentials': {
        post: {
          operationId: 'configureSetupCredentials',
          summary:
            'Temporary elevated credentials for automatic mode (FR-183 #7): role ARN or access keys; held in process memory only, response is metadata only',
          requestBody: {
            required: true,
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/SetupCredentials' } },
            },
          },
          responses: {
            '200': {
              description: 'Credential metadata (never values)',
              ...json('SetupCredentialsResult'),
            },
            '401': problemResponse('Setup session required'),
          },
          'x-roles': ['PUBLIC'],
        },
      },
      '/api/v1/setup/run-automatic': {
        post: {
          operationId: 'runAutomaticSetup',
          summary:
            'Run the automatic orchestrator through the automatable steps; pauses at SSO (FR-183 #7, D§13a)',
          responses: {
            '200': { description: 'Setup description', ...json('SetupDescription') },
            '401': problemResponse('Setup session required'),
            '409': problemResponse('Automatic mode not selected'),
          },
          'x-roles': ['PUBLIC'],
        },
      },
      '/api/v1/setup/resume-automatic': {
        post: {
          operationId: 'resumeAutomaticSetup',
          summary:
            'Resume the paused automatic run after a successful "Validate sign-in" — verified server-side (D§13a)',
          responses: {
            '200': { description: 'Setup description', ...json('SetupDescription') },
            '401': problemResponse('Setup session required'),
            '409': problemResponse('Not paused at SSO, or no validated identity provider'),
          },
          'x-roles': ['PUBLIC'],
        },
      },
      '/api/v1/setup/completion-report': {
        get: {
          operationId: 'getSetupCompletionReport',
          summary:
            'Completion report (FR-183 #8): per-step actors, verification, generated least-privilege runtime policy, revocation instructions',
          responses: {
            '200': { description: 'Completion report', ...json('SetupCompletionReport') },
            '401': problemResponse('Setup session required'),
            '409': problemResponse('Setup is not complete'),
          },
          'x-roles': ['PUBLIC'],
        },
      },
      '/api/v1/setup/action-log': {
        get: {
          operationId: 'downloadSetupActionLog',
          summary: 'Setup action log as downloadable NDJSON (D§13a)',
          responses: {
            '200': {
              description: 'NDJSON action log',
              content: { 'application/x-ndjson': { schema: { type: 'string' } } },
            },
            '401': problemResponse('Setup session required'),
          },
          'x-roles': ['PUBLIC'],
        },
      },
      '/api/v1/assets/bulk/schedule': {
        post: {
          operationId: 'bulkScheduleAssets',
          summary:
            'Apply or clear (scheduleId: null) a depreciation schedule on many assets (FR-112 #2)',
          requestBody: {
            required: true,
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/BulkSchedule' } },
            },
          },
          responses: {
            '200': {
              description: 'Per-asset outcomes; decommissioned assets are skipped',
              content: {
                'application/json': {
                  schema: { $ref: '#/components/schemas/BulkScheduleResult' },
                },
              },
            },
            '400': problemResponse('Unknown asset ID or invalid body (nothing applied)'),
            '401': problemResponse('Not signed in'),
            '403': problemResponse('Role not permitted (View Only)'),
            '409': problemResponse('Archived schedule (schedule/archived)'),
          },
          'x-roles': ['HR_ADMIN', 'APP_ADMIN'],
        },
      },
      '/api/v1/assets/{assetId}/attachments': {
        get: {
          operationId: 'listAttachments',
          summary: 'Attachment metadata for an asset (FR-120; content stays in S3)',
          parameters: [assetIdParam],
          responses: {
            '200': { description: 'Attachment list', ...json('AttachmentList') },
            '401': problemResponse('Not signed in'),
          },
          'x-roles': ['VIEW_ONLY', 'HR_ADMIN', 'APP_ADMIN'],
        },
        post: {
          operationId: 'createAttachment',
          summary:
            'Register an upload and get a 5-minute presigned S3 PUT (FR-120–122, D§12); type/size/count validated before presigning',
          parameters: [assetIdParam],
          requestBody: {
            required: true,
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/CreateAttachment' } },
            },
          },
          responses: {
            '201': { description: 'PENDING attachment + upload URL', ...json('AttachmentCreated') },
            '400': problemResponse(
              'Disallowed type (attachment/type-not-allowed) or size over 25 MB (FR-121)',
            ),
            '401': problemResponse('Not signed in'),
            '403': problemResponse('Role not permitted (View Only, FR-120)'),
            '404': problemResponse('Unknown asset'),
            '409': problemResponse('21st attachment (attachment/limit-exceeded, FR-121)'),
          },
          'x-roles': ['HR_ADMIN', 'APP_ADMIN'],
        },
      },
      '/api/v1/attachments/{id}/download-url': {
        post: {
          operationId: 'attachmentDownloadUrl',
          summary:
            '5-minute presigned GET with attachment disposition after authz + CLEAN check (FR-122/123); POST keeps the URL out of logs (NFR-201)',
          parameters: [uuidParam],
          responses: {
            '200': {
              description: 'Presigned URL',
              content: {
                'application/json': {
                  schema: {
                    type: 'object',
                    properties: {
                      url: { type: 'string' },
                      expiresInSeconds: { type: 'integer' },
                    },
                    required: ['url', 'expiresInSeconds'],
                  },
                },
              },
            },
            '401': problemResponse('Not signed in'),
            '404': problemResponse('Unknown or deleted attachment'),
            '409': problemResponse(
              'Not CLEAN — pending, infected, or failed (attachment/not-clean, FR-123)',
            ),
          },
          'x-roles': ['VIEW_ONLY', 'HR_ADMIN', 'APP_ADMIN'],
        },
      },
      '/api/v1/attachments/{id}': {
        delete: {
          operationId: 'deleteAttachment',
          summary: 'Soft delete + immediate S3 object removal (D§12, NFR-207)',
          parameters: [uuidParam],
          responses: {
            '204': { description: 'Deleted' },
            '401': problemResponse('Not signed in'),
            '403': problemResponse('Role not permitted (View Only)'),
            '404': problemResponse('Unknown or already deleted attachment'),
          },
          'x-roles': ['HR_ADMIN', 'APP_ADMIN'],
        },
      },
      '/api/v1/dashboard/summary': {
        get: {
          operationId: 'dashboardSummary',
          summary:
            'Counts, original + depreciated totals, per-category values, status breakdown, inactive-assignee flags (FR-130, FR-171)',
          responses: {
            '200': { description: 'Dashboard summary aggregates', ...json('DashboardSummary') },
            '401': problemResponse('Not signed in'),
          },
          'x-roles': ['VIEW_ONLY', 'HR_ADMIN', 'APP_ADMIN'],
        },
      },
      '/api/v1/dashboard/charts': {
        get: {
          operationId: 'dashboardCharts',
          summary:
            'Value-over-time series, category donut, age histogram, 6-month expiration timeline (FR-131)',
          responses: {
            '200': { description: 'Dashboard chart series', ...json('DashboardCharts') },
            '401': problemResponse('Not signed in'),
          },
          'x-roles': ['VIEW_ONLY', 'HR_ADMIN', 'APP_ADMIN'],
        },
      },
      '/api/v1/notifications': {
        get: {
          operationId: 'listNotifications',
          summary:
            'Notifications with asset context (FR-144, D§10); default = OPEN + ACKNOWLEDGED; status=CLEARED is the App Admin audit view',
          parameters: [
            {
              name: 'status',
              in: 'query',
              required: false,
              schema: { type: 'string', enum: ['OPEN', 'ACKNOWLEDGED', 'CLEARED'] },
            },
            { name: 'page', in: 'query', required: false, schema: { type: 'integer', minimum: 1 } },
            {
              name: 'pageSize',
              in: 'query',
              required: false,
              schema: { type: 'integer', minimum: 1, maximum: 200 },
            },
          ],
          responses: {
            '200': { description: 'Notification page + OPEN count', ...json('NotificationList') },
            '401': problemResponse('Not signed in'),
            '403': problemResponse('status=CLEARED without App Admin (FR-144)'),
          },
          'x-roles': ['VIEW_ONLY', 'HR_ADMIN', 'APP_ADMIN'],
        },
      },
      '/api/v1/notifications/{id}/acknowledge': {
        post: {
          operationId: 'acknowledgeNotification',
          summary: 'OPEN → ACKNOWLEDGED, recording actor + timestamp (FR-144)',
          parameters: [uuidParam],
          responses: {
            '200': { description: 'Acknowledged notification', ...json('Notification') },
            '401': problemResponse('Not signed in'),
            '403': problemResponse('View Only cannot acknowledge (FR-144/165)'),
            '404': problemResponse('Unknown notification'),
            '409': problemResponse(
              'Not OPEN — invalid transition (notification/invalid-transition)',
            ),
          },
          'x-roles': ['HR_ADMIN', 'APP_ADMIN'],
        },
      },
      '/api/v1/notifications/{id}/clear': {
        post: {
          operationId: 'clearNotification',
          summary: 'OPEN or ACKNOWLEDGED → CLEARED (D§10 state machine)',
          parameters: [uuidParam],
          responses: {
            '200': { description: 'Cleared notification', ...json('Notification') },
            '401': problemResponse('Not signed in'),
            '403': problemResponse('View Only cannot clear (FR-144/165)'),
            '404': problemResponse('Unknown notification'),
            '409': problemResponse(
              'Already CLEARED — invalid transition (notification/invalid-transition)',
            ),
          },
          'x-roles': ['HR_ADMIN', 'APP_ADMIN'],
        },
      },
      '/api/v1/notifications/clear-acknowledged': {
        post: {
          operationId: 'clearAcknowledgedNotifications',
          summary: 'Bulk clear of every ACKNOWLEDGED notification (FR-144); idempotent',
          responses: {
            '200': { description: 'Count cleared', ...json('ClearAcknowledgedResult') },
            '401': problemResponse('Not signed in'),
            '403': problemResponse('View Only cannot clear (FR-144/165)'),
          },
          'x-roles': ['HR_ADMIN', 'APP_ADMIN'],
        },
      },
      '/api/v1/reports/inventory': {
        get: {
          operationId: 'inventoryReport',
          summary: 'Asset inventory report — all fields, current status (FR-135 #1)',
          parameters: queryParams(inventoryReportQuerySchema),
          responses: {
            '200': { description: 'Inventory rows (or text/csv)', ...json('InventoryReport') },
            '400': problemResponse('Unknown or invalid query parameter (D§6.1)'),
            '401': problemResponse('Not signed in'),
          },
          'x-roles': ['VIEW_ONLY', 'HR_ADMIN', 'APP_ADMIN'],
        },
      },
      '/api/v1/reports/value': {
        get: {
          operationId: 'valueReport',
          summary: 'Asset value report with per-category and grand totals (FR-135 #2)',
          parameters: queryParams(valueReportQuerySchema),
          responses: {
            '200': { description: 'Value rows + totals (or text/csv)', ...json('ValueReport') },
            '400': problemResponse('Unknown or invalid query parameter (D§6.1)'),
            '401': problemResponse('Not signed in'),
          },
          'x-roles': ['VIEW_ONLY', 'HR_ADMIN', 'APP_ADMIN'],
        },
      },
      '/api/v1/reports/age': {
        get: {
          operationId: 'ageReport',
          summary: 'Average device age per category and overall (FR-135 #3)',
          parameters: queryParams(ageReportQuerySchema),
          responses: {
            '200': { description: 'Age averages (or text/csv)', ...json('AgeReport') },
            '400': problemResponse('Unknown or invalid query parameter (D§6.1)'),
            '401': problemResponse('Not signed in'),
          },
          'x-roles': ['VIEW_ONLY', 'HR_ADMIN', 'APP_ADMIN'],
        },
      },
      '/api/v1/reports/depreciation': {
        get: {
          operationId: 'depreciationReport',
          summary:
            'Depreciation report: effective schedule per row + projected values at +3/6/12/18/24/36 months, per-category subtotals and grand totals (FR-135 #4, FR-112, AC-14)',
          parameters: queryParams(depreciationReportQuerySchema),
          responses: {
            '200': {
              description: 'Depreciation rows + horizon totals (or text/csv)',
              ...json('DepreciationReport'),
            },
            '400': problemResponse('Unknown or invalid query parameter (D§6.1)'),
            '401': problemResponse('Not signed in'),
          },
          'x-roles': ['VIEW_ONLY', 'HR_ADMIN', 'APP_ADMIN'],
        },
      },
      '/api/v1/reports/depreciation/schedule/{assetId}': {
        get: {
          operationId: 'depreciationScheduleTable',
          summary: 'Per-asset monthly depreciation table, months 0…L (FR-135 #4)',
          parameters: [
            {
              name: 'assetId',
              in: 'path',
              required: true,
              schema: { type: 'string', format: 'uuid' },
            },
          ],
          responses: {
            '200': { description: 'Monthly value table', ...json('DepreciationScheduleTable') },
            '401': problemResponse('Not signed in'),
            '404': problemResponse('Unknown or decommissioned asset'),
          },
          'x-roles': ['VIEW_ONLY', 'HR_ADMIN', 'APP_ADMIN'],
        },
      },
      '/api/v1/reports/warranty': {
        get: {
          operationId: 'warrantyReport',
          summary:
            'Warranty status buckets (expired/30/60/90/180); None-type assets listed separately (FR-135 #5)',
          parameters: queryParams(warrantyReportQuerySchema),
          responses: {
            '200': { description: 'Warranty rows (or text/csv)', ...json('WarrantyReport') },
            '400': problemResponse('Unknown or invalid query parameter (D§6.1)'),
            '401': problemResponse('Not signed in'),
          },
          'x-roles': ['VIEW_ONLY', 'HR_ADMIN', 'APP_ADMIN'],
        },
      },
      '/api/v1/reports/lifecycle': {
        get: {
          operationId: 'lifecycleReport',
          summary:
            'Devices past or approaching the configured lifecycle duration (FR-135 #6, FR-140)',
          parameters: queryParams(lifecycleReportQuerySchema),
          responses: {
            '200': { description: 'Lifecycle rows (or text/csv)', ...json('LifecycleReport') },
            '400': problemResponse('Unknown or invalid query parameter (D§6.1)'),
            '401': problemResponse('Not signed in'),
          },
          'x-roles': ['VIEW_ONLY', 'HR_ADMIN', 'APP_ADMIN'],
        },
      },
      '/api/v1/reports/assignment': {
        get: {
          operationId: 'assignmentReport',
          summary: 'Assets by assigned employee (FR-135 #7)',
          parameters: queryParams(assignmentReportQuerySchema),
          responses: {
            '200': { description: 'Assignment rows (or text/csv)', ...json('AssignmentReport') },
            '400': problemResponse('Unknown or invalid query parameter (D§6.1)'),
            '401': problemResponse('Not signed in'),
          },
          'x-roles': ['VIEW_ONLY', 'HR_ADMIN', 'APP_ADMIN'],
        },
      },
      '/api/v1/reports/decommission': {
        get: {
          operationId: 'decommissionReport',
          summary:
            'Sold gain/loss vs. frozen book value, disposed book value + cost, write-off losses (FR-135 #8, FR-155/156); buyer contact omitted for View Only in JSON and CSV (NFR-207, D§14a)',
          parameters: queryParams(decommissionReportQuerySchema),
          responses: {
            '200': {
              description: 'Decommission rows (or text/csv)',
              ...json('DecommissionReport'),
            },
            '400': problemResponse('Unknown or invalid query parameter (D§6.1)'),
            '401': problemResponse('Not signed in'),
          },
          'x-roles': ['VIEW_ONLY', 'HR_ADMIN', 'APP_ADMIN'],
        },
      },
      '/api/v1/schedules': {
        get: {
          operationId: 'listSchedules',
          summary: 'All depreciation schedules with usage (FR-112, D§6.2)',
          responses: {
            '200': { description: 'Schedules', ...json('ScheduleList') },
            '401': problemResponse('Not signed in'),
          },
          'x-roles': ['VIEW_ONLY', 'HR_ADMIN', 'APP_ADMIN'],
        },
        post: {
          operationId: 'createSchedule',
          summary: 'Create a depreciation schedule (FR-112 #1)',
          requestBody: {
            required: true,
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/CreateSchedule' } },
            },
          },
          responses: {
            '201': { description: 'Created schedule', ...json('Schedule') },
            '400': problemResponse('Validation failure (life/residual bounds)'),
            '401': problemResponse('Not signed in'),
            '403': problemResponse('App Admin only (FR-165)'),
            '409': problemResponse('Duplicate name (schedule/duplicate-name)'),
          },
          'x-roles': ['APP_ADMIN'],
        },
      },
      '/api/v1/schedules/{id}': {
        get: {
          operationId: 'getSchedule',
          summary: 'One schedule with usage',
          parameters: [uuidParam],
          responses: {
            '200': { description: 'Schedule', ...json('Schedule') },
            '401': problemResponse('Not signed in'),
            '404': problemResponse('Unknown schedule'),
          },
          'x-roles': ['VIEW_ONLY', 'HR_ADMIN', 'APP_ADMIN'],
        },
        patch: {
          operationId: 'updateSchedule',
          summary: 'Edit a schedule; existing asset values recompute on next read (FR-112 #4)',
          parameters: [uuidParam],
          requestBody: {
            required: true,
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/UpdateSchedule' } },
            },
          },
          responses: {
            '200': { description: 'Updated schedule', ...json('Schedule') },
            '400': problemResponse('Validation failure'),
            '401': problemResponse('Not signed in'),
            '403': problemResponse('App Admin only (FR-165)'),
            '404': problemResponse('Unknown schedule'),
            '409': problemResponse('Duplicate name (schedule/duplicate-name)'),
          },
          'x-roles': ['APP_ADMIN'],
        },
      },
      '/api/v1/schedules/{id}/archive': {
        post: {
          operationId: 'archiveSchedule',
          summary:
            'Archive a schedule; blocked while assets or categories reference it (FR-112 #6)',
          parameters: [uuidParam],
          responses: {
            '200': { description: 'Archived schedule', ...json('Schedule') },
            '401': problemResponse('Not signed in'),
            '403': problemResponse('App Admin only (FR-165)'),
            '404': problemResponse('Unknown schedule'),
            '409': problemResponse('Still assigned (schedule/in-use)'),
          },
          'x-roles': ['APP_ADMIN'],
        },
      },
      '/api/v1/settings/category-schedules/{category}': {
        get: {
          operationId: 'getCategorySchedule',
          summary: 'Current schedule assignment for a category, null when on global defaults',
          parameters: [categoryParam],
          responses: {
            '200': { description: 'Assignment or null' },
            '401': problemResponse('Not signed in'),
            '403': problemResponse('App Admin only (FR-165)'),
          },
          'x-roles': ['APP_ADMIN'],
        },
        put: {
          operationId: 'assignCategorySchedule',
          summary: 'Assign (replace) the schedule for a category — one per category (FR-112 #2)',
          parameters: [categoryParam],
          requestBody: {
            required: true,
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/AssignCategory' } },
            },
          },
          responses: {
            '200': { description: 'Assigned' },
            '400': problemResponse('Unknown schedule'),
            '401': problemResponse('Not signed in'),
            '403': problemResponse('App Admin only (FR-165)'),
            '409': problemResponse('Archived schedule (schedule/archived)'),
          },
          'x-roles': ['APP_ADMIN'],
        },
        delete: {
          operationId: 'clearCategorySchedule',
          summary: 'Return a category to global defaults (FR-180 #5)',
          parameters: [categoryParam],
          responses: {
            '200': { description: 'Cleared' },
            '401': problemResponse('Not signed in'),
            '403': problemResponse('App Admin only (FR-165)'),
            '404': problemResponse('No assignment to clear'),
          },
          'x-roles': ['APP_ADMIN'],
        },
      },
    },
    components: {
      schemas: {
        Problem: problemDetails,
        CreateAsset: toSchema(createAssetSchema),
        UpdateAsset: toSchema(updateAssetSchema),
        AssetDetail: toOutputSchema(assetDetailSchema),
        AssetListResponse: toOutputSchema(assetListResponseSchema),
        CreateSchedule: toSchema(createScheduleSchema),
        UpdateSchedule: toSchema(updateScheduleSchema),
        AssignCategory: toSchema(assignCategorySchema),
        BulkSchedule: toSchema(bulkScheduleSchema),
        Schedule: toOutputSchema(scheduleResponseSchema),
        CreateAttachment: toSchema(createAttachmentSchema),
        Attachment: toOutputSchema(attachmentSchema),
        AttachmentCreated: toOutputSchema(createAttachmentResultSchema),
        AttachmentList: {
          type: 'object',
          properties: {
            items: { type: 'array', items: { $ref: '#/components/schemas/Attachment' } },
          },
          required: ['items'],
        },
        EmployeesResponse: toOutputSchema(employeesResponseSchema),
        IntegrationsResponse: toOutputSchema(integrationsResponseSchema),
        SecretMetadata: toOutputSchema(secretMetadataSchema),
        ProbeResult: toOutputSchema(probeResultSchema),
        PutAiKey: toSchema(putAiKeySchema),
        TestAi: toSchema(testAiSchema),
        PutDatabase: toSchema(putDatabaseSchema),
        DatabaseSection: toOutputSchema(databaseSectionSchema),
        PutWorkspace: toSchema(putWorkspaceSchema),
        WorkspaceSection: toOutputSchema(workspaceSectionSchema),
        SyncNowResponse: toOutputSchema(syncNowResponseSchema),
        PutIdp: {
          oneOf: [toSchema(putGoogleIdpSchema), toSchema(putMicrosoftIdpSchema)],
        },
        IdpsSection: toOutputSchema(idpsSectionSchema),
        PutLogging: toSchema(putLoggingSchema),
        LoggingSection: toOutputSchema(loggingSectionSchema),
        ApplicationSettings: toOutputSchema(applicationSettingsSchema),
        PutApplicationSettings: toSchema(putApplicationSettingsSchema),
        SetupStatus: toOutputSchema(setupStatusSchema),
        SetupTokenEntry: toSchema(setupTokenEntrySchema),
        SetupModeChoice: toSchema(setupModeChoiceSchema),
        SetupDatabaseStep: toSchema(setupDatabaseStepSchema),
        SetupObjectStorageStep: toSchema(setupObjectStorageSchema),
        SetupDescription: toOutputSchema(setupDescriptionSchema),
        SetupCredentials: toSchema(setupCredentialsSchema),
        SetupCredentialsResult: toOutputSchema(setupCredentialsResultSchema),
        SetupCompletionReport: toOutputSchema(completionReportSchema),
        UsersResponse: toOutputSchema(usersResponseSchema),
        AdminUser: toOutputSchema(adminUserSchema),
        UserPatch: toSchema(userPatchSchema),
        DecommissionRequest: toSchema(decommissionRequestSchema),
        DecommissionPatch: toSchema(decommissionPatchSchema),
        DecommissionDetail: toOutputSchema(decommissionDetailSchema),
        DashboardSummary: toOutputSchema(dashboardSummarySchema),
        DashboardCharts: toOutputSchema(dashboardChartsSchema),
        InventoryReport: toOutputSchema(inventoryReportSchema),
        ValueReport: toOutputSchema(valueReportSchema),
        AgeReport: toOutputSchema(ageReportSchema),
        DepreciationReport: toOutputSchema(depreciationReportSchema),
        DepreciationScheduleTable: toOutputSchema(depreciationScheduleTableSchema),
        WarrantyReport: toOutputSchema(warrantyReportSchema),
        LifecycleReport: toOutputSchema(lifecycleReportSchema),
        AssignmentReport: toOutputSchema(assignmentReportSchema),
        DecommissionReport: toOutputSchema(decommissionReportSchema),
        Notification: toOutputSchema(notificationSchema),
        NotificationList: toOutputSchema(notificationListResponseSchema),
        ClearAcknowledgedResult: toOutputSchema(clearAcknowledgedResponseSchema),
        ScheduleList: {
          type: 'object',
          properties: {
            items: { type: 'array', items: { $ref: '#/components/schemas/Schedule' } },
          },
          required: ['items'],
        },
        BulkScheduleResult: {
          type: 'object',
          properties: {
            applied: { type: 'integer' },
            skippedDecommissioned: { type: 'integer' },
            results: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  assetId: { type: 'string', format: 'uuid' },
                  outcome: { type: 'string', enum: ['APPLIED', 'SKIPPED_DECOMMISSIONED'] },
                },
                required: ['assetId', 'outcome'],
              },
            },
          },
          required: ['applied', 'skippedDecommissioned', 'results'],
        },
      },
    },
  };
}
