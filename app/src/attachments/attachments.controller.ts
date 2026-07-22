import { Body, Controller, Get, Param, Post } from '@nestjs/common';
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
