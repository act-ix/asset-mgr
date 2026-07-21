import { Body, Controller, Get, Param, Patch, Post, Query } from '@nestjs/common';
import { z } from 'zod';
import { ALL_ROLES, Roles } from '../auth/roles.decorator';
import { ZodValidationPipe } from '../common/validation/zod-validation.pipe';
import { ManufacturerDto, ManufacturersService } from './manufacturers.service';

const CATEGORIES = ['SMARTPHONE', 'TABLET', 'LAPTOP', 'DESKTOP'] as const;

/** Whitelisted query params (D§6.1): unknown params rejected by .strict(). */
const listQuerySchema = z.object({ category: z.enum(CATEGORIES).optional() }).strict();
type ListQuery = z.infer<typeof listQuerySchema>;

const createSchema = z
  .object({
    name: z.string().trim().min(1).max(120),
    categories: z.array(z.enum(CATEGORIES)).nonempty(),
    sortOrder: z.number().int().min(0).max(1000).optional(),
  })
  .strict();
type CreateBody = z.infer<typeof createSchema>;

const updateSchema = z
  .object({
    name: z.string().trim().min(1).max(120).optional(),
    categories: z.array(z.enum(CATEGORIES)).nonempty().optional(),
    sortOrder: z.number().int().min(0).max(1000).optional(),
    active: z.boolean().optional(),
  })
  .strict()
  .refine((patch) => Object.keys(patch).length > 0, { message: 'empty patch' });
type UpdateBody = z.infer<typeof updateSchema>;

/**
 * Dropdown source (P4-02, FR-102): active manufacturers, filterable by
 * category. Readable by every role — any user who can see asset filters
 * needs the list; management is the settings controller below (FR-165).
 */
@Roles(...ALL_ROLES)
@Controller('manufacturers')
export class ManufacturersController {
  constructor(private readonly manufacturers: ManufacturersService) {}

  @Get()
  async list(
    @Query(new ZodValidationPipe(listQuerySchema)) query: ListQuery,
  ): Promise<{ items: ManufacturerDto[] }> {
    return { items: await this.manufacturers.listActive(query.category) };
  }
}

/**
 * Manufacturer management in System Settings (FR-102, FR-165: App Admin
 * only). Add/edit/deactivate; no DELETE — deactivated entries disappear
 * from new-asset dropdowns but stay on existing assets.
 */
@Roles('APP_ADMIN')
@Controller('settings/manufacturers')
export class ManufacturerSettingsController {
  constructor(private readonly manufacturers: ManufacturersService) {}

  @Get()
  async list(): Promise<{ items: ManufacturerDto[] }> {
    return { items: await this.manufacturers.listAll() };
  }

  @Post()
  async create(
    @Body(new ZodValidationPipe(createSchema)) body: CreateBody,
  ): Promise<ManufacturerDto> {
    return this.manufacturers.create(body);
  }

  @Patch(':id')
  async update(
    @Param('id', new ZodValidationPipe(z.uuid())) id: string,
    @Body(new ZodValidationPipe(updateSchema)) body: UpdateBody,
  ): Promise<ManufacturerDto> {
    return this.manufacturers.update(id, body);
  }
}
