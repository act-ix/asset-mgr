import { Body, Controller, Get, HttpStatus, Patch, Req, UsePipes } from '@nestjs/common';
import type { Request } from 'express';
import { z } from 'zod';
import { ALL_ROLES, Roles } from '../auth/roles.decorator';
import '../auth/session.types';
import { AppProblem, PROBLEM_TYPES } from '../common/errors/problem';
import { ZodValidationPipe } from '../common/validation/zod-validation.pipe';
import { UsersService } from './users.service';

/** Persisted user preferences (FR-176/177). Strict: unknown fields rejected. */
const preferencesSchema = z
  .object({
    theme: z.enum(['light', 'dark', 'system']).optional(),
    emailNotifications: z.boolean().optional(),
  })
  .strict()
  .refine((patch) => Object.keys(patch).length > 0, { message: 'empty preferences patch' });

type PreferencesPatch = z.infer<typeof preferencesSchema>;

export interface MeResponse {
  id: string;
  email: string;
  displayName: string;
  role: string;
  preferences: unknown;
}

/**
 * Current-user API (P3-09, FR-176/177). GET /me doubles as the session
 * keep-alive the 55-min idle warning calls (D§7.3): passing SessionGuard
 * refreshes the rolling window.
 */
@Roles(...ALL_ROLES)
@Controller('me')
export class MeController {
  constructor(private readonly users: UsersService) {}

  @Get()
  async me(@Req() req: Request): Promise<MeResponse> {
    const user = await this.users.findById(req.session.userId!);
    if (!user) {
      // Session references a deleted/unknown user — treat as signed out.
      throw new AppProblem(PROBLEM_TYPES.UNAUTHORIZED, 'Not signed in', HttpStatus.UNAUTHORIZED);
    }
    return {
      id: user.id,
      email: user.email,
      displayName: user.displayName,
      role: user.role,
      preferences: user.preferences,
    };
  }

  @Patch('preferences')
  @UsePipes(new ZodValidationPipe(preferencesSchema))
  async updatePreferences(
    @Req() req: Request,
    @Body() patch: PreferencesPatch,
  ): Promise<{ preferences: unknown }> {
    const preferences = await this.users.updatePreferences(req.session.userId!, patch);
    return { preferences };
  }
}
