import { Controller, Get, Query } from '@nestjs/common';
import { z } from 'zod';
import { Roles } from '../auth/roles.decorator';
import { ZodValidationPipe } from '../common/validation/zod-validation.pipe';
import { PrismaService } from '../prisma/prisma.service';

/**
 * Employees typeahead (P8-03, FR-172, D§6.2): active imported employees
 * only, searchable by name or email. Feeds the assignment control (P4-08);
 * inactive employees are excluded here *and* rejected server-side on
 * assignment (FR-105 checkAssignee) — the dropdown is UX, not authz.
 */
export const employeesQuerySchema = z
  .object({
    query: z.string().trim().max(200).optional(),
    limit: z.coerce.number().int().min(1).max(50).default(20),
  })
  .strict();
export type EmployeesQuery = z.infer<typeof employeesQuerySchema>;

export const employeeOptionSchema = z
  .object({
    id: z.uuid(),
    fullName: z.string(),
    primaryEmail: z.string(),
    orgUnitPath: z.string().nullable(),
  })
  .strict();
export const employeesResponseSchema = z.object({ items: z.array(employeeOptionSchema) }).strict();
export type EmployeesResponse = z.infer<typeof employeesResponseSchema>;

@Controller('employees')
export class EmployeesController {
  constructor(private readonly prisma: PrismaService) {}

  @Get()
  @Roles('HR_ADMIN', 'APP_ADMIN')
  async list(
    @Query(new ZodValidationPipe(employeesQuerySchema)) query: EmployeesQuery,
  ): Promise<EmployeesResponse> {
    const params: unknown[] = [];
    let where = `active = true`;
    if (query.query) {
      params.push(`%${query.query}%`);
      where += ` AND (full_name ILIKE $1 OR primary_email ILIKE $1)`;
    }
    params.push(query.limit);
    const res = await this.prisma.query(
      `SELECT id, full_name, primary_email, org_unit_path
       FROM workspace_employees
       WHERE ${where}
       ORDER BY full_name, primary_email
       LIMIT $${params.length}`,
      params,
    );
    return {
      items: (
        res.rows as {
          id: string;
          full_name: string;
          primary_email: string;
          org_unit_path: string | null;
        }[]
      ).map((r) => ({
        id: r.id,
        fullName: r.full_name,
        primaryEmail: r.primary_email,
        orgUnitPath: r.org_unit_path,
      })),
    };
  }
}
