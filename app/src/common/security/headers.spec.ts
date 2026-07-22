/**
 * D§14 header set (NFR-200/201): the exact CSP directives, HSTS, nosniff,
 * and Referrer-Policy, with the attachments bucket origin in connect-src
 * (P5-05). Runs the middleware against a stub req/res — no HTTP stack.
 */
import type { Request, Response } from 'express';
import { attachmentsBucketOrigin, securityHeaders } from './headers';

function runMiddleware(): Record<string, string> {
  const headers: Record<string, string> = {};
  const middleware = securityHeaders(
    attachmentsBucketOrigin('asset-mgr-dev-attachments-123', 'us-east-2'),
  );
  const res = {
    setHeader: (name: string, value: string) => {
      headers[name.toLowerCase()] = value;
      return res;
    },
    getHeader: (name: string) => headers[name.toLowerCase()],
    removeHeader: (name: string) => {
      delete headers[name.toLowerCase()];
      return res;
    },
  };
  middleware({ headers: {} } as Request, res as unknown as Response, () => undefined);
  return headers;
}

describe('securityHeaders (D§14)', () => {
  const headers = runMiddleware();
  const csp = headers['content-security-policy'];

  it('emits the explicit D§14 CSP with the bucket origin in connect-src', () => {
    expect(csp).toContain("default-src 'self'");
    expect(csp).toContain("script-src 'self'");
    expect(csp).toContain("style-src 'self'");
    expect(csp).toContain("img-src 'self' data: blob:");
    expect(csp).toContain(
      "connect-src 'self' https://asset-mgr-dev-attachments-123.s3.us-east-2.amazonaws.com",
    );
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).toContain("base-uri 'self'");
    expect(csp).toContain("form-action 'self'");
    // No unsafe-inline anywhere (D§14: Vite emits no inline scripts).
    expect(csp).not.toContain('unsafe-inline');
  });

  it('emits HSTS, nosniff, and Referrer-Policy per D§14', () => {
    expect(headers['strict-transport-security']).toBe('max-age=63072000; includeSubDomains');
    expect(headers['x-content-type-options']).toBe('nosniff');
    expect(headers['referrer-policy']).toBe('strict-origin-when-cross-origin');
  });
});
