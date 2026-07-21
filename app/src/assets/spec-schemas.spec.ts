/**
 * P4-03 unit tests (FR-103, D§5.2). AC: every category's valid and invalid
 * payloads, unknown fields rejected, conditional requirements (IMEI for
 * phones) enforced. Cases derive from the FR-103 field tables, not from
 * the implementation.
 */
import { categorizedSpecsSchema, parseSpecs, SPEC_SCHEMAS } from './spec-schemas';

const validSmartphone = {
  os: 'iOS',
  osVersion: '19.2',
  storageCapacityGb: 256,
  ramGb: 8,
  screenSizeInches: 6.1,
  imei: '490154203237518',
  cellularCarrier: 'T-Mobile',
  phoneNumber: '+1 555 0100',
  macAddressWifi: 'aa:bb:cc:dd:ee:ff',
  color: 'Black Titanium',
  batteryHealthPct: 98,
};

const validTablet = {
  os: 'iPadOS',
  osVersion: '19.1',
  storageCapacityGb: 512,
  ramGb: 8,
  screenSizeInches: 11,
  cellularCapability: true,
  cellularCarrier: 'Verizon',
  macAddressWifi: '00:1A:2B:3C:4D:5E',
  color: 'Space Gray',
};

const validLaptop = {
  os: 'macOS',
  osVersion: '16.1',
  cpu: 'Apple M5 Pro',
  cpuCores: 12,
  ramGb: 36,
  storageType: 'NVMe',
  storageCapacityGb: 1024,
  gpu: 'Integrated 18-core',
  screenSizeInches: 14.2,
  displayResolution: '3024x1964',
  macAddress: 'a1:b2:c3:d4:e5:f6',
  hostname: 'mbp-eng-042',
  tpmPresent: false,
  diskEncryptionEnabled: true,
};

const validDesktop = {
  os: 'Windows',
  osVersion: '11 24H2',
  cpu: 'Intel Core Ultra 9 285K',
  cpuCores: 24,
  ramGb: 64,
  storageType: 'SSD',
  storageCapacityGb: 2048,
  gpu: 'NVIDIA RTX 5080',
  displayResolution: '3840x2160',
  macAddress: 'FF:EE:DD:CC:BB:AA',
  hostname: 'ws-fin-007',
  tpmPresent: true,
  diskEncryptionEnabled: true,
};

