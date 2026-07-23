/**
 * First-run setup wizard API (P8-09, FR-183, D§13a): `GET/POST /setup/*`,
 * pre-authentication, gated by the one-time setup token (never a login
 * credential — FR-160). All routes are `@Public` for the session/roles
 * guards; `requireSetupSession` enforces the token-authorized setup
 * session, and every route rejects once setup is complete — re-runs happen
 * from System Settings under normal RBAC (D§13a).
 */
import { Body, Controller, Get, HttpCode, HttpStatus, Param, Post, Put, Req } from '@nestjs/common';
import { Throttle, ThrottlerGuard } from '@nestjs/throttler';
import { UseGuards } from '@nestjs/common';
import type { Request } from 'express';
import { z } from 'zod';
import type { AppSession } from '../auth/session.types';
import { Public } from '../auth/roles.decorator';
import { AppProblem, PROBLEM_TYPES } from '../common/errors/problem';
import { ZodValidationPipe } from '../common/validation/zod-validation.pipe';
import { IntegrationSettingsService } from '../settings/integration-settings.service';
import {
  idpNameSchema,
  putGoogleIdpSchema,
  putLoggingSchema,
  putMicrosoftIdpSchema,
  type PutGoogleIdp,
  type PutLogging,
  type PutMicrosoftIdp,
} from '../settings/settings-dtos';
import {
  setupDatabaseStepSchema,
  setupModeChoiceSchema,
  setupObjectStorageSchema,
  setupTokenEntrySchema,
} from './setup-dtos';
import { SetupService } from './setup.service';
import { SetupTokenService } from './setup-token.service';
import { isDeferrable, isSetupStep, type SetupMode } from './setup.types';

type DatabaseStepInput = z.infer<typeof setupDatabaseStepSchema>;
type ObjectStorageInput = z.infer<typeof setupObjectStorageSchema>;

function parseParam<T>(
  schema: { safeParse: (v: unknown) => { success: boolean; data?: T } },
  raw: string,
  what: string,
): T {
  const parsed = schema.safeParse(raw);
  if (!parsed.success || parsed.data === undefined) {
    throw new AppProblem(PROBLEM_TYPES.NOT_FOUND, `Unknown ${what}`, HttpStatus.NOT_FOUND);
  }
  return parsed.data;
}

@Controller('setup')
export class SetupController {
  constructor(
    private readonly setup: SetupService,
    private readonly tokens: SetupTokenService,
    private readonly integrations: IntegrationSettingsService,
  ) {}

  private session(req: Request): AppSession {
    return req.session;
  }

  private async requireSetupSession(req: Request): Promise<void> {
    await this.setup.assertNotComplete();
    if (req.session.setup?.authorized !== true) {
      throw new AppProblem(
        PROBLEM_TYPES.SETUP_UNAUTHORIZED,
        'Setup session required',
        HttpStatus.UNAUTHORIZED,
        'Present the one-time setup token first.',
      );
    }
  }

  /** SPA router probe: is setup mode active? Public, unauthenticated. */
  @Get('status')
  @Public()
  async status(): Promise<{ setupMode: boolean }> {
    return { setupMode: await this.setup.isSetupMode() };
  }

  /** Token gate (FR-183 #2): 5 attempts/min per IP (D§13a). */
  @Post('session')
  @Public()
  @UseGuards(ThrottlerGuard)
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @HttpCode(HttpStatus.OK)
  async enter(
    @Req() req: Request,
    @Body(new ZodValidationPipe(setupTokenEntrySchema)) body: { token: string },
  ): Promise<{ ok: true }> {
    await this.setup.assertNotComplete();
    const verdict = await this.tokens.verify(body.token);
    if (verdict !== 'ok') {
      // Uniform message: never disclose whether a token exists or expired
      // beyond what the administrator needs (regeneration hint).
      throw new AppProblem(
        PROBLEM_TYPES.SETUP_TOKEN_INVALID,
        'Setup token rejected',
        HttpStatus.UNAUTHORIZED,
        'The setup token is invalid or has expired. Re-run the deployment step to regenerate it.',
      );
    }
    const session = this.session(req);
    session.setup = { authorized: true, authorizedAt: Date.now(), ...session.setup };
    session.setup.authorized = true;
    await this.setup.logAction('setup.session.entered', {});
    return { ok: true };
  }

  /** Wizard state: prerequisites detection, steps, mode (FR-183 #3). */
  @Get('state')
  @Public()
  async state(@Req() req: Request): Promise<ReturnType<SetupService['describe']>> {
    await this.requireSetupSession(req);
    return this.setup.describe(this.session(req));
  }

  @Put('mode')
  @Public()
  async setMode(
    @Req() req: Request,
    @Body(new ZodValidationPipe(setupModeChoiceSchema)) body: { mode: SetupMode },
  ): Promise<ReturnType<SetupService['describe']>> {
    await this.requireSetupSession(req);
    await this.setup.chooseMode(this.session(req), body.mode);
    return this.setup.describe(this.session(req));
  }

