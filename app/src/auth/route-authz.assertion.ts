import { Injectable, OnApplicationBootstrap } from '@nestjs/common';
import { PATH_METADATA, METHOD_METADATA } from '@nestjs/common/constants';
import { DiscoveryService, Reflector } from '@nestjs/core';
import type { Role } from './roles.decorator';
import { PUBLIC_KEY, ROLES_KEY } from './roles.decorator';

/**
 * FR-166 startup assertion (P3-07): every registered route handler must carry
 * @Roles(...) or @Public — on itself or its controller. Any undecorated
 * route fails application bootstrap, so an authz gap can never reach
 * runtime silently.
 */
@Injectable()
export class RouteAuthzAssertion implements OnApplicationBootstrap {
  constructor(
    private readonly discovery: DiscoveryService,
    private readonly reflector: Reflector,
  ) {}

  onApplicationBootstrap(): void {
    const offenders: string[] = [];

    for (const wrapper of this.discovery.getControllers()) {
      const instance: unknown = wrapper.instance;
      const metatype = wrapper.metatype;
      if (!instance || !metatype) continue;
      const prototype = Object.getPrototypeOf(instance) as Record<string, unknown>;

      for (const name of Object.getOwnPropertyNames(prototype)) {
        if (name === 'constructor') continue;
        const handler = prototype[name];
        if (typeof handler !== 'function') continue;
        const isRoute =
          Reflect.getMetadata(PATH_METADATA, handler) !== undefined &&
          Reflect.getMetadata(METHOD_METADATA, handler) !== undefined;
        if (!isRoute) continue;

        const isPublic = this.reflector.getAllAndOverride<boolean>(PUBLIC_KEY, [handler, metatype]);
        const roles = this.reflector.getAllAndOverride<Role[] | undefined>(ROLES_KEY, [
          handler,
          metatype,
        ]);
        if (!isPublic && (!roles || roles.length === 0)) {
          offenders.push(`${metatype.name}.${name}`);
        }
      }
    }

    if (offenders.length > 0) {
      throw new Error(
        `FR-166 violation — routes without @Roles(...) or @Public: ${offenders.join(', ')}`,
      );
    }
  }
}
