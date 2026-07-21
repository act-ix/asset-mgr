import { z } from 'zod';

/**
 * Category-specific spec validation (P4-03, FR-103, D§5.2). Specs live in
 * `assets.specs` (JSONB) — the sole JSONB exception (DEC-06) — and are
 * validated here on every write so invalid payloads never reach the
 * database. Every schema is `.strict()`: unknown fields are rejected, which
 * also keeps categories honest (e.g. `imei` on a desktop is unknown, not
 * silently stored).
 *
 * Required-versus-optional follows FR-103: the table marks conditional
 * requirements in-line — IMEI is required for phones (dual-SIM `imei2`
 * optional), `cellularCapability` exists only on tablets, screen size only
 * on laptops among computers — everything else is optional data entry
 * ("Battery health % (optional)" pattern; the form is multi-step and specs
 * accrue over a device's life).
 */

const MAC_ADDRESS = /^[0-9A-Fa-f]{2}(:[0-9A-Fa-f]{2}){5}$/;
const IMEI = /^\d{15}$/;

const mobileOs = z.enum(['iOS', 'iPadOS', 'Android', 'Windows', 'Other']);
const computerOs = z.enum(['Windows', 'macOS', 'Linux', 'ChromeOS', 'Other']);

/** Shared by smartphones and tablets (FR-103 first table). */
const mobileBase = {
  os: mobileOs.optional(),
  osVersion: z.string().max(100).optional(),
  storageCapacityGb: z.number().positive().optional(),
  ramGb: z.number().positive().optional(),
  screenSizeInches: z.number().positive().max(100).optional(),
  cellularCarrier: z.string().max(100).optional(),
  phoneNumber: z.string().max(30).optional(),
  macAddressWifi: z.string().regex(MAC_ADDRESS, 'invalid MAC address').optional(),
  color: z.string().max(50).optional(),
  batteryHealthPct: z.number().min(0).max(100).optional(),
};

/** Shared by laptops and desktops (FR-103 second table). */
const computerBase = {
  os: computerOs.optional(),
  osVersion: z.string().max(100).optional(),
  cpu: z.string().max(150).optional(),
  cpuCores: z.number().int().positive().optional(),
  ramGb: z.number().positive().optional(),
  storageType: z.enum(['SSD', 'NVMe', 'HDD', 'Hybrid']).optional(),
  storageCapacityGb: z.number().positive().optional(),
  gpu: z.string().max(150).optional(),
  displayResolution: z.string().max(50).optional(),
  macAddress: z.string().regex(MAC_ADDRESS, 'invalid MAC address').optional(),
  hostname: z.string().max(253).optional(),
  tpmPresent: z.boolean().optional(),
  diskEncryptionEnabled: z.boolean().optional(),
};

export const smartphoneSpecs = z
  .object({
    ...mobileBase,
    // Conditional requirement (FR-103): phones carry an IMEI; IMEI 2 only
    // for dual-SIM devices.
    imei: z.string().regex(IMEI, 'IMEI must be 15 digits'),
    imei2: z.string().regex(IMEI, 'IMEI must be 15 digits').optional(),
  })
  .strict();

export const tabletSpecs = z
  .object({
    ...mobileBase,
    // Tablets-only field (FR-103): cellular capability flag, no IMEI column.
    cellularCapability: z.boolean().optional(),
  })
  .strict();

export const laptopSpecs = z
  .object({
    ...computerBase,
    // Laptops-only among computers (FR-103: "Screen size (laptops, inches)").
    screenSizeInches: z.number().positive().max(100).optional(),
  })
  .strict();

export const desktopSpecs = z.object(computerBase).strict();

export const SPEC_SCHEMAS = {
  SMARTPHONE: smartphoneSpecs,
  TABLET: tabletSpecs,
  LAPTOP: laptopSpecs,
  DESKTOP: desktopSpecs,
} as const;

export type SpecCategory = keyof typeof SPEC_SCHEMAS;

export type SmartphoneSpecs = z.infer<typeof smartphoneSpecs>;
export type TabletSpecs = z.infer<typeof tabletSpecs>;
export type LaptopSpecs = z.infer<typeof laptopSpecs>;
export type DesktopSpecs = z.infer<typeof desktopSpecs>;
export type AssetSpecs = SmartphoneSpecs | TabletSpecs | LaptopSpecs | DesktopSpecs;

/**
 * Discriminated-union view (D§5.2) for payloads that carry their category
 * (asset create/update DTOs): `{ category, specs }` validated as a unit so
 * the right spec schema is picked by the discriminator.
 */
export const categorizedSpecsSchema = z.discriminatedUnion('category', [
  z.object({ category: z.literal('SMARTPHONE'), specs: smartphoneSpecs }).strict(),
  z.object({ category: z.literal('TABLET'), specs: tabletSpecs }).strict(),
  z.object({ category: z.literal('LAPTOP'), specs: laptopSpecs }).strict(),
  z.object({ category: z.literal('DESKTOP'), specs: desktopSpecs }).strict(),
]);

/** Validate a specs payload for a known category (service-layer entry). */
export function parseSpecs(category: SpecCategory, specs: unknown): AssetSpecs {
  return SPEC_SCHEMAS[category].parse(specs);
}
