import pino from 'pino';
import { currentTraceId } from '../tracing/trace-context';

/**
 * Redaction lives here, in the logger config — never at call sites
 * (NFR-225 #6). Covers secrets, tokens, session identifiers, and buyer
 * contact details (FR-144/NFR-207) at the top level and one wildcard level.
 */
const SENSITIVE_KEYS = [
  'password',
  'secret',
  'clientSecret',
  'token',
  'accessToken',
  'refreshToken',
  'idToken',
  'authorization',
  'cookie',
  'sessionId',
  'setupToken',
  'apiKey',
  'awsSecretAccessKey',
  'smbPassword',
  'buyerName',
  'buyerEmail',
  'buyerPhone',
  'buyerContact',
];

const redactPaths = SENSITIVE_KEYS.flatMap((key) => [key, `*.${key}`, `req.headers.${key}`]);

export function buildLogger(destination?: pino.DestinationStream): pino.Logger {
  const options: pino.LoggerOptions = {
    // Per-environment minimum level (NFR-225): env override, else
    // info in production / debug elsewhere.
    level: process.env.LOG_LEVEL ?? (process.env.NODE_ENV === 'production' ? 'info' : 'debug'),
    redact: { paths: redactPaths, censor: '[REDACTED]' },
    base: undefined,
    // Every log line carries the request traceId automatically (NFR-225).
    mixin: () => ({ traceId: currentTraceId() }),
  };
  return destination ? pino(options, destination) : pino(options);
}

export const logger = buildLogger();
