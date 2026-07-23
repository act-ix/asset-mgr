import { apiGet, apiPost } from '@/lib/api';
import type { AssetCategory } from '@/features/assets/types';

/**
 * Decommission API client (P8-02, FR-150–156). Types mirror the backend
 * DTOs (app/src/decommissions/decommission-dtos.ts). Monetary values are
 * 2-dp decimal strings; arithmetic (gain/loss preview) is integer cents.
 */

export type DecommissionType = 'SOLD' | 'DISPOSED' | 'WRITTEN_OFF';

export const PARTS_OPTIONS = [
  'CHARGER',
  'CASE',
  'KEYBOARD',
  'MOUSE',
  'MONITOR',
  'DOCKING_STATION',
  'CABLES',
  'ORIGINAL_BOX',
  'NONE',
] as const;

export const PARTS_LABELS: Record<string, string> = {
  CHARGER: 'Charger',
  CASE: 'Case',
  KEYBOARD: 'Keyboard',
  MOUSE: 'Mouse',
  MONITOR: 'Monitor',
  DOCKING_STATION: 'Docking station',
  CABLES: 'Cables',
  ORIGINAL_BOX: 'Original box',
  NONE: 'None',
};

export const DATA_DESTRUCTION_LABELS: Record<string, string> = {
  DESTROYED_IN_HOUSE: 'Destroyed in-house before disposal',
  DESTROYED_BY_VENDOR: 'Destroyed by disposal vendor',
  STORAGE_REMOVED_RETAINED: 'Storage device removed and retained',
  NO_STORAGE_PRESENT: 'No data storage present',
};

export interface DecommissionDetail {
  id: string;
  assetId: string;
  assetTag: string;
  category: AssetCategory;
  model: string;
  decommissionType: DecommissionType;
  decommissionDate: string;
  bookValueAtDecommission: string;
  conditionAtDecommission: string | null;
  buyerName?: string | null;
  buyerEmail?: string | null;
  buyerPhone?: string | null;
  buyerAddress?: string | null;
  salePrice: string | null;
  saleDate: string | null;
  salesTransactionNumber: string | null;
  partsIncluded: string[] | null;
  partsIncludedOther: string | null;
  disposalCompany: string | null;
  disposalCompanyContact: string | null;
  disposalCost: string | null;
  disposalDate: string | null;
  dataDestruction: string | null;
  destructionCertReceived: boolean | null;
  disposalInvoiceNumber: string | null;
  writeoffDate: string | null;
  writeoffCircumstances: string | null;
  incidentReportRef: string | null;
  remoteWipePerformed: boolean | null;
  notes: string | null;
  archived: boolean;
  performedBy: string;
  createdAt: string;
  updatedAt: string;
}

export function decommissionAsset(
  assetId: string,
  body: Record<string, unknown>,
): Promise<DecommissionDetail> {
  return apiPost<DecommissionDetail>(`/api/v1/assets/${assetId}/decommission`, body);
}

export function fetchDecommission(assetId: string): Promise<DecommissionDetail> {
  return apiGet<DecommissionDetail>(`/api/v1/assets/${assetId}/decommission`);
}

/** Per-asset monthly value table (P7-03) — the wizard's book-value preview
 *  source, so the confirmation shows the same SQL-computed figures the
 *  server will freeze (never recomputed in JS). */
export interface DepreciationScheduleTable {
  assetId: string;
  rows: { month: number; date: string; value: string }[];
}

export function fetchDepreciationTable(assetId: string): Promise<DepreciationScheduleTable> {
  return apiGet<DepreciationScheduleTable>(`/api/v1/reports/depreciation/schedule/${assetId}`);
}

/** Complete calendar months from `from` to `to` (Postgres age() semantics:
 *  a partial month is dropped). Used only to index the SQL-computed table. */
export function monthsBetween(from: string, to: string): number {
  const [fy, fm, fd] = from.split('-').map(Number);
  const [ty, tm, td] = to.split('-').map(Number);
  let months = (ty - fy) * 12 + (tm - fm);
  if (td < fd) months -= 1;
  return Math.max(0, months);
}

/** Money strings → integer cents; formatting stays float-free (AGENTS §4). */
export function centsOf(value: string): bigint {
  const negative = value.startsWith('-');
  const [int, frac = '00'] = (negative ? value.slice(1) : value).split('.');
  const cents = BigInt(int) * 100n + BigInt(frac.padEnd(2, '0').slice(0, 2));
  return negative ? -cents : cents;
}

export function moneyFromCents(cents: bigint): string {
  const negative = cents < 0n;
  const abs = negative ? -cents : cents;
  const int = abs / 100n;
  const frac = (abs % 100n).toString().padStart(2, '0');
  return `${negative ? '-' : ''}${int.toString()}.${frac}`;
}
