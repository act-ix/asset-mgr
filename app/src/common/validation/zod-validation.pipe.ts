import { HttpStatus, Injectable, PipeTransform } from '@nestjs/common';
import { ZodError, ZodType } from 'zod';
import { AppProblem, FieldError, PROBLEM_TYPES } from '../errors/problem';

function toFieldErrors(error: ZodError): FieldError[] {
  return error.issues.map((issue) => ({
    field: issue.path.join('.') || '(root)',
    message: issue.message,
  }));
}

/**
 * zod validation pipe (D§4.2): schemas must be built with `.strict()` so
 * unknown fields are rejected; IDs validated as UUIDs before hitting the ORM.
 * Failures render as problem-details with field-level errors (NFR-215 #1).
 */
@Injectable()
export class ZodValidationPipe implements PipeTransform {
  constructor(private readonly schema: ZodType) {}

  transform(value: unknown): unknown {
    const result = this.schema.safeParse(value);
    if (!result.success) {
      throw new AppProblem(
        PROBLEM_TYPES.VALIDATION_FAILED,
        'Request validation failed',
        HttpStatus.BAD_REQUEST,
        'One or more fields failed validation.',
        toFieldErrors(result.error),
      );
    }
    return result.data;
  }
}
