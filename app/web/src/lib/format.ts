/**
 * Format a 2-dp decimal string as USD — string manipulation only, no float
 * arithmetic (AGENTS §4). Monetary values travel as strings end to end.
 */
export function formatMoney(value: string): string {
  const negative = value.startsWith('-');
  const [int, frac = '00'] = (negative ? value.slice(1) : value).split('.');
  const grouped = int.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return `${negative ? '−' : ''}$${grouped}.${frac}`;
}
