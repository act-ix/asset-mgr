import helmet from 'helmet';
import type { RequestHandler } from 'express';

/**
 * D§14 security headers (NFR-200/201), applied app-wide in main.ts. The CSP
 * is the explicit design-specified policy — no helmet defaults, no
 * `unsafe-inline` anywhere (Vite production builds emit no inline scripts,
 * and the frontend uses no inline styles). `connect-src` includes the
 * attachments bucket origin so the browser can PUT/GET presigned S3 URLs
 * directly (D§12, P5-05); everything else stays same-origin.
 */
export function attachmentsBucketOrigin(bucket: string, region: string): string {
  return `https://${bucket}.s3.${region}.amazonaws.com`;
}

export function securityHeaders(bucketOrigin: string): RequestHandler {
  return helmet({
    contentSecurityPolicy: {
      useDefaults: false,
      directives: {
        'default-src': ["'self'"],
        'script-src': ["'self'"],
        'style-src': ["'self'"],
        'img-src': ["'self'", 'data:', 'blob:'],
        'connect-src': ["'self'", bucketOrigin],
        'frame-ancestors': ["'none'"],
        'base-uri': ["'self'"],
        'form-action': ["'self'"],
      },
    },
    // D§14: max-age=63072000; includeSubDomains (no preload — not specified).
    strictTransportSecurity: { maxAge: 63_072_000, includeSubDomains: true, preload: false },
    referrerPolicy: { policy: 'strict-origin-when-cross-origin' },
    // X-Content-Type-Options: nosniff is a helmet default (on).
    // COEP would break presigned-S3 fetches; D§14 does not require it.
    crossOriginEmbedderPolicy: false,
  });
}
