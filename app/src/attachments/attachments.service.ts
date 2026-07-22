import { HttpStatus, Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { AuditService } from '../audit/audit.service';
import { AppProblem, PROBLEM_TYPES } from '../common/errors/problem';
import { PrismaService } from '../prisma/prisma.service';
import { PRESIGN_EXPIRY_SECONDS, S3Service } from '../s3/s3.service';
import {
  ALLOWED_CONTENT_TYPES,
  AttachmentDto,
  CreateAttachmentBody,
  CreateAttachmentResult,
  MAX_ATTACHMENTS_PER_ASSET,
} from './attachment-dtos';

interface AttachmentRow {
  id: string;
  asset_id: string;
  original_filename: string;
  content_type: string;
  size_bytes: string;
  scan_status: string;
  context: string;
  uploaded_by: string;
  created_at: Date;
}

function toDto(row: AttachmentRow): AttachmentDto {
  return {
    id: row.id,
    assetId: row.asset_id,
    originalFilename: row.original_filename,
    contentType: row.content_type,
    sizeBytes: Number(row.size_bytes),
    scanStatus: row.scan_status as AttachmentDto['scanStatus'],
    context: row.context as AttachmentDto['context'],
    uploadedBy: row.uploaded_by,
    createdAt: row.created_at.toISOString(),
  };
}

/**
 * Attachment upload intents (P5-01, FR-120–122, D§12). The API never
 * receives file bytes: it validates the declared metadata, reserves a
 * PENDING metadata row, and hands back a 5-minute presigned PUT for the
 * non-guessable key `attachments/{asset_id}/{uuid}` (FR-122). Type/size/
 * count limits are enforced here — before presigning — per FR-121.
 */
@Injectable()
export class AttachmentsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly s3: S3Service,
    private readonly audit: AuditService,
  ) {}

  async listForAsset(assetId: string): Promise<AttachmentDto[]> {
    const res = await this.prisma.query(
      `SELECT id, asset_id, original_filename, content_type, size_bytes,
              scan_status, context, uploaded_by, created_at
         FROM attachments
        WHERE asset_id = $1 AND deleted_at IS NULL
        ORDER BY created_at DESC`,
      [assetId],
    );
    return (res.rows as AttachmentRow[]).map(toDto);
  }

  async create(assetId: string, body: CreateAttachmentBody): Promise<CreateAttachmentResult> {
    if (!(ALLOWED_CONTENT_TYPES as readonly string[]).includes(body.contentType)) {
      throw new AppProblem(
        PROBLEM_TYPES.ATTACHMENT_TYPE_NOT_ALLOWED,
        'File type not allowed',
        HttpStatus.BAD_REQUEST,
        'Allowed types: PDF, PNG, JPG/JPEG, HEIC, DOCX, XLSX, TXT, CSV (FR-121).',
      );
    }

    const actorId = this.audit.currentActorId();
    if (!actorId) {
      throw new AppProblem(PROBLEM_TYPES.UNAUTHORIZED, 'Not signed in', HttpStatus.UNAUTHORIZED);
    }
    // Key is UUID-based and never derived from user input (FR-122). Minted
    // app-side so the row insert and the presign see the same key.
    const s3Key = `attachments/${assetId}/${randomUUID()}`;

    const row = await this.prisma.transaction(async (client) => {
      // Lock the parent row: serializes concurrent uploads to one asset so
      // the FR-121 count cap cannot be raced past, and 404s unknown assets.
      const asset = await client.query('SELECT id FROM assets WHERE id = $1 FOR UPDATE', [assetId]);
      if (asset.rowCount === 0) {
        throw new AppProblem(PROBLEM_TYPES.NOT_FOUND, 'Asset not found', HttpStatus.NOT_FOUND);
      }

      const count = await client.query(
        'SELECT count(*)::int AS n FROM attachments WHERE asset_id = $1 AND deleted_at IS NULL',
        [assetId],
      );
      if ((count.rows[0] as { n: number }).n >= MAX_ATTACHMENTS_PER_ASSET) {
        throw new AppProblem(
          PROBLEM_TYPES.ATTACHMENT_LIMIT_EXCEEDED,
          'Attachment limit reached',
          HttpStatus.CONFLICT,
          `An asset can have at most ${MAX_ATTACHMENTS_PER_ASSET} attachments (FR-121).`,
        );
      }

      const inserted = await client.query(
        `INSERT INTO attachments
           (asset_id, s3_key, original_filename, content_type, size_bytes, uploaded_by)
         VALUES ($1, $2, $3, $4, $5, $6)
         RETURNING id, asset_id, original_filename, content_type, size_bytes,
                   scan_status, context, uploaded_by, created_at`,
        [assetId, s3Key, body.filename, body.contentType, body.sizeBytes, actorId],
      );
      const created = inserted.rows[0] as AttachmentRow;

      await this.audit.record(client, {
        action: 'attachment.create',
        entityType: 'attachment',
        entityId: created.id,
        after: {
          assetId,
          filename: body.filename,
          contentType: body.contentType,
          sizeBytes: body.sizeBytes,
        },
      });
      return created;
    });

    const url = await this.s3.presignUpload(s3Key, body.contentType, body.sizeBytes);
    return {
      attachment: toDto(row),
      upload: {
        url,
        method: 'PUT',
        expiresInSeconds: PRESIGN_EXPIRY_SECONDS,
        headers: { 'Content-Type': body.contentType },
      },
    };
  }
}
