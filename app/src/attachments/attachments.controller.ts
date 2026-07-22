import { Body, Controller, Delete, Get, HttpCode, HttpStatus, Param, Post } from '@nestjs/common';
import { z } from 'zod';
import { ALL_ROLES, Roles } from '../auth/roles.decorator';
import { ZodValidationPipe } from '../common/validation/zod-validation.pipe';
import {
  AttachmentDto,
  CreateAttachmentBody,
  CreateAttachmentResult,
  createAttachmentSchema,
} from './attachment-dtos';
import { AttachmentsService } from './attachments.service';

/**
 * Attachment upload intents (P5-01, FR-120–122, D§6.2/§12). Uploads are
 * HR/App Admin only (FR-120, FR-165); every role can list metadata (the
 * asset detail shows attachments — downloads get their own authz in P5-04).
 */
@Controller('assets/:assetId/attachments')
export class AttachmentsController {
  constructor(private readonly attachments: AttachmentsService) {}

  @Get()
  @Roles(...ALL_ROLES)
  async list(
    @Param('assetId', new ZodValidationPipe(z.uuid())) assetId: string,
  ): Promise<{ items: AttachmentDto[] }> {
    return { items: await this.attachments.listForAsset(assetId) };
  }

  @Post()
  @Roles('HR_ADMIN', 'APP_ADMIN')
  async create(
    @Param('assetId', new ZodValidationPipe(z.uuid())) assetId: string,
    @Body(new ZodValidationPipe(createAttachmentSchema)) body: CreateAttachmentBody,
  ): Promise<CreateAttachmentResult> {
    return this.attachments.create(assetId, body);
  }
}

/**
 * Attachment-scoped routes (P5-04, FR-122/123, D§6.2/§12): download URLs
 * for every role (POST so the presigned URL never lands in access logs or
 * URL history — NFR-201); delete for HR/App Admin (soft delete + immediate
 * S3 removal, NFR-207).
 */
@Controller('attachments')
export class AttachmentActionsController {
  constructor(private readonly attachments: AttachmentsService) {}

  @Post(':id/download-url')
  @HttpCode(HttpStatus.OK) // issues a URL for an existing object — nothing created
  @Roles(...ALL_ROLES)
  async downloadUrl(
    @Param('id', new ZodValidationPipe(z.uuid())) id: string,
  ): Promise<{ url: string; expiresInSeconds: number }> {
    return this.attachments.downloadUrl(id);
  }

  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @Roles('HR_ADMIN', 'APP_ADMIN')
  async remove(@Param('id', new ZodValidationPipe(z.uuid())) id: string): Promise<void> {
    await this.attachments.remove(id);
  }
}
