import { HttpException, HttpStatus } from '@nestjs/common';

/**
 * Registered business-error type catalog (NFR-215 #2, D§4.2). The SPA maps
 * these stable slugs to actionable messages; add here first, never inline.
 */
export const PROBLEM_TYPES = {
  VALIDATION_FAILED: 'request/validation-failed',
  UNKNOWN_PARAMS: 'request/unknown-params',
  NOT_FOUND: 'resource/not-found',
  UNAUTHORIZED: 'auth/unauthorized',
  FORBIDDEN: 'auth/forbidden',
  IDP_NOT_CONFIGURED: 'auth/idp-not-configured',
  LOGIN_FAILED: 'auth/login-failed',
  ACCOUNT_DEACTIVATED: 'auth/account-deactivated',
  ASSET_DUPLICATE_SERIAL: 'asset/duplicate-serial',
  MANUFACTURER_DUPLICATE_NAME: 'manufacturer/duplicate-name',
  SCHEDULE_DUPLICATE_NAME: 'schedule/duplicate-name',
  SCHEDULE_IN_USE: 'schedule/in-use',
  SCHEDULE_ARCHIVED: 'schedule/archived',
  ASSET_INVALID_TRANSITION: 'asset/invalid-transition',
  ATTACHMENT_TYPE_NOT_ALLOWED: 'attachment/type-not-allowed',
  ATTACHMENT_LIMIT_EXCEEDED: 'attachment/limit-exceeded',
  ATTACHMENT_NOT_CLEAN: 'attachment/not-clean',
  NOTIFICATION_INVALID_TRANSITION: 'notification/invalid-transition',
  DECOMMISSION_READ_ONLY: 'decommission/read-only',
  DECOMMISSION_INVALID_STATE: 'decommission/invalid-state',
  IDP_LAST_ENABLED: 'settings/last-idp-enabled',
  LAST_APP_ADMIN: 'users/last-app-admin',
  SETUP_TOKEN_INVALID: 'setup/token-invalid',
  SETUP_UNAUTHORIZED: 'setup/unauthorized',
  SETUP_INCOMPLETE: 'setup/incomplete',
  SETUP_STEP_INVALID: 'setup/step-invalid',
  SETUP_ALREADY_COMPLETE: 'setup/already-complete',
  RATE_LIMITED: 'request/rate-limited',
  INTERNAL: 'internal/unexpected',
} as const;

export type ProblemType = (typeof PROBLEM_TYPES)[keyof typeof PROBLEM_TYPES];

export interface FieldError {
  field: string;
  message: string;
}

/** Throwable RFC 7807 problem (NFR-215). Rendered by ProblemDetailsFilter. */
export class AppProblem extends HttpException {
  constructor(
    readonly problemType: ProblemType,
    readonly title: string,
    status: HttpStatus,
    readonly detail?: string,
    readonly errors?: FieldError[],
  ) {
    super(title, status);
  }
}
