import { HttpStatus, Injectable } from '@nestjs/common';
import type { PoolClient } from 'pg';
import { AuditService } from '../audit/audit.service';
import { AppProblem, FieldError, PROBLEM_TYPES } from '../common/errors/problem';
import { PrismaService } from '../prisma/prisma.service';
import {
  AssetDetail,
  AssetListResponse,
  CreateAssetBody,
  ListAssetsQuery,
  UpdateAssetBody,
} from './asset-dtos';
import {
  depreciationSql,
  effectiveScheduleJoinSql,
  lifecycleEndSql,
  monthsElapsedSql,
} from '../depreciation/depreciation-sql';
import { SPEC_SCHEMAS, SpecCategory } from './spec-schemas';

/** Render the identity sequence as the human-readable tag (FR-101). */
const toAssetTag = (seq: string | number | bigint): string => `AST-${String(seq).padStart(6, '0')}`;

const validationProblem = (errors: FieldError[]): AppProblem =>
  new AppProblem(
    PROBLEM_TYPES.VALIDATION_FAILED,
    'Request validation failed',
    HttpStatus.BAD_REQUEST,
    'One or more fields failed validation.',
    errors,
  );

const invalidTransition = (detail: string): AppProblem =>
  new AppProblem(
    PROBLEM_TYPES.ASSET_INVALID_TRANSITION,
    'Invalid status transition',
    HttpStatus.CONFLICT,
    detail,
  );

const isSerialConflict = (err: unknown): boolean =>
  typeof err === 'object' &&
  err !== null &&
  (err as { code?: string }).code === '23505' &&
  (err as { constraint?: string }).constraint === 'assets_serial_number_key';

interface AssetRow {
  id: string;
  asset_tag_seq: string;
  category: SpecCategory;
  manufacturer_id: string;
  manufacturer_name: string;
  manufacturer_other: string | null;
  model: string;
  model_number: string | null;
  serial_number: string;
  physical_asset_tag: string | null;
  assigned_to: string | null;
  assignee_name: string | null;
  assignee_email: string | null;
  status: string;
  current_condition: string;
  notes: string | null;
  specs: Record<string, unknown>;
  created_at: Date;
  updated_at: Date;
  price: string | null;
  purchase_date: string | null;
  vendor: string | null;
  po_invoice_number: string | null;
  payment_method: string | null;
  condition_at_purchase: string | null;
  warranty_type: string | null;
  warranty_start: string | null;
  warranty_end: string | null;
  provider_contact: string | null;
  terms_notes: string | null;
  depreciation_schedule_id: string | null;
  months_elapsed: number | null;
  current_value: string | null;
  lifecycle_end: string | null;
  eff_life_months: number;
  eff_schedule_name: string;
  eff_schedule_source: 'ASSET' | 'CATEGORY' | 'GLOBAL';
}

// Global valuation fallbacks (FR-180 #5, DEC-01/02): read live from
// app_settings inside the query — never hard-coded (the literal defaults
// below only cover a missing seed row).
const GLOBAL_LIFE_SQL = `COALESCE((SELECT (value #>> '{}')::int FROM app_settings
  WHERE key = 'lifecycle_months'), 36)`;
const GLOBAL_RESIDUAL_SQL = `COALESCE((SELECT (value #>> '{}')::numeric FROM app_settings
  WHERE key = 'residual_value'), 0)`;

const DEPRECIATION_REFS = {
  price: 'p.price',
  residualUsd: 'eff.residual_usd',
  lifeMonths: 'eff.life_months',
  computeDate: 'CURRENT_DATE',
  purchaseDate: 'p.purchase_date',
};

