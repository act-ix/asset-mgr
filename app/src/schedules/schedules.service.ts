import { HttpStatus, Injectable } from '@nestjs/common';
import type { PoolClient } from 'pg';
import { AuditService } from '../audit/audit.service';
import { AppProblem, PROBLEM_TYPES } from '../common/errors/problem';
import { PrismaService } from '../prisma/prisma.service';
import {
  AssignCategoryBody,
  BulkScheduleBody,
  BulkScheduleResult,
  CreateScheduleBody,
  ScheduleDto,
  UpdateScheduleBody,
} from './schedule-dtos';

interface ScheduleRow {
  id: string;
  name: string;
  description: string | null;
  method: string;
  useful_life_months: number;
  residual_type: 'FIXED_USD' | 'PERCENT';
  residual_value: string;
  archived: boolean;
  created_at: Date;
  updated_at: Date;
  usage_categories: string[] | null;
  usage_assets: string;
}

const SCHEDULE_SELECT = `
  SELECT s.id, s.name, s.description, s.method, s.useful_life_months,
         s.residual_type, s.residual_value::text AS residual_value, s.archived,
         s.created_at, s.updated_at,
         (SELECT array_agg(csa.category ORDER BY csa.category)
            FROM category_schedule_assignments csa
           WHERE csa.schedule_id = s.id) AS usage_categories,
         (SELECT COUNT(*) FROM assets a
           WHERE a.depreciation_schedule_id = s.id) AS usage_assets
  FROM depreciation_schedules s`;

const toDto = (row: ScheduleRow): ScheduleDto => ({
  id: row.id,
  name: row.name,
  description: row.description,
  method: row.method,
  usefulLifeMonths: row.useful_life_months,
  residualType: row.residual_type,
  residualValue: row.residual_value,
  archived: row.archived,
  usage: { categories: row.usage_categories ?? [], assetCount: Number(row.usage_assets) },
  createdAt: row.created_at.toISOString(),
  updatedAt: row.updated_at.toISOString(),
});

const isDuplicateName = (err: unknown): boolean =>
  typeof err === 'object' &&
  err !== null &&
  (err as { code?: string }).code === '23505' &&
  (err as { constraint?: string }).constraint === 'depreciation_schedules_name_key';

const notFound = (): AppProblem =>
  new AppProblem(PROBLEM_TYPES.NOT_FOUND, 'Schedule not found', HttpStatus.NOT_FOUND);

/**
 * Depreciation schedules as assignable valuation objects (P4-09, FR-112,
 * D§5.5/§6.2). Schedules parameterize the FR-111 formula only — they never
 * touch lifecycle completion or notification timing (DEC-07), and frozen
 * book values are never recomputed (FR-155). No hard DELETE: archive only,
 * and archive is blocked while any asset FK or category assignment exists
 * (FR-112 #6), backstopped by the FKs themselves.
 */
