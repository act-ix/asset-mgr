import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  Put,
} from '@nestjs/common';
import { z } from 'zod';
import { ALL_ROLES, Roles } from '../auth/roles.decorator';
import { ZodValidationPipe } from '../common/validation/zod-validation.pipe';
import {
  AssignCategoryBody,
  assignCategorySchema,
  BulkScheduleBody,
  BulkScheduleResult,
  bulkScheduleSchema,
  CreateScheduleBody,
  createScheduleSchema,
  SCHEDULE_CATEGORIES,
  ScheduleDto,
  UpdateScheduleBody,
  updateScheduleSchema,
} from './schedule-dtos';
import { SchedulesService } from './schedules.service';

const categoryParam = z.enum(SCHEDULE_CATEGORIES);

/**
 * Depreciation schedule CRUD (P4-09, FR-112 #1/#6, D§6.2): reads for every
 * role (the asset detail shows the effective schedule); writes App Admin
 * only (FR-165 System Settings). Responses include usage so the settings
 * UI (P8-05) can show what blocks an archive.
 */
@Controller('schedules')
export class SchedulesController {
  constructor(private readonly schedules: SchedulesService) {}

  @Get()
  @Roles(...ALL_ROLES)
  async list(): Promise<{ items: ScheduleDto[] }> {
    return { items: await this.schedules.list() };
  }

  @Get(':id')
  @Roles(...ALL_ROLES)
  async findById(@Param('id', new ZodValidationPipe(z.uuid())) id: string): Promise<ScheduleDto> {
    return this.schedules.findById(id);
  }

  @Post()
  @Roles('APP_ADMIN')
  async create(
    @Body(new ZodValidationPipe(createScheduleSchema)) body: CreateScheduleBody,
  ): Promise<ScheduleDto> {
    return this.schedules.create(body);
  }

  @Patch(':id')
  @Roles('APP_ADMIN')
  async update(
    @Param('id', new ZodValidationPipe(z.uuid())) id: string,
    @Body(new ZodValidationPipe(updateScheduleSchema)) patch: UpdateScheduleBody,
  ): Promise<ScheduleDto> {
    return this.schedules.update(id, patch);
  }

  @Post(':id/archive')
  @HttpCode(HttpStatus.OK) // mutates in place — nothing is created
  @Roles('APP_ADMIN')
  async archive(@Param('id', new ZodValidationPipe(z.uuid())) id: string): Promise<ScheduleDto> {
    return this.schedules.archive(id);
  }
}

/** One-per-category assignment (FR-112 #2, FR-180 #7): App Admin only. */
@Roles('APP_ADMIN')
@Controller('settings/category-schedules')
export class CategorySchedulesController {
  constructor(private readonly schedules: SchedulesService) {}

  @Get(':category')
  async get(
    @Param('category', new ZodValidationPipe(categoryParam)) category: string,
  ): Promise<{ assignment: Awaited<ReturnType<SchedulesService['getCategoryAssignment']>> }> {
    return { assignment: await this.schedules.getCategoryAssignment(category) };
  }

  @Put(':category')
  async assign(
    @Param('category', new ZodValidationPipe(categoryParam)) category: string,
    @Body(new ZodValidationPipe(assignCategorySchema)) body: AssignCategoryBody,
  ): Promise<{ ok: true }> {
    await this.schedules.assignCategory(category, body);
    return { ok: true };
  }

  @Delete(':category')
  async clear(
    @Param('category', new ZodValidationPipe(categoryParam)) category: string,
  ): Promise<{ ok: true }> {
    await this.schedules.clearCategory(category);
    return { ok: true };
  }
}

/** Bulk apply/clear from the asset list (FR-112 #2): HR or App Admin. */
@Controller('assets/bulk')
export class BulkScheduleController {
  constructor(private readonly schedules: SchedulesService) {}

  @Post('schedule')
  @HttpCode(HttpStatus.OK) // batch mutation of existing assets
  @Roles('HR_ADMIN', 'APP_ADMIN')
  async bulk(
    @Body(new ZodValidationPipe(bulkScheduleSchema)) body: BulkScheduleBody,
  ): Promise<BulkScheduleResult> {
    return this.schedules.bulkApply(body);
  }
}
