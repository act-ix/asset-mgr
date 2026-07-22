import { apiGet } from '@/lib/api';

/**
 * Dashboard API client (P7-02, FR-130/131). Types mirror the backend DTOs
 * (app/src/dashboard/dashboard-dtos.ts). Monetary values travel as 2-dp
 * decimal strings end to end; the UI formats them without float arithmetic
 * and converts to numbers only at the chart-plotting edge.
 */

export type AssetCategory = 'SMARTPHONE' | 'TABLET' | 'LAPTOP' | 'DESKTOP';
export type AssetStatus = 'IN_STOCK' | 'ASSIGNED' | 'IN_REPAIR' | 'LOST_STOLEN' | 'DECOMMISSIONED';

export interface DashboardSummary {
  totals: { assetCount: number; originalValue: string; currentValue: string };
  byCategory: {
    category: AssetCategory;
    count: number;
    originalValue: string;
    currentValue: string;
  }[];
  byStatus: { status: AssetStatus; count: number }[];
  inactiveAssignees: {
    count: number;
    assets: { id: string; assetTag: string; model: string; assigneeName: string }[];
  };
}

export type AgeBucket = '0-6' | '6-12' | '12-24' | '24-36' | '36+';

export interface DashboardCharts {
  valueOverTime: { month: string; originalValue: string; currentValue: string }[];
  byCategory: { category: AssetCategory; count: number; currentValue: string }[];
  ageHistogram: { bucket: AgeBucket; count: number }[];
  expirations: { month: string; warrantyExpirations: number; lifecycleCompletions: number }[];
}

export function fetchDashboardSummary(): Promise<DashboardSummary> {
  return apiGet<DashboardSummary>('/api/v1/dashboard/summary');
}

export function fetchDashboardCharts(): Promise<DashboardCharts> {
  return apiGet<DashboardCharts>('/api/v1/dashboard/charts');
}
