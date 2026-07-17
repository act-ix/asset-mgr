import { INestApplication } from '@nestjs/common';
import { APP_FILTER } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { ProblemDetailsFilter } from '../common/errors/problem-details.filter';
import { logger } from '../common/logging/logger';
import { ClientErrorsModule } from './client-errors.module';

describe('POST /client-errors (P0-08 AC, NFR-215 #4)', () => {
  let app: INestApplication;
  let server: Parameters<typeof request>[0];

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [ClientErrorsModule],
      // same global error contract as AppModule
      providers: [{ provide: APP_FILTER, useClass: ProblemDetailsFilter }],
    }).compile();
    app = moduleRef.createNestApplication();
    await app.init();
    server = app.getHttpServer() as Parameters<typeof request>[0];
  });

  afterAll(async () => {
    await app.close();
  });

  it('logs a warn entry carrying the reported traceId', async () => {
    const captured: { clientError?: { clientTraceId?: string } }[] = [];
    const spy = jest.spyOn(logger, 'warn').mockImplementation((obj: unknown) => {
      captured.push(obj as { clientError?: { clientTraceId?: string } });
    });

    await request(server)
      .post('/client-errors')
      .send({
        message: 'boundary caught render crash',
        route: '/assets',
        traceId: 'trace-from-api-42',
      })
      .expect(202, { accepted: true });

    expect(captured).toHaveLength(1);
    expect(captured[0].clientError?.clientTraceId).toBe('trace-from-api-42');
    spy.mockRestore();
  });

  it('rejects unknown fields via strict schema', async () => {
    const res = await request(server)
      .post('/client-errors')
      .send({ message: 'x', extra: 'nope' })
      .expect(400);
    expect(res.body).toMatchObject({ type: 'request/validation-failed' });
  });

  it('drops reports over the per-caller cap without erroring', async () => {
    const spy = jest.spyOn(logger, 'warn').mockImplementation(() => logger);
    let dropped = 0;
    for (let i = 0; i < 15; i += 1) {
      const res = await request(server)
        .post('/client-errors')
        .send({ message: `r${i}` })
        .expect(202);
      if ((res.body as { accepted: boolean }).accepted === false) dropped += 1;
    }
    expect(dropped).toBeGreaterThan(0);
    spy.mockRestore();
  });
});
