import { HttpStatus, Injectable } from '@nestjs/common';
import type { PoolClient } from 'pg';
import { AuditService } from '../audit/audit.service';
import { AppProblem, PROBLEM_TYPES } from '../common/errors/problem';
import { depreciationSql, effectiveScheduleJoinSql } from '../depreciation/depreciation-sql';
import { PrismaService } from '../prisma/prisma.service';
import { DecommissionDetail, DecommissionPatch, DecommissionRequest } from './decommission-dtos';

/**
 * Decommission workflow (P8-01, FR-150–156, D§5.3/§6.2/§8).
 *
 * One transaction per FR-150: validate the branch, compute the book value
 * with the shared D§5.3 expression **as of the entered event date** using
 * the effective schedule parameters and settings in effect right now, freeze
 * it on the record, set status DECOMMISSIONED, clear the assignee, and write
 * the audit row. Later settings/schedule changes never touch frozen values
 * (AC-12/AC-13); App Admin corrections that change the event date recompute
 * and re-freeze inside the same audited transaction (FR-154/155).
 */

const GLOBAL_LIFE_SQL = `COALESCE((SELECT (value #>> '{}')::int FROM app_settings
  WHERE key = 'lifecycle_months'), 36)`;
const GLOBAL_RESIDUAL_SQL = `COALESCE((SELECT (value #>> '{}')::numeric FROM app_settings
  WHERE key = 'residual_value'), 0)`;

const EFF_JOIN = effectiveScheduleJoinSql({
  scheduleFk: 'a.depreciation_schedule_id',
  category: 'a.category',
  price: 'p.price',
  globalLifeMonths: GLOBAL_LIFE_SQL,
  globalResidual: GLOBAL_RESIDUAL_SQL,
});

/** FR-155: the D§5.3 expression with compute_date = the event date ($2). */
const BOOK_VALUE_SQL = `
  SELECT ROUND(${depreciationSql({
    price: 'p.price',
    residualUsd: 'eff.residual_usd',
    lifeMonths: 'eff.life_months',
    computeDate: '$2::date',
    purchaseDate: 'p.purchase_date',
  })}, 2)::text AS book_value,
  p.purchase_date::text AS purchase_date
  FROM assets a
  JOIN purchases p ON p.asset_id = a.id
  ${EFF_JOIN}
  WHERE a.id = $1`;

/** The event whose date the FR-155 freeze is valued at, per branch. */
const EVENT_DATE_COLUMN = {
  SOLD: 'sale_date',
  DISPOSED: 'disposal_date',
  WRITTEN_OFF: 'writeoff_date',
} as const;

const DETAIL_SQL = `
  SELECT d.id, d.asset_id, 'AST-' || lpad(a.asset_tag_seq::text, 6, '0') AS asset_tag,
         a.category, a.model,
         d.decommission_type, d.decommission_date::text AS decommission_date,
         d.book_value_at_decommission::text AS book_value,
         d.condition_at_decommission,
         d.buyer_name, d.buyer_email, d.buyer_phone, d.buyer_address,
         d.sale_price::text AS sale_price, d.sale_date::text AS sale_date,
         d.sales_transaction_number, d.parts_included, d.parts_included_other,
         d.disposal_company, d.disposal_company_contact,
         d.disposal_cost::text AS disposal_cost, d.disposal_date::text AS disposal_date,
         d.data_destruction, d.destruction_certificate_received, d.disposal_invoice_number,
         d.writeoff_date::text AS writeoff_date, d.writeoff_circumstances,
         d.incident_report_ref, d.remote_wipe_performed,
         d.notes, d.archived, d.performed_by, d.created_at, d.updated_at
  FROM decommissions d
  JOIN assets a ON a.id = d.asset_id`;

interface DetailRow {
  id: string;
  asset_id: string;
  asset_tag: string;
  category: string;
  model: string;
  decommission_type: string;
  decommission_date: string;
  book_value: string;
  condition_at_decommission: string | null;
  buyer_name: string | null;
  buyer_email: string | null;
  buyer_phone: string | null;
  buyer_address: string | null;
  sale_price: string | null;
  sale_date: string | null;
  sales_transaction_number: string | null;
  parts_included: string[] | null;
  parts_included_other: string | null;
  disposal_company: string | null;
  disposal_company_contact: string | null;
  disposal_cost: string | null;
  disposal_date: string | null;
  data_destruction: string | null;
  destruction_certificate_received: boolean | null;
  disposal_invoice_number: string | null;
  writeoff_date: string | null;
  writeoff_circumstances: string | null;
  incident_report_ref: string | null;
  remote_wipe_performed: boolean | null;
  notes: string | null;
  archived: boolean;
  performed_by: string;
  created_at: Date;
  updated_at: Date;
}

