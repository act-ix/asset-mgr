import { Controller, Get, Param, Query, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import { Req } from '@nestjs/common';
import { z } from 'zod';
import { ALL_ROLES, Roles } from '../auth/roles.decorator';
import { ZodValidationPipe } from '../common/validation/zod-validation.pipe';
import { toCsv } from './csv';
import {
  AgeReport,
  AgeReportQuery,
  ageReportQuerySchema,
  AssignmentReport,
  AssignmentReportQuery,
  assignmentReportQuerySchema,
  DecommissionReport,
  DecommissionReportQuery,
  decommissionReportQuerySchema,
  DepreciationReport,
  DepreciationReportQuery,
  depreciationReportQuerySchema,
  DepreciationScheduleTable,
  InventoryReport,
  InventoryReportQuery,
  inventoryReportQuerySchema,
  LifecycleReport,
  LifecycleReportQuery,
  lifecycleReportQuerySchema,
  ValueReport,
  ValueReportQuery,
  valueReportQuerySchema,
  WarrantyReport,
  WarrantyReportQuery,
  warrantyReportQuerySchema,
} from './report-dtos';
import { ReportsService } from './reports.service';

/**
 * Report endpoints (P7-03, FR-135, D§6.2). All eight reports are readable
 * by every role (FR-165); the decommission report redacts buyer contact
 * for View Only callers in both JSON and CSV (NFR-207, D§14a). CSV export
 * via `?format=csv` streams the flattened row set with an attachment
 * filename; JSON returns rows plus report-specific totals.
 */
@Controller('reports')
export class ReportsController {
  constructor(private readonly reports: ReportsService) {}

  /** Send `rows` as a CSV attachment (columns = `keys`, in order). */
  private csv(
    res: Response,
    name: string,
    keys: string[],
    rows: Record<string, unknown>[],
  ): undefined {
    const today = new Date().toISOString().slice(0, 10);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${name}-${today}.csv"`);
    res.send(toCsv(keys, rows));
    return undefined;
  }

  @Get('inventory')
  @Roles(...ALL_ROLES)
  async inventory(
    @Query(new ZodValidationPipe(inventoryReportQuerySchema)) query: InventoryReportQuery,
    @Res({ passthrough: true }) res: Response,
  ): Promise<InventoryReport | undefined> {
    const report = await this.reports.inventory(query);
    if (query.format === 'csv') {
      return this.csv(
        res,
        'asset-inventory',
        [
          'assetTag',
          'category',
          'manufacturer',
          'model',
          'modelNumber',
          'serialNumber',
          'physicalAssetTag',
          'status',
          'currentCondition',
          'assigneeName',
          'assigneeEmail',
          'purchaseDate',
          'price',
          'vendor',
          'warrantyType',
          'warrantyEnd',
          'lifecycleEnd',
          'currentValue',
          'specs',
        ],
        report.rows,
      );
    }
    return report;
  }

  @Get('value')
  @Roles(...ALL_ROLES)
  async value(
    @Query(new ZodValidationPipe(valueReportQuerySchema)) query: ValueReportQuery,
    @Res({ passthrough: true }) res: Response,
  ): Promise<ValueReport | undefined> {
    const report = await this.reports.value(query);
    if (query.format === 'csv') {
      return this.csv(
        res,
        'asset-value',
        ['assetTag', 'category', 'model', 'purchaseDate', 'price', 'currentValue'],
        report.rows,
      );
    }
    return report;
  }

  @Get('age')
  @Roles(...ALL_ROLES)
  async age(
    @Query(new ZodValidationPipe(ageReportQuerySchema)) query: AgeReportQuery,
    @Res({ passthrough: true }) res: Response,
  ): Promise<AgeReport | undefined> {
    const report = await this.reports.age();
    if (query.format === 'csv') {
      return this.csv(
        res,
        'average-device-age',
        ['category', 'count', 'averageAgeMonths'],
        [...report.rows, { category: 'OVERALL', ...report.overall }],
      );
    }
    return report;
  }

  @Get('depreciation')
  @Roles(...ALL_ROLES)
  async depreciation(
    @Query(new ZodValidationPipe(depreciationReportQuerySchema)) query: DepreciationReportQuery,
    @Res({ passthrough: true }) res: Response,
  ): Promise<DepreciationReport | undefined> {
    const report = await this.reports.depreciation(query);
    if (query.format === 'csv') {
      return this.csv(
        res,
        'depreciation-schedule',
        [
          'assetTag',
          'category',
          'model',
          'purchaseDate',
          'price',
          'scheduleName',
          'scheduleSource',
          'lifeMonths',
          'residualValue',
          'currentValue',
          'h3',
          'h6',
          'h12',
          'h18',
          'h24',
          'h36',
        ],
        report.rows.map((r) => ({ ...r, ...r.projected })),
      );
    }
    return report;
  }

  /** Per-asset monthly depreciation table (FR-135 #4). */
  @Get('depreciation/schedule/:assetId')
  @Roles(...ALL_ROLES)
  async depreciationSchedule(
    @Param('assetId', new ZodValidationPipe(z.uuid())) assetId: string,
  ): Promise<DepreciationScheduleTable> {
    return this.reports.depreciationSchedule(assetId);
  }

  @Get('warranty')
  @Roles(...ALL_ROLES)
  async warranty(
    @Query(new ZodValidationPipe(warrantyReportQuerySchema)) query: WarrantyReportQuery,
    @Res({ passthrough: true }) res: Response,
  ): Promise<WarrantyReport | undefined> {
    const report = await this.reports.warranty(query);
    if (query.format === 'csv') {
      return this.csv(
        res,
        'warranty-status',
        ['assetTag', 'category', 'model', 'warrantyType', 'warrantyEnd', 'bucket'],
        [
          ...report.rows,
          // FR-135 #5: None-type assets appended as a separate section.
          ...report.noWarranty.map((r) => ({
            ...r,
            warrantyType: 'NONE',
            warrantyEnd: null,
            bucket: 'NO_WARRANTY',
          })),
        ],
      );
    }
    return report;
  }

  @Get('lifecycle')
  @Roles(...ALL_ROLES)
  async lifecycle(
    @Query(new ZodValidationPipe(lifecycleReportQuerySchema)) query: LifecycleReportQuery,
    @Res({ passthrough: true }) res: Response,
  ): Promise<LifecycleReport | undefined> {
    const report = await this.reports.lifecycle(query);
    if (query.format === 'csv') {
      return this.csv(
        res,
        'lifecycle',
        [
          'assetTag',
          'category',
          'model',
          'purchaseDate',
          'lifecycleEnd',
          'monthsRemaining',
          'past',
        ],
        report.rows,
      );
    }
    return report;
  }

  @Get('assignment')
  @Roles(...ALL_ROLES)
  async assignment(
    @Query(new ZodValidationPipe(assignmentReportQuerySchema)) query: AssignmentReportQuery,
    @Res({ passthrough: true }) res: Response,
  ): Promise<AssignmentReport | undefined> {
    const report = await this.reports.assignment(query);
    if (query.format === 'csv') {
      return this.csv(
        res,
        'assignment',
        ['assigneeName', 'assigneeEmail', 'assetTag', 'category', 'model', 'status'],
        report.rows,
      );
    }
    return report;
  }

  @Get('decommission')
  @Roles(...ALL_ROLES)
  async decommission(
    @Query(new ZodValidationPipe(decommissionReportQuerySchema)) query: DecommissionReportQuery,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<DecommissionReport | undefined> {
    const role = req.session.role ?? '';
    const report = await this.reports.decommission(query, role);
    if (query.format === 'csv') {
      // D§14a: CSV for View Only drops buyer_name as well (the service
      // already omitted email/phone/address from the rows).
      const buyerColumns =
        role === 'VIEW_ONLY' ? [] : ['buyerName', 'buyerEmail', 'buyerPhone', 'buyerAddress'];
      return this.csv(
        res,
        'decommission',
        [
          'assetTag',
          'category',
          'model',
          'decommissionType',
          'decommissionDate',
          'eventDate',
          'bookValueAtDecommission',
          'salePrice',
          'gainLoss',
          'disposalCost',
          'totalLoss',
          'writeoffLoss',
          ...buyerColumns,
          'disposalCompany',
          'dataDestruction',
        ],
        report.rows,
      );
    }
    return report;
  }
}