describe('spec schemas (P4-03, FR-103 / D§5.2)', () => {
  describe('valid payloads per category (AC)', () => {
    it.each([
      ['SMARTPHONE', validSmartphone],
      ['TABLET', validTablet],
      ['LAPTOP', validLaptop],
      ['DESKTOP', validDesktop],
    ] as const)('%s accepts its full FR-103 field set', (category, specs) => {
      expect(() => parseSpecs(category, specs)).not.toThrow();
    });

    it('minimal payloads pass: optional fields may all be absent', () => {
      expect(() => parseSpecs('SMARTPHONE', { imei: '490154203237518' })).not.toThrow();
      expect(() => parseSpecs('TABLET', {})).not.toThrow();
      expect(() => parseSpecs('LAPTOP', {})).not.toThrow();
      expect(() => parseSpecs('DESKTOP', {})).not.toThrow();
    });
  });

  describe('unknown fields are rejected in every category (AC)', () => {
    it.each([
      ['SMARTPHONE', { ...validSmartphone, jailbroken: true }],
      ['TABLET', { ...validTablet, stylus: 'included' }],
      ['LAPTOP', { ...validLaptop, dockingStation: 'CalDigit' }],
      ['DESKTOP', { ...validDesktop, monitorCount: 2 }],
    ] as const)('%s rejects an unrecognized key', (category, specs) => {
      expect(() => parseSpecs(category, specs)).toThrow(/unrecognized/i);
    });

    it('fields from the wrong category are unknown, not silently stored', () => {
      // IMEI belongs to phones (FR-103), not desktops…
      expect(() => parseSpecs('DESKTOP', { imei: '490154203237518' })).toThrow(/unrecognized/i);
      // …cellularCapability is tablets-only…
      expect(() =>
        parseSpecs('SMARTPHONE', { imei: '490154203237518', cellularCapability: true }),
      ).toThrow(/unrecognized/i);
      // …tablets carry no IMEI column…
      expect(() => parseSpecs('TABLET', { imei: '490154203237518' })).toThrow(/unrecognized/i);
      // …and desktops have no screen size ("Screen size (laptops, inches)").
      expect(() => parseSpecs('DESKTOP', { screenSizeInches: 27 })).toThrow(/unrecognized/i);
    });
  });

  describe('conditional requirements (AC: IMEI for phones, etc.)', () => {
    it('a smartphone without an IMEI is invalid', () => {
      expect(() => parseSpecs('SMARTPHONE', { os: 'Android' })).toThrow(/imei/i);
    });

    it('IMEI 2 is optional (dual SIM) but validated when present', () => {
      expect(() =>
        parseSpecs('SMARTPHONE', { imei: '490154203237518', imei2: '352099001761481' }),
      ).not.toThrow();
      expect(() =>
        parseSpecs('SMARTPHONE', { imei: '490154203237518', imei2: 'not-an-imei' }),
      ).toThrow(/15 digits/);
    });

    it('IMEI format: exactly 15 digits', () => {
      expect(() => parseSpecs('SMARTPHONE', { imei: '1234' })).toThrow(/15 digits/);
      expect(() => parseSpecs('SMARTPHONE', { imei: '49015420323751X' })).toThrow(/15 digits/);
    });
  });

  describe('field-level validation per FR-103 types', () => {
    it('OS dropdowns differ between mobile and computer categories', () => {
      expect(() => parseSpecs('LAPTOP', { os: 'iOS' })).toThrow();
      expect(() => parseSpecs('SMARTPHONE', { imei: '490154203237518', os: 'ChromeOS' })).toThrow();
      expect(() => parseSpecs('LAPTOP', { os: 'ChromeOS' })).not.toThrow();
    });

    it('storage type is the FR-103 dropdown set', () => {
      expect(() => parseSpecs('DESKTOP', { storageType: 'Floppy' })).toThrow();
      expect(() => parseSpecs('DESKTOP', { storageType: 'Hybrid' })).not.toThrow();
    });

    it('numbers must be sensible: positive capacities, integer cores, battery 0-100', () => {
      expect(() => parseSpecs('LAPTOP', { storageCapacityGb: -512 })).toThrow();
      expect(() => parseSpecs('LAPTOP', { cpuCores: 3.5 })).toThrow();
      expect(() =>
        parseSpecs('SMARTPHONE', { imei: '490154203237518', batteryHealthPct: 101 }),
      ).toThrow();
      expect(() =>
        parseSpecs('SMARTPHONE', { imei: '490154203237518', batteryHealthPct: 0 }),
      ).not.toThrow();
    });

    it('MAC addresses must be colon-separated hex pairs', () => {
      expect(() => parseSpecs('DESKTOP', { macAddress: 'not-a-mac' })).toThrow(/MAC/);
      expect(() => parseSpecs('TABLET', { macAddressWifi: 'aa-bb-cc-dd-ee-ff' })).toThrow(/MAC/);
      expect(() => parseSpecs('DESKTOP', { macAddress: '00:1A:2B:3C:4D:5E' })).not.toThrow();
    });

    it('booleans reject truthy strings (type-strict, not coerced)', () => {
      expect(() => parseSpecs('DESKTOP', { tpmPresent: 'yes' })).toThrow();
      expect(() => parseSpecs('TABLET', { cellularCapability: 1 })).toThrow();
    });
  });

  describe('discriminated union view (D§5.2)', () => {
    it('routes each category to its schema through the discriminator', () => {
      expect(() =>
        categorizedSpecsSchema.parse({ category: 'LAPTOP', specs: validLaptop }),
      ).not.toThrow();
      expect(() =>
        categorizedSpecsSchema.parse({ category: 'DESKTOP', specs: validLaptop }),
      ).toThrow(/unrecognized/i); // laptop screenSizeInches is unknown on desktops
      expect(() => categorizedSpecsSchema.parse({ category: 'PHABLET', specs: {} })).toThrow();
    });

    it('exposes exactly the four FR-100 categories', () => {
      expect(Object.keys(SPEC_SCHEMAS).sort()).toEqual([
        'DESKTOP',
        'LAPTOP',
        'SMARTPHONE',
        'TABLET',
      ]);
    });
  });
});
