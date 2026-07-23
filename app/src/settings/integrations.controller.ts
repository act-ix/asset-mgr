import { Body, Controller, Get, HttpCode, HttpStatus, Param, Post, Put } from '@nestjs/common';
import { HttpStatus as Status } from '@nestjs/common';
import { AppProblem, PROBLEM_TYPES } from '../common/errors/problem';
import { Roles } from '../auth/roles.decorator';
import { ZodValidationPipe } from '../common/validation/zod-validation.pipe';
import { IntegrationSettingsService } from './integration-settings.service';
import {
  aiProviderSchema,
  idpNameSchema,
  putAiKeySchema,
  putDatabaseSchema,
  putGoogleIdpSchema,
  putLoggingSchema,
  putMicrosoftIdpSchema,
  putWorkspaceSchema,
  testAiSchema,
  type AiProvider,
  type IntegrationsResponse,
  type ProbeResult,
  type PutAiKey,
  type PutDatabase,
  type PutGoogleIdp,
  type PutLogging,
  type PutMicrosoftIdp,
  type PutWorkspace,
  type TestAi,
} from './settings-dtos';
import type { SecretMetadata } from './secret-store';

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

/**
 * System Settings — integrations API (P8-04, FR-180/181/182, D§13).
 * App Admin only (FR-165 matrix). Secret fields are write-only: no response
 * from any of these endpoints ever carries a secret value — reads return
 * { configured, lastFour, updatedAt } (contract-tested per the P8-04 AC).
 */
@Controller('settings')
export class IntegrationsController {
  constructor(private readonly service: IntegrationSettingsService) {}

  @Get('integrations')
  @Roles('APP_ADMIN')
  integrations(): Promise<IntegrationsResponse> {
    return this.service.integrations();
  }

  // ---------- AI providers ----------

  @Put('ai/:provider')
  @Roles('APP_ADMIN')
  putAiKey(
    @Param('provider') rawProvider: string,
    @Body(new ZodValidationPipe(putAiKeySchema)) body: PutAiKey,
  ): Promise<SecretMetadata> {
    const provider = parseParam<AiProvider>(aiProviderSchema, rawProvider, 'AI provider');
    return this.service.putAiKey(provider, body.apiKey);
  }

  @Post('ai/:provider/test')
  @Roles('APP_ADMIN')
  @HttpCode(Status.OK)
  testAi(
    @Param('provider') rawProvider: string,
    @Body(new ZodValidationPipe(testAiSchema)) body: TestAi,
  ): Promise<ProbeResult> {
    const provider = parseParam<AiProvider>(aiProviderSchema, rawProvider, 'AI provider');
    return this.service.testAi(provider, body.apiKey);
  }

  // ---------- Database ----------

  @Put('database')
  @Roles('APP_ADMIN')
  putDatabase(
    @Body(new ZodValidationPipe(putDatabaseSchema)) body: PutDatabase,
  ): Promise<IntegrationsResponse['database']> {
    return this.service.putDatabase(body);
  }

  @Post('database/test')
  @Roles('APP_ADMIN')
  @HttpCode(Status.OK)
  testDatabase(
    @Body(new ZodValidationPipe(putDatabaseSchema)) body: PutDatabase,
  ): Promise<ProbeResult> {
    return this.service.testDatabase(body);
  }

  // ---------- Google Workspace ----------

  @Put('workspace')
  @Roles('APP_ADMIN')
  putWorkspace(
    @Body(new ZodValidationPipe(putWorkspaceSchema)) body: PutWorkspace,
  ): Promise<IntegrationsResponse['workspace']> {
    return this.service.putWorkspace(body);
  }

  @Post('workspace/sync')
  @Roles('APP_ADMIN')
  @HttpCode(Status.OK)
  syncNow(): ReturnType<IntegrationSettingsService['syncNow']> {
    return this.service.syncNow();
  }

  // ---------- Identity Providers ----------

  @Put('idps/:idp')
  @Roles('APP_ADMIN')
  putIdp(
    @Param('idp') rawIdp: string,
    @Body() rawBody: unknown,
  ): Promise<IntegrationsResponse['idps']> {
    const idp = parseParam<'google' | 'microsoft'>(idpNameSchema, rawIdp, 'identity provider');
    const schema = idp === 'google' ? putGoogleIdpSchema : putMicrosoftIdpSchema;
    const body = new ZodValidationPipe(schema).transform(rawBody) as PutGoogleIdp | PutMicrosoftIdp;
    return this.service.putIdp(idp, body);
  }

  // ---------- Logging ----------

  @Put('logging')
  @Roles('APP_ADMIN')
  putLogging(
    @Body(new ZodValidationPipe(putLoggingSchema)) body: PutLogging,
  ): ReturnType<IntegrationSettingsService['putLogging']> {
    return this.service.putLogging(body);
  }

  @Post('logging/test')
  @Roles('APP_ADMIN')
  @HttpCode(Status.OK)
  testLogging(
    @Body(new ZodValidationPipe(putLoggingSchema)) body: PutLogging,
  ): Promise<ProbeResult> {
    return this.service.testLogging(body);
  }
}
