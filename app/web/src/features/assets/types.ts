/** Client mirrors of the P4-04/P4-09 API contracts (asset-dtos.ts,
 *  schedule-dtos.ts). Money is decimal strings end to end — never floats. */

export const ASSET_CATEGORIES = ['SMARTPHONE', 'TABLET', 'LAPTOP', 'DESKTOP'] as const;
export type AssetCategory = (typeof ASSET_CATEGORIES)[number];

export const ASSET_STATUSES = [
  'IN_STOCK',
  'ASSIGNED',
  'IN_REPAIR',
  'LOST_STOLEN',
  'DECOMMISSIONED',
] as const;
export type AssetStatus = (typeof ASSET_STATUSES)[number];

export interface AssetListItem {
  id: string;
  assetTag: string;
  category: AssetCategory;
  manufacturer: { id: string; name: string };
  manufacturerOther: string | null;
  model: string;
  serialNumber: string;
  status: AssetStatus;
  currentCondition: string;
  assignedTo: { id: string; fullName: string; primaryEmail: string } | null;
  purchaseDate: string | null;
  price: string | null;
  warrantyType: string | null;
  warrantyEndDate: string | null;
  lifecycleEndDate: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface AssetListResponse {
  items: AssetListItem[];
  page: number;
  pageSize: number;
  totalItems: number;
}

export interface ManufacturerOption {
  id: string;
  name: string;
  categories: AssetCategory[];
}

export interface ScheduleOption {
  id: string;
  name: string;
  usefulLifeMonths: number;
  archived: boolean;
}

export interface AssetPurchase {
  price: string;
  purchaseDate: string;
  vendor: string;
  poInvoiceNumber: string | null;
  paymentMethod: string | null;
  conditionAtPurchase: string;
}

export interface AssetWarranty {
  warrantyType: string;
  startDate: string | null;
  endDate: string | null;
  providerContact: string | null;
  termsNotes: string | null;
}

export interface AssetDetail {
  id: string;
  assetTag: string;
  category: AssetCategory;
  manufacturer: { id: string; name: string };
  manufacturerOther: string | null;
  model: string;
  modelNumber: string | null;
  serialNumber: string;
  physicalAssetTag: string | null;
  status: AssetStatus;
  currentCondition: string;
  notes: string | null;
  specs: Record<string, unknown>;
  assignedTo: { id: string; fullName: string; primaryEmail: string } | null;
  purchase: AssetPurchase | null;
  warranty: AssetWarranty | null;
  depreciationScheduleId: string | null;
  computed: {
    monthsElapsed: number | null;
    lifecycleEndDate: string | null;
    currentValue: string | null;
    schedule: { name: string; source: 'ASSET' | 'CATEGORY' | 'GLOBAL'; lifeMonths: number };
  };
  createdAt: string;
  updatedAt: string;
}

export interface BulkScheduleResult {
  applied: number;
  skippedDecommissioned: number;
  results: { assetId: string; outcome: 'APPLIED' | 'SKIPPED_DECOMMISSIONED' }[];
}