function toDetail(row: DetailRow, redactBuyer: boolean): DecommissionDetail {
  const detail: DecommissionDetail = {
    id: row.id,
    assetId: row.asset_id,
    assetTag: row.asset_tag,
    category: row.category as DecommissionDetail['category'],
    model: row.model,
    decommissionType: row.decommission_type as DecommissionDetail['decommissionType'],
    decommissionDate: row.decommission_date,
    bookValueAtDecommission: row.book_value,
    conditionAtDecommission:
      row.condition_at_decommission as DecommissionDetail['conditionAtDecommission'],
    salePrice: row.sale_price,
    saleDate: row.sale_date,
    salesTransactionNumber: row.sales_transaction_number,
    partsIncluded: row.parts_included,
    partsIncludedOther: row.parts_included_other,
    disposalCompany: row.disposal_company,
    disposalCompanyContact: row.disposal_company_contact,
    disposalCost: row.disposal_cost,
    disposalDate: row.disposal_date,
    dataDestruction: row.data_destruction,
    destructionCertReceived: row.destruction_certificate_received,
    disposalInvoiceNumber: row.disposal_invoice_number,
    writeoffDate: row.writeoff_date,
    writeoffCircumstances: row.writeoff_circumstances,
    incidentReportRef: row.incident_report_ref,
    remoteWipePerformed: row.remote_wipe_performed,
    notes: row.notes,
    archived: row.archived,
    performedBy: row.performed_by,
    createdAt: row.created_at.toISOString(),
    updatedAt: row.updated_at.toISOString(),
  };
  // NFR-207 / D§14a: buyer contact is personal data — View Only responses
  // omit the fields entirely (never blanked, never left to the UI).
  if (!redactBuyer) {
    detail.buyerName = row.buyer_name;
    detail.buyerEmail = row.buyer_email;
    detail.buyerPhone = row.buyer_phone;
    detail.buyerAddress = row.buyer_address;
  }
  return detail;
}

function invalidState(detail: string): AppProblem {
  return new AppProblem(
    PROBLEM_TYPES.DECOMMISSION_INVALID_STATE,
    'Asset cannot be decommissioned this way',
    HttpStatus.CONFLICT,
    detail,
  );
}

function validationError(field: string, message: string): AppProblem {
  return new AppProblem(
    PROBLEM_TYPES.VALIDATION_FAILED,
    'Validation failed',
    HttpStatus.BAD_REQUEST,
    undefined,
    [{ field, message }],
  );
}