  @Post('steps/environment-check/run')
  @Public()
  @HttpCode(HttpStatus.OK)
  async runEnvironmentCheck(@Req() req: Request): Promise<ReturnType<SetupService['describe']>> {
    await this.requireSetupSession(req);
    await this.setup.runEnvironmentCheck(this.session(req));
    return this.setup.describe(this.session(req));
  }

  @Post('steps/database')
  @Public()
  @HttpCode(HttpStatus.OK)
  async databaseStep(
    @Req() req: Request,
    @Body(new ZodValidationPipe(setupDatabaseStepSchema)) body: DatabaseStepInput,
  ): Promise<ReturnType<SetupService['describe']>> {
    await this.requireSetupSession(req);
    const { initializeSchema, ...config } = body;
    await this.setup.runDatabaseStep(this.session(req), config, initializeSchema);
    return this.setup.describe(this.session(req));
  }

  @Post('steps/object-storage')
  @Public()
  @HttpCode(HttpStatus.OK)
  async objectStorageStep(
    @Req() req: Request,
    @Body(new ZodValidationPipe(setupObjectStorageSchema)) body: ObjectStorageInput,
  ): Promise<ReturnType<SetupService['describe']>> {
    await this.requireSetupSession(req);
    await this.setup.runObjectStorageStep(this.session(req), body);
    return this.setup.describe(this.session(req));
  }

  @Post('steps/logging')
  @Public()
  @HttpCode(HttpStatus.OK)
  async loggingStep(
    @Req() req: Request,
    @Body(new ZodValidationPipe(putLoggingSchema)) body: PutLogging,
  ): Promise<ReturnType<SetupService['describe']>> {
    await this.requireSetupSession(req);
    await this.setup.runLoggingStep(this.session(req), body);
    return this.setup.describe(this.session(req));
  }

  /** SSO provider configuration (FR-183 #3): saves the OIDC client via the
   *  same path as System Settings; "Validate sign-in" runs through
   *  `/auth/login/:idp?validate=1` (D§7.1), and the wizard sign-in binds
   *  via POST /setup/bind. */
  @Post('steps/sso/:idp')
  @Public()
  @HttpCode(HttpStatus.OK)
  async ssoStep(
    @Req() req: Request,
    @Param('idp') rawIdp: string,
    @Body() rawBody: unknown,
  ): Promise<ReturnType<SetupService['describe']>> {
    await this.requireSetupSession(req);
    const idp = parseParam<'google' | 'microsoft'>(idpNameSchema, rawIdp, 'identity provider');
    const schema = idp === 'google' ? putGoogleIdpSchema : putMicrosoftIdpSchema;
    const body = new ZodValidationPipe(schema).transform(rawBody) as PutGoogleIdp | PutMicrosoftIdp;
    await this.integrations.putIdp(idp, body);
    await this.setup.markSsoConfigured(this.session(req), idp);
    return this.setup.describe(this.session(req));
  }

  /** Bind the signed-in administrator account (FR-183 #2): called after
   *  the live in-wizard sign-in; the account becomes App Admin at
   *  completion — the sole FR-161 exception. */
  @Post('bind')
  @Public()
  @HttpCode(HttpStatus.OK)
  async bind(@Req() req: Request): Promise<ReturnType<SetupService['describe']>> {
    await this.requireSetupSession(req);
    const userId = req.session.userId;
    if (!userId) {
      throw new AppProblem(
        PROBLEM_TYPES.SETUP_STEP_INVALID,
        'No signed-in account to bind',
        HttpStatus.CONFLICT,
        'Complete the sign-in through a validated identity provider first.',
      );
    }
    await this.setup.bindAdmin(this.session(req), userId);
    return this.setup.describe(this.session(req));
  }

  @Post('steps/:step/skip')
  @Public()
  @HttpCode(HttpStatus.OK)
  async skip(
    @Req() req: Request,
    @Param('step') rawStep: string,
  ): Promise<ReturnType<SetupService['describe']>> {
    await this.requireSetupSession(req);
    if (!isSetupStep(rawStep) || !isDeferrable(rawStep)) {
      throw new AppProblem(
        PROBLEM_TYPES.SETUP_STEP_INVALID,
        'Step cannot be skipped',
        HttpStatus.CONFLICT,
        'Only the Workspace, Email, and AI steps are deferrable (FR-183).',
      );
    }
    await this.setup.skipStep(this.session(req), rawStep);
    return this.setup.describe(this.session(req));
  }

  /** Completion (FR-183 #6): self-verify, grant App Admin exactly once,
   *  invalidate the token, exit setup mode. */
  @Post('complete')
  @Public()
  @HttpCode(HttpStatus.OK)
  async complete(@Req() req: Request): Promise<ReturnType<SetupService['describe']>> {
    await this.requireSetupSession(req);
    await this.setup.complete(this.session(req));
    return this.setup.describe(this.session(req));
  }
}
