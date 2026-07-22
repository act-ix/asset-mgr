import { apiGet } from '@/lib/api';
import type { AssetCategory, AssetStatus } from '@/features/assets/types';

/**
 * Reports API client (P7-04, FR-135/136). Types mirror the backend DTOs
 * (app/src/reports/report-dtos.ts). Monetary values are 2-dp decimal
 * strings end to end; the UI formats them without float arithmetic and
 * converts to numbers only at the chart-plotting edge (AGENTS §4).
 */

export const REPORT_KEYS = [
  'inventory',
  'value',
  'age',
  'depreciation',
  'warranty',
  'lifecycle',
  'assignment',
  'decommission',
] as const;
export type ReportKey = (typeof REPORT_KEYS)[number];

export interface InventoryReportRow {
  id: string;
  assetTag: string;
  category: AssetCategory;
  manufacturer: string;
  model: string;
  modelNumber: string | null;
  serialNumber: string;
  physicalAssetTag: string | null;
  status: AssetStatus;
  currentCondition: string;
  assigneeName: string | null;
  assigneeEmail: string | null;
  purchaseDate: string | null;
  price: string | null;
  vendor: string | null;
  warrantyType: string | null;
  warrantyEnd: string | null;
  lifecycleEnd: string | null;
  currentValue: string | null;
  specs: Record<string, unknown>;
}
export interface InventoryReport {
  rows: InventoryReportRow[];
  total: number;
}

export interface ValueReportRow {
  id: string;
  assetTag: string;
  category: AssetCategory;
  model: string;
  purchaseDate: string | null;
  price: string | null;
  currentValue: string | null;
}
export interface ValueReport {
  rows: ValueReportRow[];
  categoryTotals: {
    category: AssetCategory;
    count: number;
    originalValue: string;
    currentValue: string;
  }[];
  grandTotal: { count: number; originalValue: string; currentValue: string };
}

export interface AgeReportRow {
  category: AssetCategory;
  count: number;
  averageAgeMonths: string;
}
export interface AgeReport {
  rows: AgeReportRow[];
  overall: { count: number; averageAgeMonths: string };
}

export type ScheduleSource = 'ASSET' | 'CATEGORY' | 'GLOBAL';
export interface HorizonValues {
  h3: string;
  h6: string;
  h12: string;
  h18: string;
  h24: string;
  h36: string;
}
export interface DepreciationReportRow {
  id: string;
  assetTag: string;
  category: AssetCategory;
  model: string;
  purchaseDate: string;
  price: string;
  scheduleName: string;
  scheduleSource: ScheduleSource;
  lifeMonths: number;
  residualValue: string;
  currentValue: string;
  projected: HorizonValues;
}
export interface DepreciationReport {
  runDate: string;
  rows: DepreciationReportRow[];
  categoryTotals: {
    category: AssetCategory;
    count: number;
    currentValue: string;
    projected: HorizonValues;
  }[];
  grandTotal: { count: number; currentValue: string; projected: HorizonValues };
}

export type WarrantyBucket = 'EXPIRED' | 'D30' | 'D60' | 'D90' | 'D180' | 'LATER';
export interface WarrantyReportRow {
  id: string;
  assetTag: string;
  category: AssetCategory;
  model: string;
  warrantyType: string;
  warrantyEnd: string;
  bucket: WarrantyBucket;
}
export interface WarrantyReport {
  rows: WarrantyReportRow[];
  noWarranty: { id: string; assetTag: string; category: AssetCategory; model: string }[];
}

export interface LifecycleReportRow {
  id: string;
  assetTag: string;
  category: AssetCategory;
  model: string;
  purchaseDate: string;
  lifecycleEnd: string;
  monthsRemaining: number;
  past: boolean;
}
export interface LifecycleReport {
  rows: LifecycleReportRow[];
}

export interface AssignmentReportRow {
  id: string;
  assetTag: string;
  category: AssetCategory;
  model: string;
  status: AssetStatus;
  assigneeId: string;
  assigneeName: string;
  assigneeEmail: string;
}
export interface AssignmentReport {
  rows: AssignmentReportRow[];
}

export type DecommissionType = 'SOLD' | 'DISPOSED' | 'WRITTEN_OFF';
export interface DecommissionReportRow {
  id: string;
  assetTag: string;
  category: AssetCategory;
  model: string;
  decommissionType: DecommissionType;
  decommissionDate: string;
  eventDate: string;
  bookValueAtDecommission: string;
  salePrice: string | null;
  gainLoss: string | null;
  disposalCost: string | null;
  totalLoss: string | null;
  writeoffLoss: string | null;
  /** Buyer contact fields are omitted entirely for View Only (NFR-207). */
  buyerName?: string | null;
  buyerEmail?: string | null;
  buyerPhone?: string | null;
  buyerAddress?: string | null;
  disposalCompany: string | null;
  dataDestruction: string | null;
}
export interface DecommissionReport {
  rows: DecommissionReportRow[];
  total: number;
}

/** Fetch a report's JSON body; `query` is the already-whitelisted string. */
export function fetchReport<T>(key: ReportKey, query: string): Promise<T> {
  return apiGet<T>(`/api/v1/reports/${key}${query ? `?${query}` : ''}`);
}

/** The server-side CSV export URL for the current filter/sort state (D§11.4). */
export function csvExportUrl(key: ReportKey, query: string): string {
  const params = new URLSearchParams(query);
  params.set('format', 'csv');
  return `/api/v1/reports/${key}?${params.toString()}`;
}
