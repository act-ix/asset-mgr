import { ArgumentsHost, Catch, ExceptionFilter, HttpException, HttpStatus } from '@nestjs/common';
import { Response } from 'express';
import { logger } from '../logging/logger';
import { currentTraceId } from '../tracing/trace-context';
import { AppProblem, FieldError, PROBLEM_TYPES } from './problem';

interface ProblemDetailsBody {
  type: string;
  title: string;
  status: number;
  detail?: string;
  traceId?: string;
  errors?: FieldError[];
}

/**
 * Global RFC 7807 exception filter (NFR-215, D§4.2). Every error response is
 * problem-details JSON with a traceId; stack traces, SQL, and internal paths
 * are never returned to clients.
 */
@Catch()
export class ProblemDetailsFilter implements ExceptionFilter {
  catch(exception: unknown, host: ArgumentsHost): void {
    const res = host.switchToHttp().getResponse<Response>();
    const traceId = currentTraceId();

    let body: ProblemDetailsBody;
    if (exception instanceof AppProblem) {
      body = {
        type: exception.problemType,
        title: exception.title,
        status: exception.getStatus(),
        detail: exception.detail,
        traceId,
        errors: exception.errors,
      };
    } else if (exception instanceof HttpException) {
      const status = exception.getStatus();
      body = { type: `http/${status}`, title: exception.message, status, traceId };
    } else {
      // Unhandled exception: one error-level log carrying the stack and the
      // same traceId the client receives (NFR-225, P0-07 AC).
      const err = exception instanceof Error ? exception : new Error(String(exception));
      logger.error({ err, traceId }, 'unhandled exception');
      body = {
        type: PROBLEM_TYPES.INTERNAL,
        title: 'Internal Server Error',
        status: HttpStatus.INTERNAL_SERVER_ERROR,
        traceId,
      };
    }

    res.status(body.status).type('application/problem+json').json(body);
  }
}
