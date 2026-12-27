import { IsString, IsOptional, MaxLength, IsIn } from 'class-validator';
import { OmitType } from '@nestjs/swagger';
import type { QaInspectionStatus, UpdateQaInspectionInput } from '@engineeringos/types';
import { CreateQaInspectionDto } from './create-qa-inspection.dto';

// Every field CreateQaInspectionDto already marks optional is inherited with
// its validators unchanged. title and checklist are re-declared: create also
// requires a @MinLength on each, update does not.
export class UpdateQaInspectionDto extends OmitType(CreateQaInspectionDto, ['title', 'checklist'] as const) implements UpdateQaInspectionInput {
  @IsOptional() @IsString() @MaxLength(500) title?: string;
  @IsOptional() @IsString() checklist?: string;
  @IsOptional() @IsString() findings?: string;
  @IsOptional() @IsIn(['scheduled', 'in_progress', 'passed', 'passed_with_exceptions', 'failed', 'void']) status?: QaInspectionStatus;
}
