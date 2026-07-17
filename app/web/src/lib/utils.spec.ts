import { describe, expect, it } from 'vitest';
import { cn } from './utils';

describe('cn', () => {
  it('merges conditional classes', () => {
    const includeB = Boolean(import.meta.env?.__NEVER__);
    expect(cn('a', includeB && 'b', 'c')).toBe('a c');
  });

  it('resolves Tailwind conflicts in favor of the last class', () => {
    expect(cn('p-2', 'p-4')).toBe('p-4');
  });
});
