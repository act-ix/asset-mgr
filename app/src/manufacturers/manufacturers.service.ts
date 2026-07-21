import { HttpStatus, Injectable } from '@nestjs/common';
import { AuditService } from '../audit/audit.service';
import { AppProblem, PROBLEM_TYPES } from '../common/errors/problem';
import { PrismaService } from '../prisma/prisma.service';

export type AssetCategory = 'SMARTPHONE' | 'TABLET' | 'LAPTOP' | 'DESKTOP';

export interface ManufacturerDto {
  id: string;
  name: string;
  categories: string[];
  active: boolean;
  sortOrder: number;
}

interface ManufacturerRow {
  id: string;
  name: string;
  categories: string[];
  active: boolean;
  sort_order: number;
}

const toDto = (row: ManufacturerRow): ManufacturerDto => ({
  id: row.id,
  name: row.name,
  categories: row.categories,
  active: row.active,
  sortOrder: row.sort_order,
});

const isUniqueViolation = (err: unknown): boolean =>
  typeof err === 'object' &&
  err !== null &&
  (err as { code?: string }).code === '23505' &&
  (err as { constraint?: string }).constraint === 'manufacturers_name_key';

/**
 * Manufacturer list management (P4-02, FR-102, D§5.1). The seeded list is
 * the dropdown source for asset forms; App Admins manage it in System
 * Settings. Deactivation hides an entry from new-asset dropdowns while
 * existing assets keep their FK reference (no DELETE, ever).
 */
@Injectable()
export class ManufacturersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  /** Dropdown source (FR-102): active entries, optionally category-filtered,
   *  seed order preserved ('Other' sorts last via sort_order). */
  async listActive(category?: AssetCategory): Promise<ManufacturerDto[]> {
    const res = category
      ? await this.prisma.query(
          `SELECT id, name, categories, active, sort_order FROM manufacturers
           WHERE active AND $1 = ANY(categories) ORDER BY sort_order, name`,
          [category],
        )
      : await this.prisma.query(
          `SELECT id, name, categories, active, sort_order FROM manufacturers
           WHERE active ORDER BY sort_order, name`,
        );
    return (res.rows as ManufacturerRow[]).map(toDto);
  }

  /** Settings view: everything, including deactivated entries. */
  async listAll(): Promise<ManufacturerDto[]> {
    const res = await this.prisma.query(
      `SELECT id, name, categories, active, sort_order FROM manufacturers
       ORDER BY sort_order, name`,
    );
    return (res.rows as ManufacturerRow[]).map(toDto);
  }

  async create(input: {
    name: string;
    categories: AssetCategory[];
    sortOrder?: number;
  }): Promise<ManufacturerDto> {
    try {
      return await this.prisma.transaction(async (client) => {
        const res = await client.query(
          `INSERT INTO manufacturers (name, categories, sort_order)
           VALUES ($1, $2, $3) RETURNING id, name, categories, active, sort_order`,
          [input.name, input.categories, input.sortOrder ?? 0],
        );
        const dto = toDto(res.rows[0] as ManufacturerRow);
        await this.audit.record(client, {
          action: 'manufacturer.create',
          entityType: 'manufacturer',
          entityId: dto.id,
          after: dto,
        });
        return dto;
      });
    } catch (err) {
      if (isUniqueViolation(err)) {
        throw new AppProblem(
          PROBLEM_TYPES.MANUFACTURER_DUPLICATE_NAME,
          'Manufacturer already exists',
          HttpStatus.CONFLICT,
          'a manufacturer with this name already exists',
        );
      }
      throw err;
    }
  }

  /** Edit or (de)activate (FR-102). Deactivated entries stay referenced by
   *  existing assets — only new-asset dropdowns lose them. */
  async update(
    id: string,
    patch: {
      name?: string;
      categories?: AssetCategory[];
      sortOrder?: number;
      active?: boolean;
    },
  ): Promise<ManufacturerDto> {
    try {
      return await this.prisma.transaction(async (client) => {
        const beforeRes = await client.query(
          `SELECT id, name, categories, active, sort_order FROM manufacturers
           WHERE id = $1 FOR UPDATE`,
          [id],
        );
        if (beforeRes.rowCount === 0) {
          throw new AppProblem(
            PROBLEM_TYPES.NOT_FOUND,
            'Manufacturer not found',
            HttpStatus.NOT_FOUND,
          );
        }
        const before = toDto(beforeRes.rows[0] as ManufacturerRow);

        const afterRes = await client.query(
          `UPDATE manufacturers SET
             name = COALESCE($2, name),
             categories = COALESCE($3, categories),
             sort_order = COALESCE($4, sort_order),
             active = COALESCE($5, active),
             updated_at = NOW()
           WHERE id = $1 RETURNING id, name, categories, active, sort_order`,
          [
            id,
            patch.name ?? null,
            patch.categories ?? null,
            patch.sortOrder ?? null,
            patch.active ?? null,
          ],
        );
        const after = toDto(afterRes.rows[0] as ManufacturerRow);

        await this.audit.record(client, {
          action: 'manufacturer.update',
          entityType: 'manufacturer',
          entityId: id,
          before,
          after,
        });
        return after;
      });
    } catch (err) {
      if (isUniqueViolation(err)) {
        throw new AppProblem(
          PROBLEM_TYPES.MANUFACTURER_DUPLICATE_NAME,
          'Manufacturer already exists',
          HttpStatus.CONFLICT,
          'a manufacturer with this name already exists',
        );
      }
      throw err;
    }
  }
}
