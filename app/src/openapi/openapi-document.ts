import { z, ZodType } from 'zod';
import {
  assetDetailSchema,
  assetListResponseSchema,
  createAssetSchema,
  listAssetsQuerySchema,
  updateAssetSchema,
} from '../assets/asset-dtos';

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
    },
    components: {
      schemas: {
        Problem: problemDetails,
        CreateAsset: toSchema(createAssetSchema),
        UpdateAsset: toSchema(updateAssetSchema),
        AssetDetail: toOutputSchema(assetDetailSchema),
        AssetListResponse: toOutputSchema(assetListResponseSchema),
      },
    },
  };
}
