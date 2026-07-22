import { describe, expect, it } from 'vitest';
import { magicBytesMatch } from './magic';

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00]);
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);
const PDF = Buffer.from('%PDF-1.7\n%âãÏÓ', 'latin1');
const ZIP = Buffer.from('PK\x03\x04rest-of-zip', 'latin1');
const HEIC = Buffer.concat([
  Buffer.from([0x00, 0x00, 0x00, 0x18]),
  Buffer.from('ftypheic', 'latin1'),
]);
const TEXT = Buffer.from('serial,model,price\nABC123,ThinkPad,1200.00\n');
// The EICAR test string is plain ASCII — it passes the text magic check
// and must be caught by the ClamAV pass instead (P5-02 AC).
const EICAR_ISH = Buffer.from('X5O!P%@AP[4\\PZX54(P^)7CC)7}$...');

const DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

describe('magicBytesMatch (FR-123 — content, not extension)', () => {
  it('accepts each FR-121 type with its real signature', () => {
    expect(magicBytesMatch('application/pdf', PDF)).toBe(true);
    expect(magicBytesMatch('image/png', PNG)).toBe(true);
    expect(magicBytesMatch('image/jpeg', JPEG)).toBe(true);
    expect(magicBytesMatch('image/heic', HEIC)).toBe(true);
    expect(magicBytesMatch(DOCX, ZIP)).toBe(true);
    expect(magicBytesMatch(XLSX, ZIP)).toBe(true);
    expect(magicBytesMatch('text/plain', TEXT)).toBe(true);
    expect(magicBytesMatch('text/csv', TEXT)).toBe(true);
    expect(magicBytesMatch('text/plain', EICAR_ISH)).toBe(true);
  });

  it('rejects mismatched declarations (the P5-02 AC case)', () => {
    // A PNG uploaded with a PDF declaration — and vice versa.
    expect(magicBytesMatch('application/pdf', PNG)).toBe(false);
    expect(magicBytesMatch('image/png', PDF)).toBe(false);
    // Binary content declared as text (NUL bytes).
    expect(magicBytesMatch('text/csv', PNG)).toBe(false);
    // ZIP declared as an image.
    expect(magicBytesMatch('image/jpeg', ZIP)).toBe(false);
  });

  it('rejects types outside the FR-121 allow-list outright', () => {
    expect(magicBytesMatch('application/x-msdownload', Buffer.from('MZ...'))).toBe(false);
    expect(magicBytesMatch('', TEXT)).toBe(false);
  });

  it('handles content-type parameters and case', () => {
    expect(magicBytesMatch('text/csv; charset=utf-8', TEXT)).toBe(true);
    expect(magicBytesMatch('Image/PNG', PNG)).toBe(true);
  });

  it('tolerates a UTF-8 sample cut mid-codepoint', () => {
    const emoji = Buffer.from('data,note\n1,café 🎉');
    expect(magicBytesMatch('text/csv', emoji.subarray(0, emoji.length - 1))).toBe(true);
  });

  it('rejects HEIC without an ftyp brand and JPEG that is too short', () => {
    expect(magicBytesMatch('image/heic', Buffer.from('nothing-here'))).toBe(false);
    expect(magicBytesMatch('image/jpeg', Buffer.from([0xff]))).toBe(false);
  });
});
