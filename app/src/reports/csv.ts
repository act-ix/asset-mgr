/**
 * Minimal CSV serialization for report exports (P7-03, FR-135). RFC 4180
 * quoting plus a formula-injection guard: cells starting with `=`, `+`,
 * `-`, `@`, tab, or CR are prefixed with `'` so spreadsheet apps treat
 * them as text (OWASP CSV-injection guidance). Values arrive as strings
 * or primitives — no float formatting happens here.
 */

const FORMULA_TRIGGER = /^[=+\-@\t\r]/;
const PLAIN_NUMBER = /^-?\d+(\.\d+)?$/; // negative money is data, not a formula

export function csvCell(value: unknown): string {
  if (value === null || value === undefined) return '';
  let s: string;
  if (typeof value === 'string') s = value;
  else if (typeof value === 'number' || typeof value === 'boolean' || typeof value === 'bigint') {
    s = value.toString();
  } else s = JSON.stringify(value);
  if (FORMULA_TRIGGER.test(s) && !PLAIN_NUMBER.test(s)) s = `'${s}`;
  if (/[",\n\r]/.test(s)) s = `"${s.replace(/"/g, '""')}"`;
  return s;
}

export function csvLine(values: unknown[]): string {
  return `${values.map(csvCell).join(',')}\r\n`;
}

/** Render header + rows; each row is picked from `keys` in order. */
export function toCsv(keys: string[], rows: Record<string, unknown>[]): string {
  let out = csvLine(keys);
  for (const row of rows) out += csvLine(keys.map((k) => row[k]));
  return out;
}