const DETAIL_SELECT = `
  SELECT a.id, a.asset_tag_seq, a.category, a.manufacturer_id, m.name AS manufacturer_name,
         a.manufacturer_other, a.model, a.model_number, a.serial_number, a.physical_asset_tag,
         a.assigned_to, e.full_name AS assignee_name, e.primary_email AS assignee_email,
         a.status, a.current_condition, a.notes, a.specs, a.created_at, a.updated_at,
         a.depreciation_schedule_id,
         p.price::text AS price, p.purchase_date::text AS purchase_date, p.vendor,
         p.po_invoice_number, p.payment_method, p.condition_at_purchase,
         w.warranty_type, w.start_date::text AS warranty_start, w.end_date::text AS warranty_end,
         w.provider_contact, w.terms_notes,
         ${monthsElapsedSql({ computeDate: 'CURRENT_DATE', purchaseDate: 'p.purchase_date' })}::int
           AS months_elapsed,
         ROUND(${depreciationSql(DEPRECIATION_REFS)}, 2)::text AS current_value,
         ${lifecycleEndSql({ purchaseDate: 'p.purchase_date', lifecycleMonths: GLOBAL_LIFE_SQL })}::text
           AS lifecycle_end,
         eff.life_months AS eff_life_months,
         eff.schedule_name AS eff_schedule_name,
         eff.schedule_source AS eff_schedule_source
  FROM assets a
  JOIN manufacturers m ON m.id = a.manufacturer_id
  LEFT JOIN workspace_employees e ON e.id = a.assigned_to
  LEFT JOIN purchases p ON p.asset_id = a.id
  LEFT JOIN warranties w ON w.asset_id = a.id
  ${effectiveScheduleJoinSql({
    scheduleFk: 'a.depreciation_schedule_id',
    category: 'a.category',
    price: 'p.price',
    globalLifeMonths: GLOBAL_LIFE_SQL,
    globalResidual: GLOBAL_RESIDUAL_SQL,
  })}`;

function toDetail(row: AssetRow): AssetDetail {
  return {
    id: row.id,
    assetTag: toAssetTag(row.asset_tag_seq),
    category: row.category,
    manufacturer: { id: row.manufacturer_id, name: row.manufacturer_name },
    manufacturerOther: row.manufacturer_other,
    model: row.model,
    modelNumber: row.model_number,
    serialNumber: row.serial_number,
    physicalAssetTag: row.physical_asset_tag,
    status: row.status as AssetDetail['status'],
    currentCondition: row.current_condition as AssetDetail['currentCondition'],
    notes: row.notes,
    specs: row.specs,
    assignedTo: row.assigned_to
      ? { id: row.assigned_to, fullName: row.assignee_name!, primaryEmail: row.assignee_email! }
      : null,
    purchase: row.purchase_date
      ? {
          price: row.price!,
          purchaseDate: row.purchase_date,
          vendor: row.vendor!,
          poInvoiceNumber: row.po_invoice_number,
          paymentMethod: row.payment_method,
          conditionAtPurchase: row.condition_at_purchase!,
        }
      : null,
    warranty: row.warranty_type
      ? {
          warrantyType: row.warranty_type as NonNullable<AssetDetail['warranty']>['warrantyType'],
          startDate: row.warranty_start,
          endDate: row.warranty_end,
          providerContact: row.provider_contact,
          termsNotes: row.terms_notes,
        }
      : null,
    depreciationScheduleId: row.depreciation_schedule_id,
    computed: {
      monthsElapsed: row.months_elapsed,
      lifecycleEndDate: row.lifecycle_end,
      currentValue: row.current_value,
      schedule: {
        name: row.eff_schedule_name,
        source: row.eff_schedule_source,
        lifeMonths: row.eff_life_months,
      },
    },
    createdAt: row.created_at.toISOString(),
    updatedAt: row.updated_at.toISOString(),
  };
}

/** Escape LIKE wildcards in user input before parameterized ILIKE. */
const escapeLike = (s: string): string => s.replace(/[\\%_]/g, (c) => `\\${c}`);

const SORT_COLUMNS: Record<string, string> = {
  assetTag: 'a.asset_tag_seq',
  model: 'a.model',
  category: 'a.category',
  status: 'a.status',
  purchaseDate: 'p.purchase_date',
  createdAt: 'a.created_at',
};

/**
 * Asset CRUD (P4-04, FR-100–111, D§5.1/§5.4/§6.1). No DELETE, ever — assets
 * leave service through the decommission workflow (FR-150). All writes are
 * single transactions covering asset + purchase + warranty + audit row
 * (NFR-206); FR-105 status/assignment invariants live here in the service,
 * backstopped by the DB CHECK (D§5.4).
 */
@Injectable()
export class AssetsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async list(query: ListAssetsQuery): Promise<AssetListResponse> {
    const where: string[] = [];
    const params: unknown[] = [];
    const add = (clause: string, value: unknown): void => {
      params.push(value);
      where.push(clause.replace('?', `$${params.length}`));
    };

