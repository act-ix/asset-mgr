/**
 * Magic-byte verification against the declared content type (FR-123: file
 * content is validated by magic bytes, never extension alone). The allowed
 * types mirror the FR-121 upload allow-list exactly — anything else is a
 * mismatch by definition (the API should never have presigned it).
 */

const HEIC_BRANDS = ['heic', 'heix', 'hevc', 'heif', 'mif1', 'msf1'];

function isPdf(head: Buffer): boolean {
  return head.subarray(0, 5).toString('latin1') === '%PDF-';
}

function isPng(head: Buffer): boolean {
  return head.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
}

function isJpeg(head: Buffer): boolean {
  return head.length >= 3 && head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff;
}

function isHeic(head: Buffer): boolean {
  // ISO-BMFF: [4-byte box size]"ftyp"[4-byte major brand].
  if (head.length < 12 || head.subarray(4, 8).toString('latin1') !== 'ftyp') return false;
  return HEIC_BRANDS.includes(head.subarray(8, 12).toString('latin1'));
}

function isZip(head: Buffer): boolean {
  // OOXML (DOCX/XLSX) containers are ZIP archives — PK\x03\x04. Telling
  // DOCX from XLSX needs the central directory (end of file); the ClamAV
  // pass covers the whole body, so container-level verification is the
  // FR-123 magic-byte check for these two types.
  return head.subarray(0, 4).equals(Buffer.from([0x50, 0x4b, 0x03, 0x04]));
}

function isPlainText(head: Buffer): boolean {
  // TXT/CSV have no magic number; require the sample to be NUL-free and
  // valid UTF-8 — binary payloads renamed to .csv fail both. The sample
  // may cut a multi-byte sequence at the end, so retry with up to three
  // trailing bytes trimmed before declaring a mismatch.
  if (head.includes(0)) return false;
  const decoder = new TextDecoder('utf-8', { fatal: true });
  for (let trim = 0; trim <= 3 && trim < head.length; trim += 1) {
    try {
      decoder.decode(head.subarray(0, head.length - trim));
      return true;
    } catch {
      // keep trimming
    }
  }
  return false;
}

const CHECKS: Record<string, (head: Buffer) => boolean> = {
  'application/pdf': isPdf,
  'image/png': isPng,
  'image/jpeg': isJpeg,
  'image/heic': isHeic,
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': isZip,
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': isZip,
  'text/plain': isPlainText,
  'text/csv': isPlainText,
};

/**
 * True when the file's leading bytes are consistent with the declared
 * content type. Unknown declared types always fail — the upload API
 * whitelist should have rejected them (FR-121).
 */
export function magicBytesMatch(declaredContentType: string, head: Buffer): boolean {
  const check = CHECKS[declaredContentType.toLowerCase().split(';')[0]?.trim() ?? ''];
  return check !== undefined && check(head);
}
