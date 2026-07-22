import { digestSubject, digestText, type DigestItem } from './digest';

const ITEMS: DigestItem[] = [
  {
    assetTag: 'AST-000042',
    model: 'ThinkPad X1',
    eventType: 'WARRANTY_EXPIRATION',
    intervalLabel: 'M3',
    eventDate: '2026-10-22',
  },
  {
    assetTag: 'AST-000043',
    model: 'Galaxy Book4',
    eventType: 'LIFECYCLE_COMPLETION',
    intervalLabel: 'AT_EXPIRATION',
    eventDate: '2026-07-22',
  },
];

describe('digest rendering (P6-02 AC, FR-143)', () => {
  it('subject counts notifications with correct pluralization', () => {
    expect(digestSubject(ITEMS)).toBe('Asset Manager: 2 new notifications');
    expect(digestSubject([ITEMS[0]])).toBe('Asset Manager: 1 new notification');
  });

  it('body renders asset tag, event type, and event date per item (AC)', () => {
    const text = digestText(ITEMS, 'https://dev.app.avroassets.com');
    expect(text).toContain('AST-000042 (ThinkPad X1): Warranty expiration on 2026-10-22');
    expect(text).toContain('(3 months out)');
    expect(text).toContain('AST-000043 (Galaxy Book4): Lifecycle completion on 2026-07-22');
    expect(text).toContain('(due now)');
    expect(text).toContain('https://dev.app.avroassets.com/');
    expect(text).toContain('profile');
  });

  it('unknown labels degrade to the raw value rather than throwing', () => {
    const text = digestText(
      [{ ...ITEMS[0], eventType: 'FUTURE_TYPE', intervalLabel: 'M9' }],
      'http://localhost:3000',
    );
    expect(text).toContain('FUTURE_TYPE');
    expect(text).toContain('(M9)');
  });
});
