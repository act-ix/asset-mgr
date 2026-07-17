import {
  Body,
  Controller,
  Get,
  INestApplication,
  MiddlewareConsumer,
  Module,
  NestModule,
  Post,
  UsePipes,
} from '@nestjs/common';
import { APP_FILTER, APP_INTERCEPTOR } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { z } from 'zod';
import { logger } from '../logging/logger';
import { LatencyInterceptor } from '../observability/latency.interceptor';
import { TraceMiddleware } from '../tracing/trace.middleware';
import { ProblemDetailsFilter } from './problem-details.filter';
import { ZodValidationPipe } from '../validation/zod-validation.pipe';

const createSchema = z
  .object({
    name: z.string().min(1),
    id: z.uuid(),
  })
  .strict();

@Controller('probe')
class ProbeController {
  @Post()
  @UsePipes(new ZodValidationPipe(createSchema))
  create(@Body() body: unknown): unknown {
    return body;
  }

  @Get('boom')
  boom(): never {
    throw new Error('forced test explosion');
  }
}

@Module({
  controllers: [ProbeController],
  providers: [
    { provide: APP_FILTER, useClass: ProblemDetailsFilter },
    { provide: APP_INTERCEPTOR, useClass: LatencyInterceptor },
  ],
})
class ProbeModule implements NestModule {
  configure(consumer: MiddlewareConsumer): void {
    consumer.apply(TraceMiddleware).forRoutes('{*path}');
  }
}

describe('problem-details contract (P0-07 AC, NFR-215)', () => {
  let app: INestApplication;
  let server: Parameters<typeof request>[0];

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [ProbeModule] }).compile();
    app = moduleRef.createNestApplication();
    await app.init();
    server = app.getHttpServer() as Parameters<typeof request>[0];
  });

  afterAll(async () => {
    await app.close();
  });

  it('malformed request returns 400 problem-details with field-level errors', async () => {
    const res = await request(server)
      .post('/probe')
      .send({ name: '', id: 'not-a-uuid', unknownField: true })
      .expect(400);

    expect(res.headers['content-type']).toContain('application/problem+json');
    expect(res.body).toMatchObject({
      type: 'request/validation-failed',
      status: 400,
    });
    const bodyTyped = res.body as { traceId: string; errors: { field: string }[] };
    expect(bodyTyped.traceId).toBeTruthy();
    const fields = bodyTyped.errors.map((e) => e.field);
    expect(fields).toEqual(expect.arrayContaining(['name', 'id']));
    // unknown field rejected by .strict()
    expect(JSON.stringify(res.body)).toContain('unknownField');
  });

  it('forced exception: one error log whose stack and traceId match the response', async () => {
    const captured: { err?: Error; traceId?: string }[] = [];
    const spy = jest.spyOn(logger, 'error').mockImplementation((obj: unknown) => {
      captured.push(obj as { err?: Error; traceId?: string });
    });

    const res = await request(server).get('/probe/boom').expect(500);

    expect(res.body).toMatchObject({ type: 'internal/unexpected', status: 500 });
    const bodyTyped = res.body as { traceId: string };
    expect(bodyTyped.traceId).toBeTruthy();
    // no stack traces or internal paths leak to the client
    expect(JSON.stringify(res.body)).not.toContain('forced test explosion');
    expect(JSON.stringify(res.body)).not.toContain('at ');

    expect(captured).toHaveLength(1);
    expect(captured[0].traceId).toBe(bodyTyped.traceId);
    expect(captured[0].err?.stack).toContain('forced test explosion');
    spy.mockRestore();
  });

  it('sets x-trace-id response header matching the body traceId', async () => {
    const res = await request(server).get('/probe/boom').expect(500);
    const bodyTyped = res.body as { traceId: string };
    expect(res.headers['x-trace-id']).toBe(bodyTyped.traceId);
  });
});
