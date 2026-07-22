import {
  ALLOWED_CONTENT_TYPES,
  createAttachmentSchema,
  MAX_ATTACHMENT_BYTES,
} from './attachment-dtos';

describe('createAttachmentSchema (P5-01, FR-121)', () => {
  const valid = { filename: 'receipt.pdf', contentType: 'application/pdf', sizeBytes: 1024 };

  it('accepts a valid intent and the exact 25 MB boundary', () => {
    expect(createAttachmentSchema.safeParse(valid).success).toBe(true);
    expect(
      createAttachmentSchema.safeParse({ ...valid, sizeBytes: MAX_ATTACHMENT_BYTES }).success,
    ).toBe(true);
  });

  it('rejects sizes over 25 MB, zero, negative, and non-integers', () => {
    for (const sizeBytes of [MAX_ATTACHMENT_BYTES + 1, 0, -5, 10.5]) {
      expect(createAttachmentSchema.safeParse({ ...valid, sizeBytes }).success).toBe(false);
    }
  });

  it('rejects unknown fields (strict) and empty/overlong filenames', () => {
    expect(createAttachmentSchema.safeParse({ ...valid, s3Key: 'x' }).success).toBe(false);
    expect(createAttachmentSchema.safeParse({ ...valid, filename: '' }).success).toBe(false);
    expect(createAttachmentSchema.safeParse({ ...valid, filename: 'a'.repeat(256) }).success).toBe(
      false,
    );
  });

  it('covers every FR-121 type in the allow-list', () => {
    // PDF, PNG, JPG/JPEG, HEIC, DOCX, XLSX, TXT, CSV — exactly eight.
    expect(ALLOWED_CONTENT_TYPES).toHaveLength(8);
  });
});
