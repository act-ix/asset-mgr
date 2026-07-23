import { Body, Controller, Get, Param, Patch, Post, Req } from '@nestjs/common';
import type { Request } from 'express';
import { z } from 'zod';
import { ALL_ROLES, Roles } from '../auth/roles.decorator';
import { ZodValidationPipe } from '../common/validation/zod-validation.pipe';
import {
  DecommissionDetail,
  DecommissionPatch,
  decommissionPatchSchema,
  DecommissionRequest,
  decommissionRequestSchema,
} from './decommission-dtos';
import { DecommissionsService } from './decommissions.service';

/**
 * Decommission API (P8-01, FR-150–156, D§6.2/§8):
 * - `POST /assets/{id}/decommission` — HR/App Admin guided workflow, all
 *   three branches, one transaction with the FR-155 freeze.
 * - `GET /assets/{id}/decommission` — record for the read-only asset view;
 *   buyer contact omitted for View Only (NFR-207).
 * - `PATCH /decommissions/{id}` — App Admin-only audited corrections
 *   (FR-154); event-date changes re-freeze the book value.
 */
@Controller()
export class DecommissionsController {
  constructor(private readonly decommissions: DecommissionsService) {}

  @Post('assets/:id/decommission')
  @Roles('HR_ADMIN', 'APP_ADMIN')
  async decommission(
    @Param('id', new ZodValidationPipe(z.uuid())) id: string,
    @Body(new ZodValidationPipe(decommissionRequestSchema)) body: DecommissionRequest,
  ): Promise<DecommissionDetail> {
    return this.decommissions.decommission(id, body);
  }

  @Get('assets/:id/decommission')
  @Roles(...ALL_ROLES)
  async getByAsset(
    @Param('id', new ZodValidationPipe(z.uuid())) id: string,
    @Req() req: Request,
  ): Promise<DecommissionDetail> {
    return this.decommissions.getByAsset(id, req.session.role ?? '');
  }

  @Patch('decommissions/:id')
  @Roles('APP_ADMIN')
  async correct(
    @Param('id', new ZodValidationPipe(z.uuid())) id: string,
    @Body(new ZodValidationPipe(decommissionPatchSchema)) patch: DecommissionPatch,
  ): Promise<DecommissionDetail> {
    return this.decommissions.correct(id, patch);
  }
}
