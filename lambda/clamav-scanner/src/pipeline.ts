/**
 * Pure decision logic for the scan pipeline (P5-02, FR-123, D§12 steps
 * 3–4), separated from AWS I/O so it unit-tests without mocks.
 *
 * Tagging contract with the P5-03 sweep:
 *   - CLEAN     → object stays at `attachments/...`, tagged scan=clean
 *   - INFECTED  → object moved to `quarantine/...`, tagged scan=infected
 *   - FAILED    → object moved to `quarantine/...`, tagged scan=failed
 * The sweep reads tags at the original key first; on 404 it checks the
 * mirrored quarantine key. Quarantined objects are unreadable to everyone
 * but the scanner role (bucket policy, P1-08).
 */

export type ClamResult = 'CLEAN' | 'INFECTED' | 'ERROR';

export interface ScanOutcome {
  tag: 'clean' | 'infected' | 'failed';
  quarantine: boolean;
}

/** FR-123: infected *or* failed-validation files are never downloadable —
 *  both leave the readable prefix. Magic mismatch is checked first; a
 *  file that fails validation is FAILED even if ClamAV would also flag it. */
export function decideOutcome(magicOk: boolean, clam: ClamResult): ScanOutcome {
  if (!magicOk) return { tag: 'failed', quarantine: true };
  if (clam === 'INFECTED') return { tag: 'infected', quarantine: true };
  if (clam === 'ERROR') return { tag: 'failed', quarantine: true };
  return { tag: 'clean', quarantine: false };
}

/** `attachments/{asset_id}/{uuid}` → `quarantine/{asset_id}/{uuid}`. */
export function quarantineKeyFor(key: string): string {
  if (!key.startsWith('attachments/')) {
    throw new Error(`unexpected key outside attachments/ prefix: ${key}`);
  }
  return `quarantine/${key.slice('attachments/'.length)}`;
}

/** clamscan exit codes: 0 clean, 1 infected, anything else is an error. */
export function clamResultFromExitCode(code: number | null): ClamResult {
  if (code === 0) return 'CLEAN';
  if (code === 1) return 'INFECTED';
  return 'ERROR';
}
