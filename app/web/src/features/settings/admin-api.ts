/**
 * System Settings — application, manufacturers, depreciation schedules,
 * and user management API client (P8-05, FR-180 #4/#5/#7, FR-165, DEC-01/02/07).
 */
import { apiDelete, apiGet, apiPatch, apiPost, apiPut } from '@/lib/api';

// ---------- Application settings (FR-180 #5) ----------

export interface ApplicationSettings {
  lifecycleMonths: number;
  residualValue: string;
  notificationIntervals: number[];
  currency: string;
  sessionTimeoutMinutes: number;
}

export type PutApplicationSettingsBody = Omit<ApplicationSettings, 'sessionTimeoutMinutes'>;

export const fetchApplicationSettings = (): Promise<ApplicationSettings> =>
  apiGet('/api/v1/settings/application');
export const putApplicationSettings = (
  body: PutApplicationSettingsBody,
): Promise<ApplicationSettings> => apiPut('/api/v1/settings/application', body);

// ---------- Manufacturers (FR-102, reuses P4-02) ----------

export const ASSET_CATEGORIES = ['SMARTPHONE', 'TABLET', 'LAPTOP', 'DESKTOP'] as const;
export type AssetCategory = (typeof ASSET_CATEGORIES)[number];

export interface Manufacturer {
  id: string;
  name: string;
  categories: string[];
  active: boolean;
  sortOrder: number;
}

export const fetchManufacturers = (): Promise<{ items: Manufacturer[] }> =>
  apiGet('/api/v1/settings/manufacturers');
export const createManufacturer = (body: {
  name: string;
  categories: AssetCategory[];
}): Promise<Manufacturer> => apiPost('/api/v1/settings/manufacturers', body);
export const updateManufacturer = (
  id: string,
  body: Partial<{ name: string; categories: AssetCategory[]; active: boolean }>,
): Promise<Manufacturer> => apiPatch(`/api/v1/settings/manufacturers/${id}`, body);

// ---------- Depreciation schedules (FR-180 #7, reuses P4-09) ----------

export type ResidualType = 'FIXED_USD' | 'PERCENT';

export interface Schedule {
  id: string;
  name: string;
  description: string | null;
  method: string;
  usefulLifeMonths: number;
  residualType: ResidualType;
  residualValue: string;
  archived: boolean;
  usage: { categories: string[]; assetCount: number };
  createdAt: string;
  updatedAt: string;
}

export interface ScheduleBody {
  name: string;
  description?: string | null;
  usefulLifeMonths: number;
  residualType: ResidualType;
  residualValue: string;
}

export const fetchSchedules = (): Promise<{ items: Schedule[] }> => apiGet('/api/v1/schedules');
export const createSchedule = (body: ScheduleBody): Promise<Schedule> =>
  apiPost('/api/v1/schedules', body);
export const updateSchedule = (id: string, body: Partial<ScheduleBody>): Promise<Schedule> =>
  apiPatch(`/api/v1/schedules/${id}`, body);
export const archiveSchedule = (id: string): Promise<Schedule> =>
  apiPost(`/api/v1/schedules/${id}/archive`, {});

export interface CategoryAssignment {
  scheduleId: string;
  scheduleName: string;
}

export const fetchCategoryAssignment = (
  category: AssetCategory,
): Promise<{ assignment: CategoryAssignment | null }> =>
  apiGet(`/api/v1/settings/category-schedules/${category}`);
export const assignCategorySchedule = (
  category: AssetCategory,
  scheduleId: string,
): Promise<{ ok: true }> =>
  apiPut(`/api/v1/settings/category-schedules/${category}`, { scheduleId });
export const clearCategorySchedule = (category: AssetCategory): Promise<void> =>
  apiDelete(`/api/v1/settings/category-schedules/${category}`);

// ---------- User management (FR-180 #4, FR-165) ----------

export type UserRole = 'VIEW_ONLY' | 'HR_ADMIN' | 'APP_ADMIN';
export const USER_ROLES: { id: UserRole; label: string }[] = [
  { id: 'VIEW_ONLY', label: 'View Only' },
  { id: 'HR_ADMIN', label: 'HR Admin' },
  { id: 'APP_ADMIN', label: 'App Admin' },
];

export interface AdminUser {
  id: string;
  email: string;
  displayName: string;
  idp: string;
  role: UserRole;
  active: boolean;
  lastLoginAt: string | null;
}

export const fetchUsers = (): Promise<{ items: AdminUser[] }> => apiGet('/api/v1/users');
export const patchUser = (
  id: string,
  body: Partial<{ role: UserRole; active: boolean }>,
): Promise<AdminUser> => apiPatch(`/api/v1/users/${id}`, body);
