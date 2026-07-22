import { Body, Controller, Get, Param, Patch, Post, Query } from '@nestjs/common';
import { z } from 'zod';
import { ALL_ROLES, Roles } from '../auth/roles.decorator';
import { ZodValidationPipe } from '../common/validation/zod-validation.pipe';
import {
  AssetDetail,
  AssetListResponse,
  CreateAssetBody,
  createAssetSchema,
  ListAssetsQuery,
  listAssetsQuerySchema,
  UpdateAssetBody,
  updateAssetSchema,
} from './asset-dtos';
import { AssetsService } from './assets.service';

/**
 * Asset CRUD API (P4-04, FR-100–111, D§6.2). Reads for every role; writes
 * for HR/App Admin (FR-165, AC-01). No DELETE route exists — decommission
 * (P8-01) is the only exit. All params/bodies validated by strict zod.
 */
@Controller('assets')
export class AssetsController {
  constructor(private readonly assets: AssetsService) {}

  @Get()
  @Roles(...ALL_ROLES)
  async list(
    @Query(new ZodValidationPipe(listAssetsQuerySchema)) query: ListAssetsQuery,
  ): Promise<AssetListResponse> {
    return this.assets.list(query);
  }

  @Post()
  @Roles('HR_ADMIN', 'APP_ADMIN')
  async create(
    @Body(new ZodValidationPipe(createAssetSchema)) body: CreateAssetBody,
  ): Promise<AssetDetail> {
    return this.assets.create(body);
  }

  @Get(':id')
  @Roles(...ALL_ROLES)
  async findById(@Param('id', new ZodValidationPipe(z.uuid())) id: string): Promise<AssetDetail> {
    return this.assets.findById(id);
  }

  @Patch(':id')
  @Roles('HR_ADMIN', 'APP_ADMIN')
  async update(
    @Param('id', new ZodValidationPipe(z.uuid())) id: string,
    @Body(new ZodValidationPipe(updateAssetSchema)) patch: UpdateAssetBody,
  ): Promise<AssetDetail> {
    return this.assets.update(id, patch);
  }
}
