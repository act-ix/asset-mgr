import { Injectable } from '@nestjs/common';
import { Client as PgClient } from 'pg';
import { logger } from '../common/logging/logger';
import type { AiProvider, ProbeResult, PutDatabase, PutLogging } from './settings-dtos';

/**
 * "Test connection" probes (P8-04, D§13, FR-182 #3). Every probe returns a
 * clean { ok, message } — never a raw error, stack, or any credential
 * material (NFR-215/225 #6). Probes carry no application data (NFR-207):
 * the AI probes are a bare authenticated request; the SMB/S3 probes write
 * and remove a constant marker file.
 */

const PROBE_TIMEOUT_MS = 8_000;

/** Normalize any thrown error to a short, secret-free message. */
function messageOf(err: unknown): string {
  if (err instanceof Error) {
    const code = (err as NodeJS.ErrnoException).code;
    if (code === 'ENOTFOUND' || code === 'EAI_AGAIN') return 'host not found';
    if (code === 'ECONNREFUSED') return 'connection refused';
    if (code === 'ETIMEDOUT' || err.name === 'TimeoutError' || err.name === 'AbortError')
      return 'connection timed out';
    if (code === 'EHOSTUNREACH' || code === 'ENETUNREACH') return 'host unreachable';
    // Error classes/names are safe; messages may embed connection details.
    return code ?? err.name;
  }
  return 'unknown error';
}

const withTimeout = async <T>(work: Promise<T>, ms = PROBE_TIMEOUT_MS): Promise<T> => {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error('probe timed out', { cause: 'timeout' })), ms);
    timer.unref();
  });
  try {
    return await Promise.race([work, timeout]);
  } finally {
    clearTimeout(timer);
  }
};

@Injectable()
export class ConnectionProbes {
  /** Minimal authenticated request per provider (D§13: OpenAI GET /v1/models,
   *  Anthropic 1-token message, Gemini GET models). */
  async ai(provider: AiProvider, apiKey: string): Promise<ProbeResult> {
    const request: { url: string; init: RequestInit } =
      provider === 'openai'
        ? {
            url: 'https://api.openai.com/v1/models',
            init: { headers: { authorization: `Bearer ${apiKey}` } },
          }
        : provider === 'anthropic'
          ? {
              url: 'https://api.anthropic.com/v1/messages',
              init: {
                method: 'POST',
                headers: {
                  'x-api-key': apiKey,
                  'anthropic-version': '2023-06-01',
                  'content-type': 'application/json',
                },
                body: JSON.stringify({
                  model: 'claude-3-5-haiku-latest',
                  max_tokens: 1,
                  messages: [{ role: 'user', content: 'ping' }],
                }),
              },
            }
          : {
              url: 'https://generativelanguage.googleapis.com/v1beta/models',
              init: { headers: { 'x-goog-api-key': apiKey } },
            };

    try {
      const res = await fetch(request.url, {
        ...request.init,
        signal: AbortSignal.timeout(PROBE_TIMEOUT_MS),
      });
      if (res.ok) return { ok: true, message: 'authenticated successfully' };
      if (res.status === 401 || res.status === 403)
        return { ok: false, message: 'the API key was rejected by the provider' };
      return { ok: false, message: `provider returned HTTP ${res.status}` };
    } catch (err) {
      return { ok: false, message: `could not reach provider: ${messageOf(err)}` };
    }
  }

  /** Throwaway connection with the candidate values (D§13), SELECT 1. */
  async database(cfg: PutDatabase, password: string | null): Promise<ProbeResult> {
    if (!password) return { ok: false, message: 'no password saved or provided' };
    const client = new PgClient({
      host: cfg.host,
      port: cfg.port,
      database: cfg.database,
      user: cfg.username,
      password,
      connectionTimeoutMillis: 5_000,
      ssl:
        cfg.sslMode === 'disable' ? false : { rejectUnauthorized: cfg.sslMode === 'verify-full' },
    });
    try {
      await withTimeout(client.connect());
      await client.query('SELECT 1');
      return { ok: true, message: 'connected successfully' };
    } catch (err) {
      // pg auth errors carry a SQLSTATE; 28P01 = invalid_password.
      const sqlState = (err as { code?: string }).code;
      if (sqlState === '28P01') return { ok: false, message: 'authentication failed' };
      if (sqlState === '3D000') return { ok: false, message: 'database does not exist' };
      return { ok: false, message: `could not connect: ${messageOf(err)}` };
    } finally {
      void client.end().catch(() => undefined);
    }
  }

