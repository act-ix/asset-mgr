import { Body, Controller, Get, Put } from '@nestjs/common';
import { z } from 'zod';
import { moneySchema } from '../assets/asset-dtos';
import { Roles } from '../auth/roles.decorator';
import { ZodValidationPipe } from '../common/validation/zod-validation.pipe';
import {
  ApplicationSettingsService,
  type ApplicationSettings,
} from './application-settings.service';

export const putApplicationSettingsSchema = z
  .object({
    // DEC-01: global lifecycle duration, editable; FR-112 bounds 1–120.
    lifecycleMonths: z.number().int().min(1).max(120),
    // DEC-02: global residual value in USD.
    residualValue: moneySchema,
    // Valid offsets are the D§5.1 label vocabulary (FR-142):
    // 6/3/2/1 months before, and 0 = at the event date.
    notificationIntervals: z
      .array(z.union([z.literal(6), z.literal(3), z.literal(2), z.literal(1), z.literal(0)]))
      .nonempty()
      .refine((arr) => new Set(arr).size === arr.length, 'intervals must be unique'),
    // USD only in v1 (FR-180 #5); the field exists so more are additive.
    currency: z.literal('USD'),
  })
  .strict();
export type PutApplicationSettings = z.infer<typeof putApplicationSettingsSchema>;

export const applicationSettingsSchema = z
  .object({
    lifecycleMonths: z.number().int(),
    residualValue: z.string(),
    notificationIntervals: z.array(z.number().int()),
    currency: z.string(),
    sessionTimeoutMinutes: z.number().int(),
  })
  .strict();

/** Application settings (P8-05, FR-180 #5, AC-12). App Admin only. */
@Controller('settings/application')
export class ApplicationSettingsController {
  constructor(private readonly service: ApplicationSettingsService) {}

  @Get()
  @Roles('APP_ADMIN')
  get(): Promise<ApplicationSettings> {
    return this.service.get();
  }

  @Put()
  @Roles('APP_ADMIN')
  put(
    @Body(new ZodValidationPipe(putApplicationSettingsSchema)) body: PutApplicationSettings,
  ): Promise<ApplicationSettings> {
    return this.service.update(body);
  }
}
