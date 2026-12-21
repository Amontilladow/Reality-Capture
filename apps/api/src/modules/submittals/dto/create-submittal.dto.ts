import { IsString, IsOptional, IsUUID, IsDateString, MinLength, MaxLength, IsIn } from 'class-validator';
import { PRIORITY_LEVELS, type PriorityLevel } from '@engineeringos/types';

export class CreateSubmittalDto {
  @IsString() @MinLength(3) @MaxLength(500)
  title: string;

  @IsOptional() @IsString() specSection?: string;
  @IsOptional() @IsString() description?: string;
  @IsOptional() @IsIn(PRIORITY_LEVELS) priority?: PriorityLevel;
  @IsOptional() @IsString() discipline?: string;
  @IsOptional() @IsString() revision?: string;
  @IsOptional() @IsUUID() assignedTo?: string;
  @IsOptional() @IsDateString() dueDate?: string;
}
