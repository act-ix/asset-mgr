import { Controller, Get, Module } from '@nestjs/common';
import { DiscoveryModule } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import { Public, Roles } from './roles.decorator';
import { RouteAuthzAssertion } from './route-authz.assertion';

@Controller('decorated')
class DecoratedController {
  @Public()
  @Get('open')
  open(): string {
    return 'ok';
  }

  @Roles('APP_ADMIN')
  @Get('admin')
  admin(): string {
    return 'ok';
  }
}

@Roles('VIEW_ONLY', 'HR_ADMIN', 'APP_ADMIN')
@Controller('class-decorated')
class ClassDecoratedController {
  @Get()
  list(): string {
    return 'ok';
  }
}

@Controller('naked')
class UndecoratedController {
  @Get()
  oops(): string {
    return 'not ok';
  }
}

async function boot(controllers: unknown[]): Promise<void> {
  @Module({
    imports: [DiscoveryModule],
    controllers: controllers as never[],
    providers: [RouteAuthzAssertion],
  })
  class TestModule {}

  const moduleRef = await Test.createTestingModule({ imports: [TestModule] }).compile();
  const app = moduleRef.createNestApplication();
  try {
    await app.init();
  } finally {
    await app.close();
  }
}

describe('RouteAuthzAssertion (P3-07, FR-166)', () => {
  it('boots cleanly when every route carries @Roles or @Public (method or class level)', async () => {
    await expect(boot([DecoratedController, ClassDecoratedController])).resolves.toBeUndefined();
  });

  it('AC: an undecorated route fails application startup', async () => {
    await expect(boot([DecoratedController, UndecoratedController])).rejects.toThrow(
      /FR-166 violation.*UndecoratedController\.oops/,
    );
  });
});
