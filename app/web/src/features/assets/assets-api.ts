import { apiGet, apiPost } from '@/lib/api';
import type {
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

/** Bulk apply (scheduleId) or clear (null) — FR-112 #2. */
export function bulkSchedule(
  assetIds: string[],
  scheduleId: string | null,
): Promise<BulkScheduleResult> {
  return apiPost<BulkScheduleResult>('/api/v1/assets/bulk/schedule', { assetIds, scheduleId });
}
