/**
 * P4-07 (FR-103/FR-104): field definitions match the server schema keys;
 * category switches keep shared input but never leak cross-category keys
 * into the payload; inline validation mirrors required/pattern rules.
 */
import { describe, expect, it } from 'vitest';
import { SPEC_FIELDS, specsPayload, specsToFormValues, validateSpecs } from './spec-fields';

describe('spec fields (FR-103/104)', () => {
  it('projects only the active category’s fields into the payload', () => {
    // A record accumulated while toggling between categories.
    const values = {
      imei: '123456789012345', // smartphone-only
      cellularCapability: true, // tablet-only
      cpu: 'M4', // computer-only
      os: 'Android',
      ramGb: '8',
    };
    const phone = specsPayload('SMARTPHONE', values);
    expect(phone).toEqual({ imei: '123456789012345', os: 'Android', ramGb: 8 });
    const tablet = specsPayload('TABLET', values);
    expect(tablet).toEqual({ cellularCapability: true, os: 'Android', ramGb: 8 });
    const desktop = specsPayload('DESKTOP', values);
    expect(desktop).toEqual({ cpu: 'M4', os: 'Android', ramGb: 8 });
  });

  it('shared fields survive a category switch (P4-07 AC)', () => {
    const values = { ramGb: '16', storageCapacityGb: '512', os: 'Windows' };
    expect(specsPayload('LAPTOP', values).ramGb).toBe(16);
    expect(specsPayload('DESKTOP', values).ramGb).toBe(16);
    expect(specsPayload('SMARTPHONE', { ...values, imei: '123456789012345' }).ramGb).toBe(16);
  });

  it('numbers parse; empty strings and unchecked booleans are omitted', () => {
    const payload = specsPayload('DESKTOP', {
      ramGb: '32',
      cpuCores: '8',
      hostname: '',
      tpmPresent: false,
      diskEncryptionEnabled: true,
    });
    expect(payload).toEqual({ ramGb: 32, cpuCores: 8, diskEncryptionEnabled: true });
  });

  it('validation: IMEI required for smartphones only; patterns enforced', () => {
    expect(validateSpecs('SMARTPHONE', {})).toHaveProperty('imei');
    expect(validateSpecs('TABLET', {})).toEqual({});
    expect(validateSpecs('SMARTPHONE', { imei: '12345' })).toHaveProperty('imei');
    expect(validateSpecs('SMARTPHONE', { imei: '123456789012345' })).toEqual({});
    expect(validateSpecs('LAPTOP', { macAddress: 'nope' })).toHaveProperty('macAddress');
    expect(validateSpecs('LAPTOP', { macAddress: 'AA:BB:CC:00:11:22' })).toEqual({});
    expect(validateSpecs('TABLET', { batteryHealthPct: '101' })).toHaveProperty('batteryHealthPct');
    expect(validateSpecs('LAPTOP', { cpuCores: '2.5' })).toHaveProperty('cpuCores');
  });

  it('round-trips detail specs into form values', () => {
    const values = specsToFormValues({ ramGb: 16, tpmPresent: true, os: 'macOS' });
    expect(values).toEqual({ ramGb: '16', tpmPresent: true, os: 'macOS' });
  });

  it('every category defines the FR-103 conditional fields correctly', () => {
    const names = (cat: keyof typeof SPEC_FIELDS): string[] => SPEC_FIELDS[cat].map((f) => f.name);
    expect(names('SMARTPHONE')).toContain('imei');
    expect(names('TABLET')).not.toContain('imei');
    expect(names('TABLET')).toContain('cellularCapability');
    expect(names('SMARTPHONE')).not.toContain('cellularCapability');
    expect(names('LAPTOP')).toContain('screenSizeInches');
    expect(names('DESKTOP')).not.toContain('screenSizeInches');
    // Required flag only on IMEI (FR-103: everything else optional).
    for (const cat of ['SMARTPHONE', 'TABLET', 'LAPTOP', 'DESKTOP'] as const) {
      const required = SPEC_FIELDS[cat].filter((f) => f.required).map((f) => f.name);
      expect(required).toEqual(cat === 'SMARTPHONE' ? ['imei'] : []);
    }
  });
});
