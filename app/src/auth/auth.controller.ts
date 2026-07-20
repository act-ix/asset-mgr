import { Controller, Get, HttpStatus, Param, Post, Req, Res } from '@nestjs/common';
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
  async login(@Param('idp') raw: string, @Req() req: Request, @Res() res: Response): Promise<void> {
    const idp = parseIdp(raw);
    try {
      const url = await this.oidc.startLogin(idp, req.session);
      await saveSession(req.session); // persist preAuth before leaving for the IdP
      res.redirect(url.href);
    } catch (err) {
      logger.warn({ err, idp }, 'login start failed');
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
    try {
      await this.oidc.handleCallback(
        idp,
        new URL(req.originalUrl, this.config.appOrigin),
        req.session,
      );
      res.redirect('/');
    } catch (err) {
      logger.warn({ err, idp }, 'login callback failed');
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
