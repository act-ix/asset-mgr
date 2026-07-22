import type { AssetCategory } from './types';

/**
 * Category-driven spec fields (FR-103/FR-104, D§11.2): the form renders
 * these definitions; the server's zod schemas (spec-schemas.ts) stay the
 * source of truth for validation. Field names match the schema keys
 * exactly — a mismatch shows up as an "unknown field" 400 in dev.
 */
export interface SpecField {
  name: string;
  label: string;
  input: 'text' | 'number' | 'select' | 'boolean';
  options?: readonly string[];
  required?: boolean;
  pattern?: RegExp;
  patternHint?: string;
  integer?: boolean;
  min?: number;
  max?: number;
}

const MAC_ADDRESS = /^[0-9A-Fa-f]{2}(:[0-9A-Fa-f]{2}){5}$/;
const IMEI = /^\d{15}$/;

const MOBILE_OS = ['iOS', 'iPadOS', 'Android', 'Windows', 'Other'] as const;
const COMPUTER_OS = ['Windows', 'macOS', 'Linux', 'ChromeOS', 'Other'] as const;
const STORAGE_TYPES = ['SSD', 'NVMe', 'HDD', 'Hybrid'] as const;

const mobileBase: SpecField[] = [
  { name: 'os', label: 'Operating system', input: 'select', options: MOBILE_OS },
  { name: 'osVersion', label: 'OS version', input: 'text' },
  { name: 'storageCapacityGb', label: 'Storage (GB)', input: 'number', min: 0 },
  { name: 'ramGb', label: 'RAM (GB)', input: 'number', min: 0 },
  { name: 'screenSizeInches', label: 'Screen size (inches)', input: 'number', min: 0, max: 100 },
  { name: 'cellularCarrier', label: 'Cellular carrier', input: 'text' },
  { name: 'phoneNumber', label: 'Phone number', input: 'text' },
  {
    name: 'macAddressWifi',
    label: 'Wi-Fi MAC address',
    input: 'text',
    pattern: MAC_ADDRESS,
    patternHint: 'like AA:BB:CC:00:11:22',
  },
  { name: 'color', label: 'Color', input: 'text' },
  {
    name: 'batteryHealthPct',
    label: 'Battery health % (optional)',
    input: 'number',
    min: 0,
    max: 100,
  },
];

const computerBase: SpecField[] = [
  { name: 'os', label: 'Operating system', input: 'select', options: COMPUTER_OS },
  { name: 'osVersion', label: 'OS version', input: 'text' },
  { name: 'cpu', label: 'CPU', input: 'text' },
  { name: 'cpuCores', label: 'CPU cores', input: 'number', integer: true, min: 1 },
  { name: 'ramGb', label: 'RAM (GB)', input: 'number', min: 0 },
  { name: 'storageType', label: 'Storage type', input: 'select', options: STORAGE_TYPES },
  { name: 'storageCapacityGb', label: 'Storage (GB)', input: 'number', min: 0 },
  { name: 'gpu', label: 'GPU', input: 'text' },
  { name: 'displayResolution', label: 'Display resolution', input: 'text' },
  {
    name: 'macAddress',
    label: 'MAC address',
    input: 'text',
    pattern: MAC_ADDRESS,
    patternHint: 'like AA:BB:CC:00:11:22',
  },
  { name: 'hostname', label: 'Hostname', input: 'text' },
  { name: 'tpmPresent', label: 'TPM present', input: 'boolean' },
  { name: 'diskEncryptionEnabled', label: 'Disk encryption enabled', input: 'boolean' },
];

export const SPEC_FIELDS: Record<AssetCategory, SpecField[]> = {
  SMARTPHONE: [
    {
      name: 'imei',
      label: 'IMEI',
      input: 'text',
      required: true,
      pattern: IMEI,
      patternHint: '15 digits',
    },
    {
      name: 'imei2',
      label: 'IMEI 2 (dual SIM)',
      input: 'text',
      pattern: IMEI,
      patternHint: '15 digits',
    },
    ...mobileBase,
  ],
  TABLET: [
    ...mobileBase,
    { name: 'cellularCapability', label: 'Cellular capable', input: 'boolean' },
  ],
  LAPTOP: [
    ...computerBase,
    { name: 'screenSizeInches', label: 'Screen size (inches)', input: 'number', min: 0, max: 100 },
  ],
  DESKTOP: computerBase,
};

/** Raw form values are strings/booleans keyed by field name. */
export type SpecFormValues = Record<string, string | boolean>;

/**
 * Category switches keep shared-field input (P4-07 AC): values survive in
 * the form state; this projects only the new category's fields into the
 * API payload, with numbers parsed and empties omitted.
 */
export function specsPayload(
  category: AssetCategory,
  values: SpecFormValues,
): Record<string, unknown> {
  const payload: Record<string, unknown> = {};
  for (const field of SPEC_FIELDS[category]) {
    const value = values[field.name];
    if (value === undefined || value === '') continue;
    if (field.input === 'boolean') {
      if (value === true) payload[field.name] = true;
      continue;
    }
    if (field.input === 'number') {
      payload[field.name] = Number(value);
      continue;
    }
    payload[field.name] = value;
  }
  return payload;
}

/** Client-side inline validation mirroring the required/pattern rules. */
export function validateSpecs(
  category: AssetCategory,
  values: SpecFormValues,
): Record<string, string> {
  const errors: Record<string, string> = {};
  for (const field of SPEC_FIELDS[category]) {
    const value = values[field.name];
    const text = typeof value === 'string' ? value.trim() : '';
    if (field.required && !text) {
      errors[field.name] = `${field.label} is required`;
      continue;
    }
    if (text && field.pattern && !field.pattern.test(text)) {
      errors[field.name] = `${field.label} must be ${field.patternHint ?? 'valid'}`;
      continue;
    }
    if (text && field.input === 'number') {
      const num = Number(text);
      if (Number.isNaN(num)) errors[field.name] = `${field.label} must be a number`;
      else if (field.integer && !Number.isInteger(num))
        errors[field.name] = `${field.label} must be a whole number`;
      else if (field.min !== undefined && num < field.min)
        errors[field.name] = `${field.label} must be at least ${field.min}`;
      else if (field.max !== undefined && num > field.max)
        errors[field.name] = `${field.label} must be at most ${field.max}`;
    }
  }
  return errors;
}

/** Detail-response specs → editable form values (numbers to strings). */
export function specsToFormValues(specs: Record<string, unknown>): SpecFormValues {
  const values: SpecFormValues = {};
  for (const [key, value] of Object.entries(specs)) {
    if (typeof value === 'boolean') values[key] = value;
    else if (value !== null && value !== undefined) values[key] = String(value);
  }
  return values;
}
