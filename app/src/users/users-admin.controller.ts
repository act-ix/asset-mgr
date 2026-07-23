import { Body, Controller, Get, HttpStatus, Param, Patch } from '@nestjs/common';
import { z } from 'zod';
import { AuditService } from '../audit/audit.service';
import { Roles } from '../auth/roles.decorator';
import { AppProblem, PROBLEM_TYPES } from '../common/errors/problem';
import { ZodValidationPipe } from '../common/validation/zod-validation.pipe';
import { PrismaService } from '../prisma/prisma.service';

const ROLES = ['VIEW_ONLY', 'HR_ADMIN', 'APP_ADMIN'] as const;

export const userPatchSchema = z
  .object({
    role: z.enum(ROLES).optional(),
    active: z.boolean().optional(),
  })
  .strict()
  .refine((patch) => Object.keys(patch).length > 0, { message: 'empty patch' });
export type UserPatch = z.infer<typeof userPatchSchema>;

export const adminUserSchema = z
  .object({
    id: z.uuid(),
    email: z.string(),
    displayName: z.string(),
    idp: z.string(),
    role: z.enum(ROLES),
    active: z.boolean(),
    lastLoginAt: z.string().nullable(),
  })
  .strict();
export const usersResponseSchema = z.object({ items: z.array(adminUserSchema) }).strict();
export type AdminUser = z.infer<typeof adminUserSchema>;

interface UserRow {
  id: string;
  email: string;
  display_name: string;
  idp: string;
  role: (typeof ROLES)[number];
  active: boolean;
  last_login_at: Date | null;
}

const toDto = (r: UserRow): AdminUser => ({
  id: r.id,
  email: r.email,
  displayName: r.display_name,
  idp: r.idp,
  role: r.role,
  active: r.active,
  lastLoginAt: r.last_login_at?.toISOString() ?? null,
});

/**
 * User management (P8-05, FR-180 #4, FR-165): App Admin lists users,
 * assigns roles, and deactivates accounts. Deactivated users are rejected
 * at the OIDC callback (FR-161 path, covered by the auth unit tests) —
 * deactivation here is what that check reads. A change that would leave
 * zero active App Admins is rejected: the application would become
 * unadministrable (same rationale as the FR-180 #6 last-IdP rule).
 */
@Controller('users')
export class UsersAdminController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  @Get()
  @Roles('APP_ADMIN')
  async list(): Promise<{ items: AdminUser[] }> {
    const res = await this.prisma.query(
      `SELECT id, email, display_name, idp, role, active, last_login_at
       FROM users ORDER BY display_name, email`,
    );
    return { items: (res.rows as UserRow[]).map(toDto) };
  }

  @Patch(':id')
  @Roles('APP_ADMIN')
  async patch(
    @Param('id', new ZodValidationPipe(z.uuid())) id: string,
    @Body(new ZodValidationPipe(userPatchSchema)) body: UserPatch,
  ): Promise<AdminUser> {
    return this.prisma.transaction(async (client) => {
      const current = await client.query(
        `SELECT id, email, display_name, idp, role, active, last_login_at
         FROM users WHERE id = $1 FOR UPDATE`,
        [id],
      );
      if (current.rowCount === 0) {
        throw new AppProblem(PROBLEM_TYPES.NOT_FOUND, 'User not found', HttpStatus.NOT_FOUND);
      }
      const before = current.rows[0] as UserRow;
      const nextRole = body.role ?? before.role;
      const nextActive = body.active ?? before.active;

      // Guard: the change must not remove the last active App Admin.
      const losesAdmin =
        before.role === 'APP_ADMIN' && before.active && (nextRole !== 'APP_ADMIN' || !nextActive);
      if (losesAdmin) {
        const others = await client.query(
          `SELECT count(*)::int AS n FROM users
           WHERE role = 'APP_ADMIN' AND active = true AND id <> $1`,
          [id],
        );
        if ((others.rows[0] as { n: number }).n === 0) {
          throw new AppProblem(
            PROBLEM_TYPES.LAST_APP_ADMIN,
            'Cannot remove the last active App Admin',
            HttpStatus.CONFLICT,
            'assign another App Admin first',
          );
        }
      }

      const updated = await client.query(
        `UPDATE users SET role = $2, active = $3, updated_at = now()
         WHERE id = $1
         RETURNING id, email, display_name, idp, role, active, last_login_at`,
        [id, nextRole, nextActive],
      );
      await this.audit.record(client, {
        action: 'user.admin_update',
        entityType: 'user',
        entityId: id,
        before: { role: before.role, active: before.active },
        after: { role: nextRole, active: nextActive },
      });
      return toDto(updated.rows[0] as UserRow);
    });
  }
}
