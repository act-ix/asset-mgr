/**
 * P4-05 parity AC (FR-111, AC-02/AC-12/AC-13): the SQL expression (D§5.3,
 * authoritative) and the TypeScript mirror agree on a 500-case property
 * table spanning multiple L/R values, both residual types (percent
 * converted per asset price, D§5.5), boundary months (0/L−1/L/L+1),
 * month-end date arithmetic, and horizon-style compute dates. Cases come
 * from a seeded deterministic PRNG so failures reproduce exactly.
 */
import { Test } from '@nestjs/testing';
import type { INestApplication } from '@nestjs/common';
import { Module } from '@nestjs/common';
import { ConfigModule } from '../../src/config/config.module';
import {
  depreciatedValueAt,
  EffectiveParams,
  lifecycleEndDate,
  monthsElapsed,
} from '../../src/depreciation/depreciation';
import {
  depreciationSql,
  lifecycleEndSql,
  monthsElapsedSql,
  residualUsdSql,
} from '../../src/depreciation/depreciation-sql';
import { PrismaModule } from '../../src/prisma/prisma.module';
import { PrismaService } from '../../src/prisma/prisma.service';

@Module({ imports: [ConfigModule, PrismaModule] })
class ParityTestModule {}

/** Deterministic 32-bit LCG so the 500-case table is reproducible. */
function makeRng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 2 ** 32;
  };
}

interface Case {
  price: string;
  params: EffectiveParams;
  purchaseDate: string;
  computeDate: string;
}

function formatDate(d: Date): string {
  return d.toISOString().slice(0, 10);
}

function buildCases(): Case[] {
  const rng = makeRng(0x9404_0405);
  const cases: Case[] = [];
  const int = (min: number, max: number): number => min + Math.floor(rng() * (max - min + 1));

  while (cases.length < 500) {
    const lifeMonths = [1, 12, 24, 36, 48, 60, 120][int(0, 6)];
    const residualType = rng() < 0.5 ? 'FIXED_USD' : 'PERCENT';
    const price = `${int(0, 9999)}.${String(int(0, 99)).padStart(2, '0')}`;
    const residualValue =
      residualType === 'PERCENT'
        ? `${int(0, 100)}.${String(int(0, 99)).padStart(2, '0')}`.replace(/^100\.\d\d$/, '100.00')
        : `${int(0, 500)}.${String(int(0, 99)).padStart(2, '0')}`;

    // Purchase dates biased toward month ends (the age() borrow edge).
    const year = int(2020, 2026);
    const month = int(1, 12);
    const day = rng() < 0.4 ? int(27, 31) : int(1, 26);
    const purchase = new Date(Date.UTC(year, month - 1, Math.min(day, 28 + int(0, 3))));
    if (purchase.getUTCMonth() !== month - 1) continue; // skipped invalid day rolls

    // Compute dates hit boundary months 0/L−1/L/L+1 plus random offsets
    // (horizon-style future dates included).
    const boundaryMonths = [0, lifeMonths - 1, lifeMonths, lifeMonths + 1, int(0, 150)][int(0, 4)];
    const compute = new Date(purchase);
    compute.setUTCMonth(compute.getUTCMonth() + boundaryMonths);
    compute.setUTCDate(Math.min(purchase.getUTCDate(), 28) + int(-2, 2));
    if (compute < purchase) continue; // future-purchase is rejected upstream (FR-110)

    cases.push({
      price,
      params: { lifeMonths, residualType, residualValue },
      purchaseDate: formatDate(purchase),
      computeDate: formatDate(compute),
    });
  }
  return cases;
}

describe('depreciation SQL ↔ TS parity (P4-05, AC-02/AC-12/AC-13)', () => {
  let app: INestApplication;
  let prisma: PrismaService;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [ParityTestModule] }).compile();
    app = moduleRef.createNestApplication();
    await app.init();
    prisma = app.get(PrismaService);
  });

  afterAll(async () => {
    await app.close();
  });

  it('500-case property table: ROUND(sql, 2) equals the TS mirror exactly', async () => {
    const cases = buildCases();
    const expression = depreciationSql({
      price: 'c.price',
      residualUsd: residualUsdSql({
        price: 'c.price',
        residualType: 'c.residual_type',
        residualValue: 'c.residual_value',
      }),
      lifeMonths: 'c.life_months',
      computeDate: 'c.compute_date',
      purchaseDate: 'c.purchase_date',
    });

    // One round trip: unnest the whole table and evaluate the authoritative
    // expression server-side, exactly as report queries will.
    const res = await prisma.query(
      `SELECT ROUND(${expression}, 2)::text AS sql_value,
              ${monthsElapsedSql({ computeDate: 'c.compute_date', purchaseDate: 'c.purchase_date' })}::int AS sql_months
       FROM UNNEST($1::numeric[], $2::text[], $3::numeric[], $4::int[], $5::date[], $6::date[])
         AS c(price, residual_type, residual_value, life_months, purchase_date, compute_date)`,
      [
        cases.map((c) => c.price),
        cases.map((c) => c.params.residualType),
        cases.map((c) => c.params.residualValue),
        cases.map((c) => c.params.lifeMonths),
        cases.map((c) => c.purchaseDate),
        cases.map((c) => c.computeDate),
      ],
    );

    expect(res.rowCount).toBe(500);
    const rows = res.rows as { sql_value: string; sql_months: number }[];
    const mismatches: string[] = [];
    rows.forEach((row, i) => {
      const c = cases[i];
      const tsMonths = monthsElapsed(c.purchaseDate, c.computeDate);
      const tsValue = depreciatedValueAt(c.price, c.params, c.purchaseDate, c.computeDate);
      if (tsMonths !== row.sql_months || tsValue !== row.sql_value) {
        mismatches.push(
          `case ${i}: ${JSON.stringify(c)} → SQL ${row.sql_value} (${row.sql_months} mo), TS ${tsValue} (${tsMonths} mo)`,
        );
      }
    });
    expect(mismatches).toEqual([]);
  });

  it('lifecycle end dates agree with Postgres month arithmetic (DEC-07)', async () => {
    const fixtures = [
      { purchase: '2025-06-15', months: 36 },
      { purchase: '2025-01-31', months: 1 }, // clamps to Feb 28
      { purchase: '2023-11-30', months: 3 }, // leap February
      { purchase: '2024-02-29', months: 12 },
      { purchase: '2025-08-31', months: 6 },
    ];
    const res = await prisma.query(
      `SELECT ${lifecycleEndSql({ purchaseDate: 'c.purchase_date', lifecycleMonths: 'c.months' })}::text AS end_date
       FROM UNNEST($1::date[], $2::int[]) AS c(purchase_date, months)`,
      [fixtures.map((f) => f.purchase), fixtures.map((f) => f.months)],
    );
    (res.rows as { end_date: string }[]).forEach((row, i) => {
      expect(lifecycleEndDate(fixtures[i].purchase, fixtures[i].months)).toBe(row.end_date);
    });
  });
});