    if (query.category) add('a.category = ?', query.category);
    if (query.status) add('a.status = ?', query.status);
    if (query.manufacturerId) add('a.manufacturer_id = ?', query.manufacturerId);
    if (query.assignedTo) add('a.assigned_to = ?', query.assignedTo);
    if (query.purchasedAfter) add('p.purchase_date >= ?', query.purchasedAfter);
    if (query.purchasedBefore) add('p.purchase_date <= ?', query.purchasedBefore);
    if (query.search) {
      params.push(`%${escapeLike(query.search)}%`);
      const n = `$${params.length}`;
      where.push(
        `(a.serial_number ILIKE ${n} OR a.model ILIKE ${n} OR a.physical_asset_tag ILIKE ${n})`,
      );
    }

    const [column, direction] = query.sort.split(':');
    const orderBy = `${SORT_COLUMNS[column]} ${direction === 'desc' ? 'DESC' : 'ASC'}, a.id`;
    const offset = (query.page - 1) * query.pageSize;
    params.push(query.pageSize, offset);

    const res = await this.prisma.query(
      `SELECT a.id, a.asset_tag_seq, a.category, a.manufacturer_id, m.name AS manufacturer_name,
              a.manufacturer_other, a.model, a.serial_number, a.status, a.current_condition,
              a.assigned_to, e.full_name AS assignee_name, e.primary_email AS assignee_email,
              a.created_at, a.updated_at,
              p.purchase_date::text AS purchase_date, p.price::text AS price,
              w.warranty_type, w.end_date::text AS warranty_end,
              ${lifecycleEndSql({ purchaseDate: 'p.purchase_date', lifecycleMonths: GLOBAL_LIFE_SQL })}::text
                AS lifecycle_end,
              COUNT(*) OVER() AS total_items
       FROM assets a
       JOIN manufacturers m ON m.id = a.manufacturer_id
       LEFT JOIN workspace_employees e ON e.id = a.assigned_to
       LEFT JOIN purchases p ON p.asset_id = a.id
       LEFT JOIN warranties w ON w.asset_id = a.id
       ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
       ORDER BY ${orderBy}
       LIMIT $${params.length - 1} OFFSET $${params.length}`,
      params,
    );

