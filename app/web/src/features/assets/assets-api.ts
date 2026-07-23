import { apiGet, apiPatch, apiPost } from '@/lib/api';
import type {
  AssetDetail,
  AssetListResponse,
  BulkScheduleResult,
  ManufacturerOption,
  ScheduleOption,
} from './types';

export function fetchAssets(query: string): Promise<AssetListResponse> {
  return apiGet<AssetListResponse>(`/api/v1/assets?${query}`);
}

export async function fetchManufacturers(): Promise<ManufacturerOption[]> {
  const res = await apiGet<{ items: ManufacturerOption[] }>('/api/v1/manufacturers');
  return res.items;
}

export async function fetchSchedules(): Promise<ScheduleOption[]> {
  const res = await apiGet<{ items: ScheduleOption[] }>('/api/v1/schedules');
  return res.items;
}

export function fetchAssetDetail(id: string): Promise<AssetDetail> {
  return apiGet<AssetDetail>(`/api/v1/assets/${id}`);
}

export function createAsset(body: unknown): Promise<AssetDetail> {
  return apiPost<AssetDetail>('/api/v1/assets', body);
}

export function updateAsset(id: string, patch: unknown): Promise<AssetDetail> {
  return apiPatch<AssetDetail>(`/api/v1/assets/${id}`, patch);
}

/** Active imported employees for the assignment typeahead (FR-172). */
export interface EmployeeOption {
  id: string;
  fullName: string;
  primaryEmail: string;
  orgUnitPath: string | null;
}

export async function searchEmployees(query: string): Promise<EmployeeOption[]> {
  const params = new URLSearchParams();
  if (query.trim()) params.set('query', query.trim());
  const qs = params.toString();
  const res = await apiGet<{ items: EmployeeOption[] }>(`/api/v1/employees${qs ? `?${qs}` : ''}`);
  return res.items;
}

/** Bulk apply (scheduleId) or clear (null) — FR-112 #2. */
export function bulkSchedule(
  assetIds: string[],
  scheduleId: string | null,
): Promise<BulkScheduleResult> {
  return apiPost<BulkScheduleResult>('/api/v1/assets/bulk/schedule', { assetIds, scheduleId });
}