@Injectable()
export class DecommissionsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  /** POST /assets/{id}/decommission (FR-150–153/156). */
  async decommission(assetId: string, body: DecommissionRequest): Promise<DecommissionDetail> {
    return this.prisma.transaction(async (client) => {
      const assetRes = await client.query(
        `SELECT status, category FROM assets WHERE id = $1 FOR UPDATE`,
        [assetId],
      );
      if (assetRes.rowCount === 0) {
        throw new AppProblem(PROBLEM_TYPES.NOT_FOUND, 'Asset not found', HttpStatus.NOT_FOUND);
      }
      const { status } = assetRes.rows[0] as { status: string; category: string };

      if (status === 'DECOMMISSIONED') {
        throw invalidState('asset is already decommissioned');
      }
      // FR-156: write-off exists because Lost/Stolen assets have no sale or
      // disposal event — the branches are mutually exclusive by status.
      if (body.type === 'WRITTEN_OFF' && status !== 'LOST_STOLEN') {
        throw invalidState('write-off applies only to Lost/Stolen assets (FR-156)');
      }
      if (body.type !== 'WRITTEN_OFF' && status === 'LOST_STOLEN') {
        throw invalidState(
          'a Lost/Stolen asset has no sale or disposal event — use the write-off branch (FR-156)',
        );
      }

      const eventDate =
        body.type === 'SOLD'
          ? body.saleDate
          : body.type === 'DISPOSED'
            ? body.disposalDate
            : body.writeoffDate;
      const eventField =
        body.type === 'SOLD'
          ? 'saleDate'
          : body.type === 'DISPOSED'
            ? 'disposalDate'
            : 'writeoffDate';
      const bookValue = await this.freezeBookValue(client, assetId, eventDate, eventField);

      const insert = await client.query(
        `INSERT INTO decommissions (
           asset_id, decommission_type, decommission_date, book_value_at_decommission,
           condition_at_decommission,
           buyer_name, buyer_email, buyer_phone, buyer_address,
           sale_price, sale_date, sales_transaction_number, parts_included, parts_included_other,
           disposal_company, disposal_company_contact, disposal_cost, disposal_date,
           data_destruction, destruction_certificate_received, disposal_invoice_number,
           writeoff_date, writeoff_circumstances, incident_report_ref, remote_wipe_performed,
           notes, performed_by)
         VALUES ($1, $2, CURRENT_DATE, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13,
                 $14, $15, $16, $17, $18, $19, $20, $21, $22, $23, $24, $25, $26)
         RETURNING id`,
        [
          assetId,
          body.type,
          bookValue,
          'conditionAtDecommission' in body ? body.conditionAtDecommission : null,
          body.type === 'SOLD' ? body.buyerName : null,
          body.type === 'SOLD' ? (body.buyerEmail ?? null) : null,
          body.type === 'SOLD' ? (body.buyerPhone ?? null) : null,
          body.type === 'SOLD' ? (body.buyerAddress ?? null) : null,
          body.type === 'SOLD' ? body.salePrice : null,
          body.type === 'SOLD' ? body.saleDate : null,
          body.type === 'SOLD' ? (body.salesTransactionNumber ?? null) : null,
          body.type === 'SOLD' ? body.partsIncluded : null,
          body.type === 'SOLD' ? (body.partsIncludedOther ?? null) : null,
          body.type === 'DISPOSED' ? body.disposalCompany : null,
          body.type === 'DISPOSED' ? (body.disposalCompanyContact ?? null) : null,
          body.type === 'DISPOSED' ? body.disposalCost : null,
          body.type === 'DISPOSED' ? body.disposalDate : null,
          body.type === 'DISPOSED' ? body.dataDestruction : null,
          body.type === 'DISPOSED' ? body.destructionCertReceived : null,
          body.type === 'DISPOSED' ? (body.disposalInvoiceNumber ?? null) : null,
          body.type === 'WRITTEN_OFF' ? body.writeoffDate : null,
          body.type === 'WRITTEN_OFF' ? body.writeoffCircumstances : null,
          body.type === 'WRITTEN_OFF' ? (body.incidentReportRef ?? null) : null,
          body.type === 'WRITTEN_OFF' ? body.remoteWipePerformed : null,
          body.notes ?? null,
          this.audit.currentActorId(),
        ],
      );
      const decommissionId = (insert.rows[0] as { id: string }).id;

      // FR-150: status transition + assignee clear in the same transaction.
      // Only this workflow ever writes DECOMMISSIONED (FR-105).
      await client.query(
        `UPDATE assets SET status = 'DECOMMISSIONED', assigned_to = NULL, updated_at = now()
         WHERE id = $1`,
        [assetId],
      );

      await this.audit.record(client, {
        action: 'asset.decommission',
        entityType: 'asset',
        entityId: assetId,
        after: {
          decommissionId,
          type: body.type,
          eventDate,
          bookValueAtDecommission: bookValue,
        },
      });

      return this.detailInTx(client, decommissionId, false);
    });
  }

  /** GET /assets/{id}/decommission — any role; buyer contact omitted for
   *  View Only (NFR-207). */
  async getByAsset(assetId: string, callerRole: string): Promise<DecommissionDetail> {
    const res = await this.prisma.query(`${DETAIL_SQL} WHERE d.asset_id = $1`, [assetId]);
    if (res.rowCount === 0) {
      throw new AppProblem(
        PROBLEM_TYPES.NOT_FOUND,
        'Decommission record not found',
        HttpStatus.NOT_FOUND,
      );
    }
    return toDetail(res.rows[0] as DetailRow, callerRole === 'VIEW_ONLY');
  }

  /**
   * PATCH /decommissions/{id} (FR-154, App Admin only): audited field
   * corrections within the record's branch. An event-date change recomputes
   * and re-freezes the book value as of the new date (FR-155).
   */
  async correct(id: string, patch: DecommissionPatch): Promise<DecommissionDetail> {
    return this.prisma.transaction(async (client) => {
      const lockRes = await client.query(`SELECT id FROM decommissions WHERE id = $1 FOR UPDATE`, [
        id,
      ]);
      if (lockRes.rowCount === 0) {
        throw new AppProblem(
          PROBLEM_TYPES.NOT_FOUND,
          'Decommission record not found',
          HttpStatus.NOT_FOUND,
        );
      }
      const before = await this.detailInTx(client, id, false);
      const type = before.decommissionType;

      this.checkBranchFields(type, patch);
      const merged = { ...before, ...patch } as DecommissionDetail & DecommissionPatch;
      this.checkMergedInvariants(type, merged);

      // FR-155: a corrected event date re-freezes the book value as of that
      // date, using the schedule/settings in effect at correction time.
      const eventKey = { SOLD: 'saleDate', DISPOSED: 'disposalDate', WRITTEN_OFF: 'writeoffDate' }[
        type
      ] as 'saleDate' | 'disposalDate' | 'writeoffDate';
      const newEventDate = patch[eventKey];
      let bookValue = before.bookValueAtDecommission;
      if (newEventDate && newEventDate !== before[eventKey]) {
        bookValue = await this.freezeBookValue(client, before.assetId, newEventDate, eventKey);
      }

      await client.query(
        `UPDATE decommissions SET
           book_value_at_decommission = $2,
           condition_at_decommission = $3,
           buyer_name = $4, buyer_email = $5, buyer_phone = $6, buyer_address = $7,
           sale_price = $8, sale_date = $9, sales_transaction_number = $10,
           parts_included = $11, parts_included_other = $12,
           disposal_company = $13, disposal_company_contact = $14,
           disposal_cost = $15, disposal_date = $16, data_destruction = $17,
           destruction_certificate_received = $18, disposal_invoice_number = $19,
           writeoff_date = $20, writeoff_circumstances = $21,
           incident_report_ref = $22, remote_wipe_performed = $23,
           notes = $24, archived = $25, updated_at = now()
         WHERE id = $1`,
        [
          id,
          bookValue,
          merged.conditionAtDecommission,
          merged.buyerName ?? null,
          merged.buyerEmail ?? null,
          merged.buyerPhone ?? null,
          merged.buyerAddress ?? null,
          merged.salePrice,
          merged.saleDate,
          merged.salesTransactionNumber,
          merged.partsIncluded,
          merged.partsIncludedOther,
          merged.disposalCompany,
          merged.disposalCompanyContact,
          merged.disposalCost,
          merged.disposalDate,
          merged.dataDestruction,
          merged.destructionCertReceived,
          merged.disposalInvoiceNumber,
          merged.writeoffDate,
          merged.writeoffCircumstances,
          merged.incidentReportRef,
          merged.remoteWipePerformed,
          merged.notes ?? null,
          merged.archived ?? before.archived,
        ],
      );

      const after = await this.detailInTx(client, id, false);
      await this.audit.record(client, {
        action: 'decommission.correct',
        entityType: 'decommission',
        entityId: id,
        before,
        after,
      });
      return after;
    });
  }

  /** Evaluate the D§5.3 expression as of the event date and round once —
   *  the frozen figure (FR-155). Sanity: the event cannot precede purchase
   *  or lie in the future. */
  private async freezeBookValue(
    client: PoolClient,
    assetId: string,
    eventDate: string,
    field: string,
  ): Promise<string> {
    const res = await client.query(BOOK_VALUE_SQL, [assetId, eventDate]);
    if (res.rowCount === 0) {
      throw new AppProblem(PROBLEM_TYPES.NOT_FOUND, 'Asset not found', HttpStatus.NOT_FOUND);
    }
    const row = res.rows[0] as { book_value: string; purchase_date: string };
    if (eventDate < row.purchase_date) {
      throw validationError(field, 'event date cannot precede the purchase date');
    }
    if (eventDate > new Date().toISOString().slice(0, 10)) {
      throw validationError(field, 'event date cannot be in the future');
    }
    return row.book_value;
  }

  /** Corrections may only touch fields of the record's own branch. */
  private checkBranchFields(type: string, patch: DecommissionPatch): void {
    const branchFields: Record<string, string[]> = {
      SOLD: [
        'buyerName',
        'buyerEmail',
        'buyerPhone',
        'buyerAddress',
        'salePrice',
        'saleDate',
        'partsIncluded',
        'partsIncludedOther',
        'salesTransactionNumber',
        'conditionAtDecommission',
      ],
      DISPOSED: [
        'disposalCompany',
        'disposalCompanyContact',
        'disposalDate',
        'disposalCost',
        'dataDestruction',
        'destructionCertReceived',
        'disposalInvoiceNumber',
        'conditionAtDecommission',
      ],
      WRITTEN_OFF: [
        'writeoffDate',
        'writeoffCircumstances',
        'incidentReportRef',
        'remoteWipePerformed',
      ],
    };
    const allowed = new Set([...branchFields[type], 'notes', 'archived']);
    for (const key of Object.keys(patch)) {
      if (!allowed.has(key)) {
        throw validationError(key, `not a ${type} field — corrections stay within the branch`);
      }
    }
  }

  /** The merged record must still satisfy the branch's FR-152/153/156
   *  required-field rules (friendlier than the DB CHECK failure). */
  private checkMergedInvariants(type: string, merged: Record<string, unknown>): void {
    if (type === 'SOLD' && !merged.buyerEmail && !merged.buyerPhone && !merged.buyerAddress) {
      throw validationError(
        'buyerEmail',
        'at least one buyer contact (email, phone, or address) is required (FR-152)',
      );
    }
  }

  private async detailInTx(
    client: PoolClient,
    id: string,
    redactBuyer: boolean,
  ): Promise<DecommissionDetail> {
    const res = await client.query(`${DETAIL_SQL} WHERE d.id = $1`, [id]);
    return toDetail(res.rows[0] as DetailRow, redactBuyer);
  }
}

export { EVENT_DATE_COLUMN };