    type ListRow = AssetRow & { total_items: string };
    const rows = res.rows as ListRow[];
    return {
      items: rows.map((row) => ({
        id: row.id,
        assetTag: toAssetTag(row.asset_tag_seq),
        category: row.category,
        manufacturer: { id: row.manufacturer_id, name: row.manufacturer_name },
        manufacturerOther: row.manufacturer_other,
        model: row.model,
        serialNumber: row.serial_number,
        status: row.status as AssetDetail['status'],
        currentCondition: row.current_condition as AssetDetail['currentCondition'],
        assignedTo: row.assigned_to
          ? {
              id: row.assigned_to,
              fullName: row.assignee_name!,
              primaryEmail: row.assignee_email!,
            }
          : null,
        purchaseDate: row.purchase_date,
        price: row.price,
        warrantyType: (row.warranty_type ?? null) as AssetDetail['status'] extends never
          ? never
          : NonNullable<AssetDetail['warranty']>['warrantyType'] | null,
        warrantyEndDate: row.warranty_end,
        lifecycleEndDate: row.lifecycle_end,
        createdAt: row.created_at.toISOString(),
        updatedAt: row.updated_at.toISOString(),
      })),
      page: query.page,
      pageSize: query.pageSize,
      totalItems: rows.length ? Number(rows[0].total_items) : 0,
    };
  }

  async findById(id: string): Promise<AssetDetail> {
    const res = await this.prisma.query(`${DETAIL_SELECT} WHERE a.id = $1`, [id]);
    if (res.rowCount === 0) {
      throw new AppProblem(PROBLEM_TYPES.NOT_FOUND, 'Asset not found', HttpStatus.NOT_FOUND);
    }
    return toDetail(res.rows[0] as AssetRow);
  }

  /** Manufacturer rules (FR-101/102): must exist; must be active and carry
   *  the category for new references; 'Other' requires the free-text name. */
  private async checkManufacturer(
    client: PoolClient,
    manufacturerId: string,
    category: string,
    manufacturerOther: string | null | undefined,
  ): Promise<{ manufacturerOther: string | null }> {
    const res = await client.query(
      `SELECT name, categories, active FROM manufacturers WHERE id = $1`,
      [manufacturerId],
    );
    if (res.rowCount === 0) {
      throw validationProblem([{ field: 'manufacturerId', message: 'unknown manufacturer' }]);
    }
    const m = res.rows[0] as { name: string; categories: string[]; active: boolean };
    if (!m.active) {
      throw validationProblem([
        { field: 'manufacturerId', message: 'manufacturer is deactivated (FR-102)' },
      ]);
    }
    if (!m.categories.includes(category)) {
      throw validationProblem([
        { field: 'manufacturerId', message: `manufacturer does not offer ${category} devices` },
      ]);
    }
    if (m.name === 'Other') {
      if (!manufacturerOther) {
        throw validationProblem([
          {
            field: 'manufacturerOther',
            message: 'required when the manufacturer is Other (FR-101)',
          },
        ]);
      }
      return { manufacturerOther };
    }
    return { manufacturerOther: null }; // free-text only meaningful with 'Other'
  }

  private async checkSchedule(client: PoolClient, scheduleId: string): Promise<void> {
    const res = await client.query(`SELECT archived FROM depreciation_schedules WHERE id = $1`, [
      scheduleId,
    ]);
    if (res.rowCount === 0) {
      throw validationProblem([
        { field: 'depreciationScheduleId', message: 'unknown depreciation schedule' },
      ]);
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

  private async checkAssignee(client: PoolClient, employeeId: string): Promise<void> {
    const res = await client.query(`SELECT active FROM workspace_employees WHERE id = $1`, [
      employeeId,
    ]);
    if (res.rowCount === 0 || !(res.rows[0] as { active: boolean }).active) {
      throw validationProblem([
        { field: 'assignedTo', message: 'assignee must be an active imported employee (FR-172)' },
      ]);
    }
  }

  /** Warranty write helper: FR-110 start-date default + end ≥ start. */
  private warrantyDates(
    warranty: CreateAssetBody['warranty'],
    purchaseDate: string | null,
  ): { start: string | null; end: string | null } {
    if (warranty.warrantyType === 'NONE') return { start: null, end: null };
    const start = warranty.startDate ?? purchaseDate;
    if (!start) {
      throw validationProblem([
        { field: 'warranty.startDate', message: 'required when no purchase date exists' },
      ]);
    }
    if (warranty.endDate < start) {
      throw validationProblem([
        { field: 'warranty.endDate', message: 'must be on or after the start date (FR-110)' },
      ]);
    }
    return { start, end: warranty.endDate };
  }

  async create(body: CreateAssetBody): Promise<AssetDetail> {
    try {
      return await this.prisma.transaction(async (client) => {
        const { manufacturerOther } = await this.checkManufacturer(
          client,
          body.manufacturerId,
          body.category,
          body.manufacturerOther,
        );
        if (body.assignedTo) await this.checkAssignee(client, body.assignedTo);

        // FR-105: born-consistent status (zod already rejected bad combos).
        const status = body.status ?? (body.assignedTo ? 'ASSIGNED' : 'IN_STOCK');

        const inserted = await client.query(
          `INSERT INTO assets (category, manufacturer_id, manufacturer_other, model,
             model_number, serial_number, physical_asset_tag, assigned_to, status,
             current_condition, notes, specs, created_by, updated_by)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$13) RETURNING id`,
          [
            body.category,
            body.manufacturerId,
            manufacturerOther,
            body.model,
            body.modelNumber ?? null,
            body.serialNumber,
            body.physicalAssetTag ?? null,
            body.assignedTo ?? null,
            status,
            body.currentCondition,
            body.notes ?? null,
            JSON.stringify(body.specs),
            this.actorId(),
          ],
        );
        const assetId = (inserted.rows[0] as { id: string }).id;

        await client.query(
          `INSERT INTO purchases (asset_id, price, purchase_date, vendor, po_invoice_number,
             payment_method, condition_at_purchase)
           VALUES ($1,$2,$3,$4,$5,$6,$7)`,
          [
            assetId,
            body.purchase.price,
            body.purchase.purchaseDate,
            body.purchase.vendor,
            body.purchase.poInvoiceNumber ?? null,
            body.purchase.paymentMethod ?? null,
            body.purchase.conditionAtPurchase,
          ],
        );

        const dates = this.warrantyDates(body.warranty, body.purchase.purchaseDate);
        await client.query(
          `INSERT INTO warranties (asset_id, warranty_type, start_date, end_date,
             provider_contact, terms_notes)
           VALUES ($1,$2,$3,$4,$5,$6)`,
          [
            assetId,
            body.warranty.warrantyType,
            dates.start,
            dates.end,
            body.warranty.providerContact ?? null,
            body.warranty.termsNotes ?? null,
          ],
        );

        const detail = await this.detailInTx(client, assetId);
        await this.audit.record(client, {
          action: 'asset.create',
          entityType: 'asset',
          entityId: assetId,
          after: detail,
        });
        return detail;
      });
    } catch (err) {
      throw this.mapSerialConflict(err);
    }
  }

  async update(id: string, patch: UpdateAssetBody): Promise<AssetDetail> {
    try {
      return await this.prisma.transaction(async (client) => {
        const lockRes = await client.query(`SELECT id FROM assets WHERE id = $1 FOR UPDATE`, [id]);
        if (lockRes.rowCount === 0) {
          throw new AppProblem(PROBLEM_TYPES.NOT_FOUND, 'Asset not found', HttpStatus.NOT_FOUND);
        }
        const before = await this.detailInTx(client, id);

        // Decommissioned assets are read-only here (D§5.4/D§8): assignment
        // attempts are the FR-105 409; anything else is the 403 read-only
        // rule. App Admin corrections use PATCH /decommissions/{id} (P8-02).
        if (before.status === 'DECOMMISSIONED') {
          if (patch.assignedTo) {
            throw invalidTransition('cannot assign a decommissioned asset (FR-105)');
          }
          throw new AppProblem(
            PROBLEM_TYPES.DECOMMISSION_READ_ONLY,
            'Decommissioned assets are read-only',
            HttpStatus.FORBIDDEN,
            'corrections go through the decommission record (FR-154)',
          );
        }

        const category = patch.category ?? before.category;
        // Specs submitted without a category change validate against the
        // stored category (the zod pipe cannot see it).
        if (patch.specs !== undefined && !patch.category) {
          const parsed = SPEC_SCHEMAS[category].safeParse(patch.specs);
          if (!parsed.success) {
            throw validationProblem(
              parsed.error.issues.map((i) => ({
                field: ['specs', ...i.path].join('.'),
                message: i.message,
              })),
            );
          }
        }

        const manufacturerId = patch.manufacturerId ?? before.manufacturer.id;
        const other = await this.checkManufacturerForUpdate(client, before, patch, category);

        if (patch.assignedTo) await this.checkAssignee(client, patch.assignedTo);
        // Single-asset schedule assignment (FR-112 #2, P4-09): new
        // references must target an existing, non-archived schedule.
        if (patch.depreciationScheduleId) {
          await this.checkSchedule(client, patch.depreciationScheduleId);
        }
        const { status, assignedTo } = this.resolveStatusAndAssignee(before, patch);

        await client.query(
          `UPDATE assets SET
             category = $2, manufacturer_id = $3, manufacturer_other = $4,
             model = COALESCE($5, model), model_number = $6, serial_number = COALESCE($7, serial_number),
             physical_asset_tag = $8, assigned_to = $9, status = $10,
             current_condition = COALESCE($11, current_condition), notes = $12,
             specs = COALESCE($13, specs), depreciation_schedule_id = $14,
             updated_by = $15, updated_at = NOW()
           WHERE id = $1`,
          [
            id,
            category,
            manufacturerId,
            other,
            patch.model ?? null,
            patch.modelNumber === undefined ? before.modelNumber : patch.modelNumber,
            patch.serialNumber ?? null,
            patch.physicalAssetTag === undefined ? before.physicalAssetTag : patch.physicalAssetTag,
            assignedTo,
            status,
            patch.currentCondition ?? null,
            patch.notes === undefined ? before.notes : patch.notes,
            patch.specs === undefined ? null : JSON.stringify(patch.specs),
            patch.depreciationScheduleId === undefined
              ? before.depreciationScheduleId
              : patch.depreciationScheduleId,
            this.actorId(),
          ],
        );

        if (patch.purchase) {
          await client.query(
            `UPDATE purchases SET
               price = COALESCE($2, price),
               purchase_date = COALESCE($3, purchase_date),
               vendor = COALESCE($4, vendor),
               po_invoice_number = CASE WHEN $5 THEN $6 ELSE po_invoice_number END,
               payment_method = CASE WHEN $7 THEN $8 ELSE payment_method END,
               condition_at_purchase = COALESCE($9, condition_at_purchase),
               updated_at = NOW()
             WHERE asset_id = $1`,
            [
              id,
              patch.purchase.price ?? null,
              patch.purchase.purchaseDate ?? null,
              patch.purchase.vendor ?? null,
              patch.purchase.poInvoiceNumber !== undefined,
              patch.purchase.poInvoiceNumber ?? null,
              patch.purchase.paymentMethod !== undefined,
              patch.purchase.paymentMethod ?? null,
              patch.purchase.conditionAtPurchase ?? null,
            ],
          );
        }

        if (patch.warranty) {
          const purchaseDate =
            patch.purchase?.purchaseDate ?? before.purchase?.purchaseDate ?? null;
          const dates = this.warrantyDates(patch.warranty, purchaseDate);
          await client.query(
            `UPDATE warranties SET warranty_type = $2, start_date = $3, end_date = $4,
               provider_contact = $5, terms_notes = $6, updated_at = NOW()
             WHERE asset_id = $1`,
            [
              id,
              patch.warranty.warrantyType,
              dates.start,
              dates.end,
              patch.warranty.providerContact ?? null,
              patch.warranty.termsNotes ?? null,
            ],
          );
        }

        const after = await this.detailInTx(client, id);
        await this.audit.record(client, {
          action: 'asset.update',
          entityType: 'asset',
          entityId: id,
          before,
          after,
        });
        return after;
      });
    } catch (err) {
      throw this.mapSerialConflict(err);
    }
  }

  /**
   * FR-105 state machine (D§5.4). Explicit statuses are honored only when
   * consistent with the final assignee; the two auto-transitions are:
   * assignee onto IN_STOCK → ASSIGNED, assignee cleared off ASSIGNED →
   * IN_STOCK. DECOMMISSIONED is unreachable here (zod excludes it).
   */
  private resolveStatusAndAssignee(
    before: AssetDetail,
    patch: UpdateAssetBody,
  ): { status: string; assignedTo: string | null } {
    const assignedTo =
      patch.assignedTo === undefined ? (before.assignedTo?.id ?? null) : patch.assignedTo;
    let status = patch.status ?? before.status;

    if (assignedTo) {
      if (status === 'IN_STOCK') {
        if (patch.status === 'IN_STOCK') {
          throw invalidTransition('an asset with an assignee cannot be In Stock (FR-105)');
        }
        status = 'ASSIGNED'; // auto-transition (FR-105)
      }
    } else {
      if (status === 'ASSIGNED') {
        if (patch.status === 'ASSIGNED') {
          throw invalidTransition('Assigned status requires an assignee (FR-105)');
        }
        status = 'IN_STOCK'; // auto-transition (FR-105)
      }
    }
    return { status, assignedTo };
  }

  private async checkManufacturerForUpdate(
    client: PoolClient,
    before: AssetDetail,
    patch: UpdateAssetBody,
    category: string,
  ): Promise<string | null> {
    const manufacturerChanged =
      patch.manufacturerId !== undefined && patch.manufacturerId !== before.manufacturer.id;
    const categoryChanged = patch.category !== undefined && patch.category !== before.category;

    if (manufacturerChanged || categoryChanged) {
      // New reference: full FR-102 rules (active, category-tagged).
      const { manufacturerOther } = await this.checkManufacturer(
        client,
        patch.manufacturerId ?? before.manufacturer.id,
        category,
        patch.manufacturerOther === undefined ? before.manufacturerOther : patch.manufacturerOther,
      );
      return manufacturerOther;
    }
    // Unchanged manufacturer (possibly deactivated since — retained per
    // FR-102): only the Other free-text rule applies.
    if (before.manufacturer.name === 'Other') {
      const other =
        patch.manufacturerOther === undefined ? before.manufacturerOther : patch.manufacturerOther;
      if (!other) {
        throw validationProblem([
          {
            field: 'manufacturerOther',
            message: 'required when the manufacturer is Other (FR-101)',
          },
        ]);
      }
      return other;
    }
    return null;
  }

  private async detailInTx(client: PoolClient, id: string): Promise<AssetDetail> {
    const res = await client.query(`${DETAIL_SELECT} WHERE a.id = $1`, [id]);
    return toDetail(res.rows[0] as AssetRow);
  }

  private actorId(): string {
    // The audit interceptor's ALS context carries the session user (P3-08);
    // created_by/updated_by use the same source so they can never disagree.
    const actor = this.audit.currentActorId();
    if (!actor) {
      throw new AppProblem(PROBLEM_TYPES.UNAUTHORIZED, 'Not signed in', HttpStatus.UNAUTHORIZED);
    }
    return actor;
  }

  private mapSerialConflict(err: unknown): unknown {
    if (isSerialConflict(err)) {
      return new AppProblem(
        PROBLEM_TYPES.ASSET_DUPLICATE_SERIAL,
        'Serial number already exists',
        HttpStatus.CONFLICT,
        'an asset with this serial number already exists (FR-101)',
      );
    }
    return err;
  }
}
