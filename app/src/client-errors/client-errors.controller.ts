import { Body, Controller, HttpCode, Ip, Post, UsePipes } from '@nestjs/common';
import { z } from 'zod';
import { Public } from '../auth/roles.decorator';
import { logger } from '../common/logging/logger';
import { ZodValidationPipe } from '../common/validation/zod-validation.pipe';

const clientErrorSchema = z
  .object({
    message: z.string().min(1).max(2000),
    stack: z.string().max(20000).optional(),
    route: z.string().max(500).optional(),
    traceId: z.string().max(100).optional(),
  })
  .strict();

type ClientErrorReport = z.infer<typeof clientErrorSchema>;

const WINDOW_MS = 60_000;
const MAX_REPORTS_PER_WINDOW = 10;

/**
 * Client-error intake (NFR-215 #4, D§4.2/§11.6): the SPA posts exception
 * reports here so client failures are operator-visible. Rate-limited per
 * caller; keyed by session once auth lands (P3), by IP until then.
 * Auth note: this endpoint is public by design — errors can occur before
 * login (rate-limited per IP as the backstop).
 */
@Public()
@Controller('client-errors')
export class ClientErrorsController {
  private readonly windows = new Map<string, { count: number; resetAt: number }>();

  @Post()
  @HttpCode(202)
  @UsePipes(new ZodValidationPipe(clientErrorSchema))
  report(@Body() body: ClientErrorReport, @Ip() ip: string): { accepted: boolean } {
    const now = Date.now();
    const window = this.windows.get(ip);
    if (!window || window.resetAt <= now) {
      this.windows.set(ip, { count: 1, resetAt: now + WINDOW_MS });
    } else if (window.count >= MAX_REPORTS_PER_WINDOW) {
      // Silently accept-and-drop over the cap: never give a client an error
      // loop a new error to report.
      return { accepted: false };
    } else {
      window.count += 1;
    }

    // warn level: client-side failure, server is healthy. The report's own
    // traceId (from the failing API call, if any) is logged alongside the
    // intake request's trace for correlation (P0-08 AC).
    logger.warn(
      { clientError: { message: body.message, route: body.route, clientTraceId: body.traceId } },
      'client_error_report',
    );
    return { accepted: true };
  }
}
