/**
 * Digest rendering (P6-02, FR-143): one email per opted-in admin per job
 * run, listing the notifications that have not yet been emailed. Pure
 * functions — unit-testable without SES.
 */

export interface DigestItem {
  assetTag: string; // 'AST-000123'
  model: string;
  eventType: string; // WARRANTY_EXPIRATION | LIFECYCLE_COMPLETION
  intervalLabel: string; // M6 | M3 | M2 | M1 | AT_EXPIRATION
  eventDate: string; // YYYY-MM-DD
}

const EVENT_LABELS: Record<string, string> = {
  WARRANTY_EXPIRATION: 'Warranty expiration',
  LIFECYCLE_COMPLETION: 'Lifecycle completion',
};

const INTERVAL_PHRASES: Record<string, string> = {
  M6: '6 months out',
  M3: '3 months out',
  M2: '2 months out',
  M1: '1 month out',
  AT_EXPIRATION: 'due now',
};

export function digestSubject(items: DigestItem[]): string {
  const n = items.length;
  return `Asset Manager: ${n} new notification${n === 1 ? '' : 's'}`;
}

/** Plain-text body — AC: renders asset tag, event type, event date. */
export function digestText(items: DigestItem[], appOrigin: string): string {
  const lines = items.map(
    (i) =>
      `- ${i.assetTag} (${i.model}): ${EVENT_LABELS[i.eventType] ?? i.eventType} ` +
      `on ${i.eventDate} (${INTERVAL_PHRASES[i.intervalLabel] ?? i.intervalLabel})`,
  );
  return [
    `New asset notifications:`,
    '',
    ...lines,
    '',
    `Review and acknowledge: ${appOrigin}/`,
    '',
    `You receive this digest because email notifications are enabled in your`,
    `profile. Toggle them off on the profile page to stop these emails.`,
  ].join('\n');
}
