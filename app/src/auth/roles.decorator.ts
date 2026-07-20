import { SetMetadata } from '@nestjs/common';

export const ROLES_KEY = 'roles';
export const PUBLIC_KEY = 'isPublic';

export type Role = 'VIEW_ONLY' | 'HR_ADMIN' | 'APP_ADMIN';
export const ALL_ROLES: readonly Role[] = ['VIEW_ONLY', 'HR_ADMIN', 'APP_ADMIN'];

/** Route authorization markers (FR-165/166). Every route must carry one of
 *  these; the P3-07 startup assertion fails the app otherwise. */
export const Roles = (...roles: Role[]): MethodDecorator & ClassDecorator =>
  SetMetadata(ROLES_KEY, roles);

/** Pre-authentication routes only (login, callback, health). */
export const Public = (): MethodDecorator & ClassDecorator => SetMetadata(PUBLIC_KEY, true);
