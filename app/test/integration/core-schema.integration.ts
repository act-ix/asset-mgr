/**
 * P4-01 integration (D§5.1/§5.4, FR-101/110, AC-11): the core-entity
 * migration's DB-level invariants against real Postgres. Migration-applies-
 * cleanly evidence comes from global-setup itself: locally it deploys onto
 * an already-migrated (seeded) database, in CI onto an empty service
 * container — the two AC targets. These tests then prove the constraints
 * hold at the database level, independent of any app-layer validation.
 */
import { Test } from '@nestjs/testing';
import type { INestApplication } from '@nestjs/common';
import { Module } from '@nestjs/common';
import { ConfigModule } from '../../src/config/config.module';
import { PrismaModule } from '../../src/prisma/prisma.module';
import { PrismaService } from '../../src/prisma/prisma.service';

@Module({ imports: [ConfigModule, PrismaModule] })
class SchemaTestModule {}

const run = `p401-${Date.now()}`;

describe('core-entity schema invariants (P4-01, D§5.1/§5.4)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let userId: string;
  let manufacturerId: string;
  let employeeId: string;

  /** Insert an asset with defaults suitable for constraint probing. */
  const insertAsset = (
    serial: string,
    extra: { status?: string; assignedTo?: string | null } = {},
  ): ReturnType<PrismaService['query']> =>
    prisma.query(
      `INSERT INTO assets (category, manufacturer_id, model, serial_number,
         status, assigned_to, current_condition, created_by, updated_by)
       VALUES ('LAPTOP', $1, 'Test Model', $2, $3, $4, 'GOOD', $5, $5)
       RETURNING id, asset_tag_seq`,
      [manufacturerId, serial, extra.status ?? 'IN_STOCK', extra.assignedTo ?? null, userId],
    );

  const insertWarranty = (
    assetId: string,
    type: string,
    start: string | null,
    end: string | null,
  ): ReturnType<PrismaService['query']> =>
    prisma.query(
      `INSERT INTO warranties (asset_id, warranty_type, start_date, end_date)
       VALUES ($1, $2, $3, $4)`,
      [assetId, type, start, end],
    );

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [SchemaTestModule] }).compile();
    app = moduleRef.createNestApplication();
    await app.init();
    prisma = app.get(PrismaService);

    const user = await prisma.query(
      `INSERT INTO users (email, display_name, idp, idp_subject)
       VALUES ($1, 'P4-01 Fixture', 'google', $2) RETURNING id`,
      [`${run}@example.com`, run],
    );
    userId = (user.rows[0] as { id: string }).id;

    const man = await prisma.query(
      `INSERT INTO manufacturers (name, categories) VALUES ($1, '{LAPTOP,DESKTOP}') RETURNING id`,
      [`${run}-manufacturer`],
    );
    manufacturerId = (man.rows[0] as { id: string }).id;

    const emp = await prisma.query(
      `INSERT INTO workspace_employees (google_id, primary_email, full_name, last_synced_at)
       VALUES ($1, $2, 'P4-01 Employee', now()) RETURNING id`,
      [`${run}-gid`, `${run}-emp@example.com`],
    );
    employeeId = (emp.rows[0] as { id: string }).id;
  });

  afterAll(async () => {
    // assets cascade to purchases/warranties; fixture rows go last.
    await prisma.query(`DELETE FROM assets WHERE serial_number LIKE $1`, [`${run}%`]);
    await prisma.query(`DELETE FROM workspace_employees WHERE google_id = $1`, [`${run}-gid`]);
    await prisma.query(`DELETE FROM manufacturers WHERE name = $1`, [`${run}-manufacturer`]);
    await prisma.query(`DELETE FROM users WHERE idp_subject = $1`, [run]);
    await app.close();
  });

  describe('warranty-NONE CHECK (FR-110 / AC-11) — at the DB level', () => {
    let assetId: string;
    beforeAll(async () => {
      const res = await insertAsset(`${run}-warranty`);
      assetId = (res.rows[0] as { id: string }).id;
    });
    afterEach(async () => {
      await prisma.query(`DELETE FROM warranties WHERE asset_id = $1`, [assetId]);
    });

    it('AC: rejects NONE with dates', async () => {
      await expect(insertWarranty(assetId, 'NONE', '2026-01-01', '2027-01-01')).rejects.toThrow(
        /warranties_none_dates_check/,
      );
    });

    it('AC: rejects a non-NONE type without dates', async () => {
      await expect(insertWarranty(assetId, 'MANUFACTURER', null, null)).rejects.toThrow(
        /warranties_none_dates_check/,
      );
      await expect(insertWarranty(assetId, 'APPLECARE', '2026-01-01', null)).rejects.toThrow(
        /warranties_none_dates_check/,
      );
    });

    it('rejects end_date before start_date', async () => {
      await expect(insertWarranty(assetId, 'EXTENDED', '2027-01-01', '2026-01-01')).rejects.toThrow(
        /warranties_none_dates_check/,
      );
    });

    it('accepts NONE without dates and a dated non-NONE warranty', async () => {
      await insertWarranty(assetId, 'NONE', null, null);
      await prisma.query(`DELETE FROM warranties WHERE asset_id = $1`, [assetId]);
      await insertWarranty(assetId, 'MANUFACTURER', '2026-01-01', '2027-01-01');
    });

    it('rejects an unknown warranty type', async () => {
      await expect(insertWarranty(assetId, 'LIFETIME', '2026-01-01', '2027-01-01')).rejects.toThrow(
        /warranties_warranty_type_check/,
      );
    });
  });

  describe('asset invariants (FR-101, D§5.4)', () => {
    it('FR-101: duplicate serial numbers are rejected by UNIQUE', async () => {
      await insertAsset(`${run}-serial`);
      await expect(insertAsset(`${run}-serial`)).rejects.toThrow(/assets_serial_number_key/);
    });

    it('D§5.4 backstop: DECOMMISSIONED with an assignee is rejected — insert and update', async () => {
      await expect(
        insertAsset(`${run}-decom-ins`, { status: 'DECOMMISSIONED', assignedTo: employeeId }),
      ).rejects.toThrow(/assets_decommissioned_unassigned_check/);

      const res = await insertAsset(`${run}-decom-upd`, { assignedTo: employeeId });
      const id = (res.rows[0] as { id: string }).id;
      await expect(
        prisma.query(`UPDATE assets SET status = 'DECOMMISSIONED' WHERE id = $1`, [id]),
      ).rejects.toThrow(/assets_decommissioned_unassigned_check/);
    });

    it('DECOMMISSIONED without an assignee satisfies the backstop', async () => {
      await insertAsset(`${run}-decom-ok`, { status: 'DECOMMISSIONED' });
    });

    it('category/status/condition CHECKs reject unknown values', async () => {
      await expect(
        prisma.query(
          `INSERT INTO assets (category, manufacturer_id, model, serial_number,
             current_condition, created_by, updated_by)
           VALUES ('TOASTER', $1, 'M', $2, 'GOOD', $3, $3)`,
          [manufacturerId, `${run}-cat`, userId],
        ),
      ).rejects.toThrow(/assets_category_check/);
      await expect(insertAsset(`${run}-status`, { status: 'MISSING' })).rejects.toThrow(
        /assets_status_check/,
      );
    });

    it('FR-101: asset_tag_seq is GENERATED ALWAYS — direct writes rejected, values increase', async () => {
      await expect(
        prisma.query(
          `INSERT INTO assets (asset_tag_seq, category, manufacturer_id, model,
             serial_number, current_condition, created_by, updated_by)
           VALUES (999999, 'LAPTOP', $1, 'M', $2, 'GOOD', $3, $3)`,
          [manufacturerId, `${run}-tag`, userId],
        ),
      ).rejects.toThrow(/non-DEFAULT value into column "asset_tag_seq"/);

      const a = await insertAsset(`${run}-seq-a`);
      const b = await insertAsset(`${run}-seq-b`);
      const seqA = BigInt((a.rows[0] as { asset_tag_seq: string }).asset_tag_seq);
      const seqB = BigInt((b.rows[0] as { asset_tag_seq: string }).asset_tag_seq);
      expect(seqB).toBeGreaterThan(seqA);
    });
  });

  describe('purchases constraints (D§5.1)', () => {
    it('rejects negative prices and unknown payment methods; one purchase per asset', async () => {
      const res = await insertAsset(`${run}-purchase`);
      const assetId = (res.rows[0] as { id: string }).id;
      const insert = (price: string, method: string | null): ReturnType<PrismaService['query']> =>
        prisma.query(
          `INSERT INTO purchases (asset_id, price, purchase_date, vendor, payment_method, condition_at_purchase)
           VALUES ($1, $2, '2026-01-15', 'Vendor', $3, 'NEW')`,
          [assetId, price, method],
        );

      await expect(insert('-1.00', 'PO')).rejects.toThrow(/purchases_price_check/);
      await expect(insert('100.00', 'BARTER')).rejects.toThrow(/purchases_payment_method_check/);
      await insert('1299.99', 'CORPORATE_CARD');
      await expect(insert('1299.99', 'PO')).rejects.toThrow(/purchases_asset_id_key/);
    });
  });

  describe('depreciation parameter seeds (DEC-01/02, FR-180 #5)', () => {
    it('lifecycle_months defaults to 36 and residual_value to 0.00', async () => {
      const res = await prisma.query(
        `SELECT key, value FROM app_settings WHERE key IN ('lifecycle_months','residual_value') ORDER BY key`,
      );
      expect(res.rows).toEqual([
        { key: 'lifecycle_months', value: 36 },
        { key: 'residual_value', value: 0.0 },
      ]);
    });
  });
});
