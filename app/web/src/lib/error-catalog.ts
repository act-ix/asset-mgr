/**
 * Error-message catalog (NFR-215, D§11.6): maps the backend's registered
 * problem-details `type` slugs to actionable user-facing messages. Must stay
 * in sync with PROBLEM_TYPES in app/src/common/errors/problem.ts — add
 * entries in the same change. Unknown types fall back to a generic message
 * plus traceId.
 */
const CATALOG: Record<string, string> = {
  'request/validation-failed': 'Some fields need attention. Please review the highlighted values.',
  'request/unknown-params': 'The request contained unsupported parameters.',
  'resource/not-found': 'The item you were looking for could not be found.',
  'auth/unauthorized': 'Your session has expired. Please sign in again.',
  'auth/forbidden': 'You do not have permission to perform this action.',
  'auth/idp-not-configured': 'This sign-in method is not set up yet. Contact your administrator.',
  'auth/login-failed': 'Sign-in could not be completed. Please try again.',
  'auth/account-deactivated': 'This account has been deactivated. Contact your administrator.',
  'asset/duplicate-serial': 'An asset with this serial number already exists.',
  'manufacturer/duplicate-name': 'A manufacturer with this name already exists.',
  'schedule/duplicate-name': 'A depreciation schedule with this name already exists.',
  'schedule/in-use': 'This schedule is still assigned. Remove or migrate its assignments first.',
  'schedule/archived': 'Archived schedules cannot receive new assignments.',
  'asset/invalid-transition': 'This status change is not allowed from the current state.',
  'attachment/type-not-allowed': 'This file type is not allowed.',
  'attachment/limit-exceeded': 'This asset already has the maximum of 20 attachments.',
  'attachment/not-clean':
    'This file is not available yet — it is still being scanned or failed the virus scan.',
  'notification/invalid-transition':
    'This notification changed state elsewhere. The list has been refreshed.',
  'decommission/read-only': 'Decommissioned assets are read-only.',
  'decommission/invalid-state':
    'This asset cannot be decommissioned this way — check its status and the workflow branch.',
  'settings/last-idp-enabled':
    'At least one identity provider must stay enabled — enable and validate the other provider first.',
  'users/last-app-admin':
    'This is the last active App Admin — assign another App Admin before demoting or deactivating this account.',
  'internal/unexpected': 'Something went wrong on our side. Please try again.',
};

export function messageForProblemType(type: string): string {
  return CATALOG[type] ?? CATALOG['internal/unexpected'];
}

/** Catalog message for a problem, with traceId appended for unknown types
 *  (D§11.6: generic message plus traceId fallback). */
export function messageForProblem(problem: { type: string; traceId?: string }): string {
  const message = messageForProblemType(problem.type);
  if (!(problem.type in CATALOG) && problem.traceId) {
    return `${message} (trace ${problem.traceId})`;
  }
  return message;
}
