/**
 * P4-04 contract tests (D§6, FR-100–111): the generated OpenAPI document
 * matches live API behavior. Both derive from the same zod schemas, so
 * these tests assert (1) the document declares every asset route, its
 * whitelisted parameters, and its status codes; (2) live responses
 * validate against the response schemas the document embeds; (3) the
 * checked-in openapi.json artifact is current (Definition of Done).
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  Controller,
  INestApplication,
  MiddlewareConsumer,
  Module,
  NestModule,
  Param,
  Post,
  Req,
} from '@nestjs/common';
import { APP_FILTER, APP_GUARD } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import type { Request } from 'express';
import request from 'supertest';
import type TestAgent from 'supertest/lib/agent';
import { assetDetailSchema, assetListResponseSchema } from '../../src/assets/asset-dtos';
import { AssetsModule } from '../../src/assets/assets.module';
import { CsrfGuard } from '../../src/auth/csrf.guard';
import { Public, Role } from '../../src/auth/roles.decorator';
import { RolesGuard } from '../../src/auth/roles.guard';
import { SessionGuard } from '../../src/auth/session.guard';
import { SessionModule } from '../../src/auth/session.module';
import { ProblemDetailsFilter } from '../../src/common/errors/problem-details.filter';
import { ConfigModule } from '../../src/config/config.module';
import { AuditInterceptor } from '../../src/audit/audit.interceptor';
import { APP_INTERCEPTOR } from '@nestjs/core';
import { TraceMiddleware } from '../../src/common/tracing/trace.middleware';
import { buildOpenApiDocument } from '../../src/openapi/openapi-document';
import { PrismaModule } from '../../src/prisma/prisma.module';
import { PrismaService } from '../../src/prisma/prisma.service';

const RUN = `p404c-${Date.now()}`;

@Controller('probe')
class LoginProbeController {
  constructor(private readonly prisma: PrismaService) {}

  @Public()
  @Post('login/:role')
  async login(@Req() req: Request, @Param('role') role: string): Promise<{ ok: true }> {
    const res = await this.prisma.query(
      `INSERT INTO users (email, display_name, idp, idp_subject, role)
       VALUES ($1, 'Contract Probe', 'google', $2, $3)
       ON CONFLICT (idp, idp_subject) DO UPDATE SET role = EXCLUDED.role
       RETURNING id, role`,
      [`${RUN}-${role}@example.com`, `${RUN}-${role}`, role],
    );
    const row = res.rows[0] as { id: string; role: string };
    req.session.userId = row.id;
    req.session.role = row.role;
    req.session.loginAt = Date.now();
    req.session.lastActivityAt = Date.now();
    return { ok: true };
  }
}

@Module({
  imports: [ConfigModule, PrismaModule, SessionModule, AssetsModule],
  controllers: [LoginProbeController],
  providers: [
    { provide: APP_GUARD, useClass: CsrfGuard },
    { provide: APP_GUARD, useClass: SessionGuard },
    { provide: APP_GUARD, useClass: RolesGuard },
    { provide: APP_FILTER, useClass: ProblemDetailsFilter },
    { provide: APP_INTERCEPTOR, useClass: AuditInterceptor },
  ],
})
class ContractTestModule implements NestModule {
  configure(consumer: MiddlewareConsumer): void {
    // Same wiring as AppModule: the problem-details filter reads the
    // request's traceId from this middleware (NFR-215).
    consumer.apply(TraceMiddleware).forRoutes('{*path}');
  }
}

type SupertestTarget = Parameters<typeof request>[0];
const XRW = { 'X-Requested-With': 'XMLHttpRequest' };

const doc = buildOpenApiDocument() as {
  paths: Record<
    string,
    Record<
      string,
      { parameters?: { name: string; in: string }[]; responses: Record<string, unknown> }
    >
  >;
  components: { schemas: Record<string, unknown> };
};

describe('assets API ↔ OpenAPI contract (P4-04, D§6)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let manufacturerId: string;

  const server = (): SupertestTarget => app.getHttpServer() as SupertestTarget;
  const login = async (role: Role): Promise<TestAgent> => {
    const agent = request.agent(server());
    await agent.post(`/probe/login/${role}`).set(XRW).expect(201);
    return agent;
  };

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [ContractTestModule] }).compile();
    app = moduleRef.createNestApplication();
    await app.init();
    prisma = app.get(PrismaService);
    const m = await prisma.query(`SELECT id FROM manufacturers WHERE name = 'Apple'`);
    manufacturerId = (m.rows[0] as { id: string }).id;
  });

  afterAll(async () => {
    await prisma.query(`DELETE FROM assets WHERE serial_number LIKE $1`, [`${RUN}%`]);
    await prisma.query(
      `DELETE FROM audit_log WHERE entity_type = 'asset' AND actor_id IN
         (SELECT id FROM users WHERE idp_subject LIKE $1)`,
      [`${RUN}%`],
    );
    await prisma.query(`DELETE FROM users WHERE idp_subject LIKE $1`, [`${RUN}%`]);
    await app.close();
  });

  it('the checked-in openapi.json is current (regenerate with npm run openapi)', () => {
    const artifact = JSON.parse(
      readFileSync(join(__dirname, '..', '..', 'openapi.json'), 'utf8'),
    ) as unknown;
    expect(artifact).toEqual(buildOpenApiDocument());
  });

  it('declares every asset and schedule route with its methods and status codes', () => {
    expect(Object.keys(doc.paths)).toEqual(
      expect.arrayContaining([
        '/api/v1/assets',
        '/api/v1/assets/{id}',
        '/api/v1/assets/bulk/schedule',
        '/api/v1/assets/{assetId}/attachments',
        '/api/v1/attachments/{id}/download-url',
        '/api/v1/attachments/{id}',
        '/api/v1/dashboard/summary',
        '/api/v1/dashboard/charts',
        '/api/v1/notifications',
        '/api/v1/notifications/{id}/acknowledge',
        '/api/v1/notifications/{id}/clear',
        '/api/v1/notifications/clear-acknowledged',
        '/api/v1/employees',
        '/api/v1/assets/{id}/decommission',
        '/api/v1/decommissions/{id}',
        '/api/v1/reports/inventory',
        '/api/v1/reports/value',
        '/api/v1/reports/age',
        '/api/v1/reports/depreciation',
        '/api/v1/reports/depreciation/schedule/{assetId}',
        '/api/v1/reports/warranty',
        '/api/v1/reports/lifecycle',
        '/api/v1/reports/assignment',
        '/api/v1/reports/decommission',
        '/api/v1/schedules',
        '/api/v1/schedules/{id}',
        '/api/v1/schedules/{id}/archive',
        '/api/v1/settings/category-schedules/{category}',
        '/api/v1/settings/integrations',
        '/api/v1/settings/ai/{provider}',
        '/api/v1/settings/ai/{provider}/test',
        '/api/v1/settings/database',
        '/api/v1/settings/database/test',
        '/api/v1/settings/workspace',
        '/api/v1/settings/workspace/sync',
        '/api/v1/settings/idps/{idp}',
        '/api/v1/settings/logging',
        '/api/v1/settings/logging/test',
        '/api/v1/settings/application',
        '/api/v1/setup/status',
        '/api/v1/setup/session',
        '/api/v1/setup/state',
        '/api/v1/setup/steps/database',
        '/api/v1/setup/steps/sso/{idp}',
        '/api/v1/setup/complete',
        '/api/v1/users',
        '/api/v1/users/{id}',
      ]),
    );
    expect(Object.keys(doc.paths['/api/v1/assets'])).toEqual(['get', 'post']);
    expect(Object.keys(doc.paths['/api/v1/assets/{id}'])).toEqual(['get', 'patch']);
    // No DELETE on asset or schedule resources (FR-100 never hard-deletes
    // assets; FR-112 #6 archives schedules). The category-schedules DELETE
    // clears an assignment — the schedule itself survives.
    for (const [path, methods] of Object.entries(doc.paths)) {
      if (path.startsWith('/api/v1/assets') || path.startsWith('/api/v1/schedules')) {
        expect(Object.keys(methods)).not.toContain('delete');
      }
    }
    expect(Object.keys(doc.paths['/api/v1/assets'].post.responses)).toEqual(
      expect.arrayContaining(['201', '400', '401', '403', '409']),
    );
    expect(Object.keys(doc.paths['/api/v1/schedules'].post.responses)).toEqual(
      expect.arrayContaining(['201', '400', '401', '403', '409']),
    );
    // FR-121 rejections (type 400, count 409) are part of the contract.
    expect(Object.keys(doc.paths['/api/v1/assets/{assetId}/attachments'].post.responses)).toEqual(
      expect.arrayContaining(['201', '400', '401', '403', '404', '409']),
    );
    // FR-123: non-clean downloads are a contractual 409.
    expect(Object.keys(doc.paths['/api/v1/attachments/{id}/download-url'].post.responses)).toEqual(
      expect.arrayContaining(['200', '401', '404', '409']),
    );
    // FR-144: invalid state-machine transitions are a contractual 409;
    // notifications are never deleted (cleared rows stay queryable).
    expect(Object.keys(doc.paths['/api/v1/notifications/{id}/acknowledge'].post.responses)).toEqual(
      expect.arrayContaining(['200', '401', '403', '404', '409']),
    );
    for (const [path, methods] of Object.entries(doc.paths)) {
      if (path.startsWith('/api/v1/notifications')) {
        expect(Object.keys(methods)).not.toContain('delete');
      }
    }
  });

  it('no response schema ever returns a secret value — write-only fields read back as metadata (P8-04 AC, FR-180)', () => {
    // Walk every documented RESPONSE schema. Any property whose name smells
    // like a secret must be the SecretMetadata object ({configured,
    // lastFour, updatedAt}) — never a string field carrying the value.
    const SECRETISH = /secret|password|apikey|api_key|token|credential|serviceaccountkey/i;
    const schemas = doc.components.schemas;
    const resolve = (node: unknown): Record<string, unknown> => {
      const obj = node as Record<string, unknown>;
      const ref = obj?.['$ref'];
      if (typeof ref === 'string') {
        return schemas[ref.replace('#/components/schemas/', '')] as Record<string, unknown>;
      }
      return obj;
    };
    const offenders: string[] = [];
    const walk = (node: unknown, trail: string, seen: Set<unknown>): void => {
      const obj = resolve(node);
      if (!obj || typeof obj !== 'object' || seen.has(obj)) return;
      seen.add(obj);
      const props = obj.properties as Record<string, unknown> | undefined;
      if (props) {
        for (const [name, sub] of Object.entries(props)) {
          const resolved = resolve(sub);
          if (SECRETISH.test(name)) {
            const isMetadata =
              resolved.type === 'object' &&
              !!(resolved.properties as Record<string, unknown> | undefined)?.configured;
            // Closed enums (e.g. credentialSource: TASK_ROLE|…) and booleans
            // (e.g. credentialsConfigured) cannot carry secret material —
            // only free-form fields are offenders.
            const isClosedEnum = Array.isArray(resolved.enum);
            const isBoolean = resolved.type === 'boolean';
            if (!isMetadata && !isClosedEnum && !isBoolean) offenders.push(`${trail}.${name}`);
          }
          walk(sub, `${trail}.${name}`, seen);
        }
      }
      for (const key of ['items', 'additionalProperties'] as const) {
        if (obj[key] && typeof obj[key] === 'object') walk(obj[key], `${trail}[]`, seen);
      }
      for (const key of ['oneOf', 'anyOf', 'allOf'] as const) {
        const arr = obj[key];
        if (Array.isArray(arr)) arr.forEach((v, i) => walk(v, `${trail}|${key}${i}`, seen));
      }
    };
    for (const [path, methods] of Object.entries(doc.paths)) {
      for (const [method, op] of Object.entries(methods)) {
        for (const [status, response] of Object.entries(op.responses)) {
          const content = (response as { content?: Record<string, { schema?: unknown }> }).content;
          const schema = content?.['application/json']?.schema;
          if (schema) walk(schema, `${method.toUpperCase()} ${path} ${status}`, new Set());
        }
      }
    }
    expect(offenders).toEqual([]);
  });

  it('the documented query whitelist matches runtime acceptance/rejection (D§6.1)', async () => {
    const agent = await login('VIEW_ONLY');
    const declared = (doc.paths['/api/v1/assets'].get.parameters ?? []).map((p) => p.name);
    expect(declared.sort()).toEqual(
      [
        'page',
        'pageSize',
        'category',
        'status',
        'manufacturerId',
        'assignedTo',
        'search',
        'purchasedAfter',
        'purchasedBefore',
        'sort',
      ].sort(),
    );
    // Every declared param is accepted live…
    await agent
      .get('/assets?page=1&pageSize=5&category=LAPTOP&sort=model:asc&search=x')
      .expect(200);
    // …an undeclared one is rejected live.
    await agent.get('/assets?vendor=acme').expect(400);
  });

  it('live list and detail responses validate against the documented schemas', async () => {
    const admin = await login('HR_ADMIN');
    const created = await admin
      .post('/assets')
      .set(XRW)
      .send({
        category: 'LAPTOP',
        manufacturerId,
        model: 'MacBook Pro 14',
        serialNumber: `${RUN}-serial-1`,
        currentCondition: 'EXCELLENT',
        specs: { os: 'macOS', ramGb: 36 },
        purchase: {
          price: '2399.00',
          purchaseDate: '2025-11-03',
          vendor: 'Apple Store',
          conditionAtPurchase: 'NEW',
        },
        warranty: { warrantyType: 'APPLECARE', startDate: '2025-11-03', endDate: '2028-11-03' },
      })
      .expect(201);
    // Response validates against the exact schema embedded in the document.
    expect(() => assetDetailSchema.parse(created.body)).not.toThrow();

    const list = await admin.get('/assets?pageSize=5').expect(200);
    expect(() => assetListResponseSchema.parse(list.body)).not.toThrow();

    const detail = await admin.get(`/assets/${(created.body as { id: string }).id}`).expect(200);
    expect(() => assetDetailSchema.parse(detail.body)).not.toThrow();
  });

  it('problem responses carry the documented RFC 7807 shape with traceId (NFR-215)', async () => {
    const agent = await login('VIEW_ONLY');
    const res = await agent.get('/assets/00000000-0000-7000-8000-000000000000').expect(404);
    expect(res.body).toMatchObject({
      type: 'resource/not-found',
      title: expect.any(String) as string,
      status: 404,
      traceId: expect.any(String) as string,
    });
  });
});
