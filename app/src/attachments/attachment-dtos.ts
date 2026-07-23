import { z } from 'zod';

/** FR-121: 25 MB ceiling, enforced before presigning and by DB CHECK. */
export const MAX_ATTACHMENT_BYTES = 26_214_400;
/** FR-121: at most 20 live attachments per asset. */
export const MAX_ATTACHMENTS_PER_ASSET = 20;

/**
 * FR-121 allow-list — declared MIME types only; magic-byte verification
 * against the declared type happens in the ClamAV Lambda (FR-123, P5-02).
 */
export const ALLOWED_CONTENT_TYPES = [
  'application/pdf',
  'image/png',
  'image/jpeg',
  'image/heic',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document', // DOCX
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', // XLSX
  'text/plain',
  'text/csv',
] as const;

export type AllowedContentType = (typeof ALLOWED_CONTENT_TYPES)[number];

/**
 * Upload intent (D§12 step 1): declared metadata only — the file itself
 * goes browser→S3 via the presigned PUT. `.strict()` per D§4.2.
 */
export const createAttachmentSchema = z
  .object({
    filename: z.string().trim().min(1).max(255),
    contentType: z.string().min(1).max(255),
    sizeBytes: z
      .number()
      .int()
      .positive()
      .max(MAX_ATTACHMENT_BYTES, `file exceeds the 25 MB limit (FR-121)`),
    /** DECOMMISSION marks receipts/certificates from the P8-01 workflow. */
    context: z.enum(['ASSET', 'DECOMMISSION']).default('ASSET'),
  })
  .strict();

export type CreateAttachmentBody = z.infer<typeof createAttachmentSchema>;

/**
 * Metadata row as returned to clients. The raw S3 key never leaves the
 * server — clients only ever see presigned URLs (FR-122).
 */
export const attachmentSchema = z.object({
  id: z.uuid(),
  assetId: z.uuid(),
  originalFilename: z.string(),
  contentType: z.string(),
  sizeBytes: z.number().int(),
  scanStatus: z.enum(['PENDING', 'CLEAN', 'INFECTED', 'FAILED']),
  context: z.enum(['ASSET', 'DECOMMISSION']),
  uploadedBy: z.uuid(),
  createdAt: z.iso.datetime(),
});

export type AttachmentDto = z.infer<typeof attachmentSchema>;

/** POST /assets/{id}/attachments response (D§12 step 1). */
export const createAttachmentResultSchema = z.object({
  attachment: attachmentSchema,
  upload: z.object({
    url: z.url(),
    method: z.literal('PUT'),
    expiresInSeconds: z.number().int(),
    // Signed headers the browser must echo exactly on the PUT.
    headers: z.object({ 'Content-Type': z.string() }),
  }),
});

export type CreateAttachmentResult = z.infer<typeof createAttachmentResultSchema>;
