import { Controller, Get, HttpStatus, Param, Post, Query, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import { AppProblem, PROBLEM_TYPES } from '../common/errors/problem';
import { logger } from '../common/logging/logger';
import { ConfigService } from '../config/config.service';
import { OidcService, saveSession } from './oidc.service';
import type { IdpName } from './idp-config.service';
import { Public, Roles, ALL_ROLES } from './roles.decorator';

function parseIdp(raw: string): IdpName {
  if (raw !== 'google' && raw !== 'microsoft') {
    throw new AppProblem(
      PROBLEM_TYPES.NOT_FOUND,
      'Unknown identity provider',
      HttpStatus.NOT_FOUND,
    );
  }
  return raw;
}

/** Only the stable slug tail ever reaches the URL — no tokens, no session
 *  IDs, no free-text detail (NFR-201, D§11.6). */
function errorSlug(err: unknown): string {
  return err instanceof AppProblem ? err.problemType.split('/')[1] : 'login-failed';
}

/** "Validate sign-in" popup result page (FR-180 #6, D§7.1): posts the
 *  outcome to the opener (settings page / setup wizard) and closes. Only
 *  static strings and catalog slugs are interpolated — never user input. */
function validateResultHtml(ok: boolean, slug?: string): string {
  const payload = JSON.stringify({ type: 'idp-validate', ok, error: slug ?? null });
  return `<!doctype html><html><body><p>${
    ok ? 'Sign-in validation succeeded.' : 'Sign-in validation failed.'
  } You can close this window.</p><script>
    if (window.opener) window.opener.postMessage(${payload}, window.location.origin);
    window.close();
  </script></body></html>`;
}

/** OIDC login endpoints (D§6, D§7.1). Browser navigations, so failures
 *  redirect to the login page with a catalog slug rather than problem JSON. */
@Controller('auth')
export class AuthController {
  constructor(
    private readonly oidc: OidcService,
    private readonly config: ConfigService,
  ) {}

  @Public()
  @Get('login/:idp')
  async login(
    @Param('idp') raw: string,
    @Query('validate') validate: string | undefined,
    @Req() req: Request,
    @Res() res: Response,
  ): Promise<void> {
    const idp = parseIdp(raw);
    const isValidate = validate === '1';
    try {
      const url = await this.oidc.startLogin(idp, req.session, isValidate);
      await saveSession(req.session); // persist preAuth before leaving for the IdP
      res.redirect(url.href);
    } catch (err) {
      logger.warn({ err, idp }, 'login start failed');
      if (isValidate) {
        res.type('html').send(validateResultHtml(false, errorSlug(err)));
        return;
      }
      res.redirect(`/login?error=${errorSlug(err)}`);
    }
  }

  @Public()
  @Get('callback/:idp')
  async callback(
    @Param('idp') raw: string,
    @Req() req: Request,
    @Res() res: Response,
  ): Promise<void> {
    const idp = parseIdp(raw);
    // Captured before handleCallback consumes the pre-auth slot, so failed
    // validation attempts also render the popup result page.
    const isValidate = req.session.preAuth?.validate === true;
    try {
      const outcome = await this.oidc.handleCallback(
        idp,
        new URL(req.originalUrl, this.config.appOrigin),
        req.session,
      );
      if (outcome === 'validate') {
        res.type('html').send(validateResultHtml(true));
        return;
      }
      res.redirect('/');
    } catch (err) {
      logger.warn({ err, idp }, 'login callback failed');
      if (isValidate) {
        res.type('html').send(validateResultHtml(false, errorSlug(err)));
        return;
      }
      res.redirect(`/login?error=${errorSlug(err)}`);
    }
  }

  @Roles(...ALL_ROLES)
  @Post('logout')
  async logout(@Req() req: Request, @Res() res: Response): Promise<void> {
    await new Promise<void>((resolve, reject) =>
      req.session.destroy((err) => (err ? reject(err as Error) : resolve())),
    );
    res.clearCookie('sid', { path: '/' });
    res.status(HttpStatus.NO_CONTENT).send();
  }
}
