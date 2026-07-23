import type { AiProvider } from './settings-dtos';

/**
 * Secrets Manager names (within the app prefix) per D§13. The OIDC and
 * workspace names match what IdpConfigService / GoogleDirectoryClient read.
 * Kept dependency-free so leaf consumers (e.g. the log export job) can
 * import names without pulling the whole settings service graph — which
 * transitively reaches the ESM-only `openid-client` and breaks CJS Jest
 * suites (P8-04 precedent).
 */
export const SECRET_NAMES = {
  ai: (provider: AiProvider) => `ai-${provider}`,
  dbPassword: 'db-password',
  workspaceSaKey: 'workspace-sa-key',
  oidc: (idp: 'google' | 'microsoft') => `oidc-${idp}`,
  logSmbPassword: 'log-smb-password',
  logS3SecretAccessKey: 'log-s3-secret-access-key',
} as const;