  /** SMB write-probe (FR-182 #3): connect, write a marker file, remove it.
   *  An unreachable host must fail cleanly (P8-04 AC). */
  async smb(
    cfg: { host: string; share: string; basePath?: string; domain?: string; username: string },
    password: string | null,
  ): Promise<ProbeResult> {
    if (!password) return { ok: false, message: 'no password saved or provided' };
    const { default: SMB2 } = await import('@marsaud/smb2');
    const client = new SMB2({
      share: `\\\\${cfg.host}\\${cfg.share}`,
      domain: cfg.domain ?? 'WORKGROUP',
      username: cfg.username,
      password,
      autoCloseTimeout: 0,
    });
    const probePath = [cfg.basePath?.replace(/^[/\\]+|[/\\]+$/g, ''), 'asset-mgr-probe.txt']
      .filter(Boolean)
      .join('\\');
    const call = (fn: (cb: (err: Error | null) => void) => void): Promise<void> =>
      new Promise((resolve, reject) => fn((err) => (err ? reject(err) : resolve())));
    try {
      await withTimeout(call((cb) => client.writeFile(probePath, 'asset-mgr probe', cb)));
      await withTimeout(call((cb) => client.unlink(probePath, cb)));
      return { ok: true, message: 'wrote and removed a probe file successfully' };
    } catch (err) {
      return { ok: false, message: `SMB probe failed: ${messageOf(err)}` };
    } finally {
      try {
        client.disconnect();
      } catch {
        // already closed
      }
    }
  }

  /** S3 write-probe: put + delete a marker object with the configured
   *  credential source (FR-182 #2/#3). */
  async s3(
    cfg: NonNullable<PutLogging['s3']>,
    secretAccessKey: string | null,
  ): Promise<ProbeResult> {
    try {
      const { S3Client, PutObjectCommand, DeleteObjectCommand } =
        await import('@aws-sdk/client-s3');
      let credentials;
      if (cfg.credentialSource === 'ACCESS_KEYS') {
        if (!cfg.accessKeyId || !secretAccessKey)
          return { ok: false, message: 'access key ID and secret access key are required' };
        credentials = { accessKeyId: cfg.accessKeyId, secretAccessKey };
      } else if (cfg.credentialSource === 'ROLE_ARN') {
        if (!cfg.roleArn) return { ok: false, message: 'role ARN is required' };
        const { fromTemporaryCredentials } = await import('@aws-sdk/credential-providers');
        credentials = fromTemporaryCredentials({
          params: { RoleArn: cfg.roleArn, RoleSessionName: 'asset-mgr-logging-probe' },
        });
      }
      const client = new S3Client({ region: cfg.region, credentials });
      const key = `${cfg.prefix ? `${cfg.prefix.replace(/\/+$/, '')}/` : ''}asset-mgr-probe.txt`;
      await withTimeout(
        client.send(
          new PutObjectCommand({ Bucket: cfg.bucket, Key: key, Body: 'asset-mgr probe' }),
        ),
      );
      await withTimeout(client.send(new DeleteObjectCommand({ Bucket: cfg.bucket, Key: key })));
      return { ok: true, message: 'wrote and removed a probe object successfully' };
    } catch (err) {
      logger.warn({ event: 'logging_probe_failed', destination: 's3' }, 'S3 probe failed');
      return { ok: false, message: `S3 probe failed: ${messageOf(err)}` };
    }
  }
}
