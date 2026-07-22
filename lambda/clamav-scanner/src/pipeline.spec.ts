import { describe, expect, it } from 'vitest';
import { clamResultFromExitCode, decideOutcome, quarantineKeyFor } from './pipeline';

describe('decideOutcome (FR-123, D§12 step 4)', () => {
  it('clean scan + matching magic stays in place tagged clean', () => {
    expect(decideOutcome(true, 'CLEAN')).toEqual({ tag: 'clean', quarantine: false });
  });

  it('infected files are quarantined and tagged infected (P5-02 AC)', () => {
    expect(decideOutcome(true, 'INFECTED')).toEqual({ tag: 'infected', quarantine: true });
  });

  it('magic mismatch is FAILED and quarantined, regardless of the scan (P5-02 AC)', () => {
    expect(decideOutcome(false, 'CLEAN')).toEqual({ tag: 'failed', quarantine: true });
    expect(decideOutcome(false, 'INFECTED')).toEqual({ tag: 'failed', quarantine: true });
  });

  it('scanner errors quarantine as failed — never downloadable on doubt (FR-123)', () => {
    expect(decideOutcome(true, 'ERROR')).toEqual({ tag: 'failed', quarantine: true });
  });
});

describe('quarantineKeyFor', () => {
  it('mirrors the attachments key under quarantine/', () => {
    expect(quarantineKeyFor('attachments/a1/u1')).toBe('quarantine/a1/u1');
  });

  it('refuses keys outside the attachments prefix', () => {
    expect(() => quarantineKeyFor('quarantine/a1/u1')).toThrow(/unexpected key/);
  });
});

describe('clamResultFromExitCode', () => {
  it('maps 0/1/other per the clamscan contract', () => {
    expect(clamResultFromExitCode(0)).toBe('CLEAN');
    expect(clamResultFromExitCode(1)).toBe('INFECTED');
    expect(clamResultFromExitCode(2)).toBe('ERROR');
    expect(clamResultFromExitCode(null)).toBe('ERROR');
  });
});
