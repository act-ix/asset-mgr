import { CanActivate, ExecutionContext, HttpStatus, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';
import { AppProblem, PROBLEM_TYPES } from '../common/errors/problem';
import { PUBLIC_KEY, Role, ROLES_KEY } from './roles.decorator';
import './session.types';

/**
 * Server-side RBAC, deny-by-default (P3-07, FR-165/166, D§8). Runs after
 * SessionGuard, so a session with a role is already established. A route
 * with neither @Roles nor @Public is denied outright — the startup
 * assertion (RouteAuthzAssertion) should have failed the boot first; this
 * is the runtime backstop.
 */
@Injectable()
export class RolesGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const isPublic = this.reflector.getAllAndOverride<boolean>(PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (isPublic) return true;

    const roles = this.reflector.getAllAndOverride<Role[] | undefined>(ROLES_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    const session = context.switchToHttp().getRequest<Request>().session;

    if (!roles || roles.length === 0 || !session.role || !roles.includes(session.role as Role)) {
      throw new AppProblem(
        PROBLEM_TYPES.FORBIDDEN,
        'Not allowed',
        HttpStatus.FORBIDDEN,
        'your role does not permit this action',
      );
    }
    return true;
  }
}