@Injectable()
export class SchedulesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async list(): Promise<ScheduleDto[]> {
    const res = await this.prisma.query(`${SCHEDULE_SELECT} ORDER BY s.archived, s.name`);
    return (res.rows as ScheduleRow[]).map(toDto);
  }

  async findById(id: string): Promise<ScheduleDto> {
    const res = await this.prisma.query(`${SCHEDULE_SELECT} WHERE s.id = $1`, [id]);
    if (res.rowCount === 0) throw notFound();
    return toDto(res.rows[0] as ScheduleRow);
  }

  async create(body: CreateScheduleBody): Promise<ScheduleDto> {
    try {
      return await this.prisma.transaction(async (client) => {
        const res = await client.query(
          `INSERT INTO depreciation_schedules
             (name, description, method, useful_life_months, residual_type, residual_value,
              created_by, updated_by)
           VALUES ($1,$2,'STRAIGHT_LINE',$3,$4,$5,$6,$6) RETURNING id`,
          [
            body.name,
            body.description ?? null,
            body.usefulLifeMonths,
            body.residualType,
            body.residualValue,
            this.actorId(),
          ],
        );
        const dto = await this.inTx(client, (res.rows[0] as { id: string }).id);
        await this.audit.record(client, {
          action: 'schedule.create',
          entityType: 'depreciation_schedule',
          entityId: dto.id,
          after: dto,
        });
        return dto;
      });
    } catch (err) {
      throw this.mapDuplicate(err);
    }
  }

  async update(id: string, patch: UpdateScheduleBody): Promise<ScheduleDto> {
    try {
      return await this.prisma.transaction(async (client) => {
        const lock = await client.query(
          `SELECT id FROM depreciation_schedules WHERE id = $1 FOR UPDATE`,
          [id],
        );
        if (lock.rowCount === 0) throw notFound();
        const before = await this.inTx(client, id);

        await client.query(
          `UPDATE depreciation_schedules SET
             name = COALESCE($2, name),
             description = CASE WHEN $3 THEN $4 ELSE description END,
             useful_life_months = COALESCE($5, useful_life_months),
             residual_type = COALESCE($6, residual_type),
             residual_value = COALESCE($7, residual_value),
             updated_by = $8, updated_at = NOW()
           WHERE id = $1`,
          [
            id,
            patch.name ?? null,
            patch.description !== undefined,
            patch.description ?? null,
            patch.usefulLifeMonths ?? null,
            patch.residualType ?? null,
            patch.residualValue ?? null,
            this.actorId(),
          ],
        );
        const after = await this.inTx(client, id);
        await this.audit.record(client, {
          action: 'schedule.update',
          entityType: 'depreciation_schedule',
          entityId: id,
          before,
          after,
        });
        return after;
      });
    } catch (err) {
      throw this.mapDuplicate(err);
    }
  }

  /** Archive (FR-112 #6): rejected while any asset or category references
   *  the schedule — assignments must be removed or migrated first. */
  async archive(id: string): Promise<ScheduleDto> {
    return this.prisma.transaction(async (client) => {
      const lock = await client.query(
        `SELECT archived FROM depreciation_schedules WHERE id = $1 FOR UPDATE`,
        [id],
      );
      if (lock.rowCount === 0) throw notFound();
      const before = await this.inTx(client, id);

      if (before.usage.categories.length > 0 || before.usage.assetCount > 0) {
        throw new AppProblem(
          PROBLEM_TYPES.SCHEDULE_IN_USE,
          'Schedule is still assigned',
          HttpStatus.CONFLICT,
          `remove or migrate its assignments first (${before.usage.assetCount} asset(s), ` +
            `categories: ${before.usage.categories.join(', ') || 'none'}) (FR-112 #6)`,
        );
      }

      await client.query(
        `UPDATE depreciation_schedules SET archived = true, updated_by = $2, updated_at = NOW()
         WHERE id = $1`,
        [id, this.actorId()],
      );
      const after = await this.inTx(client, id);
      await this.audit.record(client, {
        action: 'schedule.archive',
        entityType: 'depreciation_schedule',
        entityId: id,
        before,
        after,
      });
      return after;
    });
  }

  async getCategoryAssignment(category: string): Promise<{
    category: string;
    scheduleId: string;
    scheduleName: string;
    assignedAt: string;
  } | null> {
    const res = await this.prisma.query(
      `SELECT csa.category, csa.schedule_id, s.name, csa.assigned_at
       FROM category_schedule_assignments csa
       JOIN depreciation_schedules s ON s.id = csa.schedule_id
       WHERE csa.category = $1`,
      [category],
    );
    if (res.rowCount === 0) return null;
    const row = res.rows[0] as {
      category: string;
      schedule_id: string;
      name: string;
      assigned_at: Date;
    };
    return {
      category: row.category,
      scheduleId: row.schedule_id,
      scheduleName: row.name,
      assignedAt: row.assigned_at.toISOString(),
    };
  }

  /** One per category (FR-112 #2): PUT replaces any previous assignment. */
  async assignCategory(category: string, body: AssignCategoryBody): Promise<void> {
    await this.prisma.transaction(async (client) => {
      await this.requireActiveSchedule(client, body.scheduleId);
      const before = await client.query(
        `SELECT schedule_id FROM category_schedule_assignments WHERE category = $1`,
        [category],
      );
      await client.query(
        `INSERT INTO category_schedule_assignments (category, schedule_id, assigned_by)
         VALUES ($1, $2, $3)
         ON CONFLICT (category) DO UPDATE SET
           schedule_id = EXCLUDED.schedule_id,
           assigned_by = EXCLUDED.assigned_by,
           assigned_at = NOW()`,
        [category, body.scheduleId, this.actorId()],
      );
      await this.audit.record(client, {
        action: 'schedule.category_assign',
        entityType: 'category_schedule_assignment',
        before: {
          category,
          scheduleId: (before.rows[0] as { schedule_id: string })?.schedule_id ?? null,
        },
        after: { category, scheduleId: body.scheduleId },
      });
    });
  }

  /** Clear returns the category to global defaults (FR-180 #5). */
  async clearCategory(category: string): Promise<void> {
    await this.prisma.transaction(async (client) => {
      const res = await client.query(
        `DELETE FROM category_schedule_assignments WHERE category = $1 RETURNING schedule_id`,
        [category],
      );
      if (res.rowCount === 0) {
        throw new AppProblem(
          PROBLEM_TYPES.NOT_FOUND,
          'No schedule assigned to this category',
          HttpStatus.NOT_FOUND,
        );
      }
      await this.audit.record(client, {
        action: 'schedule.category_clear',
        entityType: 'category_schedule_assignment',
        before: { category, scheduleId: (res.rows[0] as { schedule_id: string }).schedule_id },
        after: { category, scheduleId: null },
      });
    });
  }

  /**
   * Transactional bulk apply/clear (FR-112 #2/#6, D§6.2): decommissioned
   * assets are skipped and reported per asset; one audit row carries the
   * counts. Unknown asset IDs are a validation error (nothing applied).
   */
  async bulkApply(body: BulkScheduleBody): Promise<BulkScheduleResult> {
    return this.prisma.transaction(async (client) => {
      if (body.scheduleId) await this.requireActiveSchedule(client, body.scheduleId);

      const found = await client.query(
        `SELECT id, status FROM assets WHERE id = ANY($1::uuid[]) FOR UPDATE`,
        [body.assetIds],
      );
      if (found.rowCount !== body.assetIds.length) {
        const known = new Set((found.rows as { id: string }[]).map((r) => r.id));
        throw new AppProblem(
          PROBLEM_TYPES.VALIDATION_FAILED,
          'Request validation failed',
          HttpStatus.BAD_REQUEST,
          'One or more fields failed validation.',
          body.assetIds
            .filter((id) => !known.has(id))
            .map((id) => ({ field: 'assetIds', message: `unknown asset ${id}` })),
        );
      }

      const statusById = new Map(
        (found.rows as { id: string; status: string }[]).map((r) => [r.id, r.status]),
      );
      const toApply = body.assetIds.filter((id) => statusById.get(id) !== 'DECOMMISSIONED');

      await client.query(
        `UPDATE assets SET depreciation_schedule_id = $2, updated_by = $3, updated_at = NOW()
         WHERE id = ANY($1::uuid[])`,
        [toApply, body.scheduleId, this.actorId()],
      );

      const results: BulkScheduleResult['results'] = body.assetIds.map((assetId) => ({
        assetId,
        outcome:
          statusById.get(assetId) === 'DECOMMISSIONED'
            ? ('SKIPPED_DECOMMISSIONED' as const)
            : ('APPLIED' as const),
      }));
      const result: BulkScheduleResult = {
        applied: toApply.length,
        skippedDecommissioned: body.assetIds.length - toApply.length,
        results,
      };

      // Single audit row with counts (FR-112 #6).
      await this.audit.record(client, {
        action: body.scheduleId ? 'asset.bulk_schedule_apply' : 'asset.bulk_schedule_clear',
        entityType: 'asset',
        after: {
          scheduleId: body.scheduleId,
          requested: body.assetIds.length,
          applied: result.applied,
          skippedDecommissioned: result.skippedDecommissioned,
        },
      });
      return result;
    });
  }

  /** New references may only target existing, non-archived schedules. */
  private async requireActiveSchedule(client: PoolClient, scheduleId: string): Promise<void> {
    const res = await client.query(`SELECT archived FROM depreciation_schedules WHERE id = $1`, [
      scheduleId,
    ]);
    if (res.rowCount === 0) {
      throw new AppProblem(
        PROBLEM_TYPES.VALIDATION_FAILED,
        'Request validation failed',
        HttpStatus.BAD_REQUEST,
        'One or more fields failed validation.',
        [{ field: 'scheduleId', message: 'unknown schedule' }],
      );
    }
    if ((res.rows[0] as { archived: boolean }).archived) {
      throw new AppProblem(
        PROBLEM_TYPES.SCHEDULE_ARCHIVED,
        'Schedule is archived',
        HttpStatus.CONFLICT,
        'archived schedules cannot receive new assignments (FR-112 #6)',
      );
    }
  }

  private async inTx(client: PoolClient, id: string): Promise<ScheduleDto> {
    const res = await client.query(`${SCHEDULE_SELECT} WHERE s.id = $1`, [id]);
    return toDto(res.rows[0] as ScheduleRow);
  }

  private actorId(): string {
    const actor = this.audit.currentActorId();
    if (!actor) {
      throw new AppProblem(PROBLEM_TYPES.UNAUTHORIZED, 'Not signed in', HttpStatus.UNAUTHORIZED);
    }
    return actor;
  }

  private mapDuplicate(err: unknown): unknown {
    if (isDuplicateName(err)) {
      return new AppProblem(
        PROBLEM_TYPES.SCHEDULE_DUPLICATE_NAME,
        'Schedule name already exists',
        HttpStatus.CONFLICT,
        'a depreciation schedule with this name already exists',
      );
    }
    return err;
  }
}
