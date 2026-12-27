import { IsString, IsOptional, IsUUID, IsDateString, MinLength, MaxLength, IsIn } from 'class-validator';
import { PRIORITY_LEVELS, type CreateSnagItemInput, type PriorityLevel } from '@engineeringos/types';

export class CreateSnagItemDto implements CreateSnagItemInput {
  @IsString() @MinLength(3) @MaxLength(500)
  title: string;

  @IsOptional() @IsString() description?: string;
  @IsOptional() @IsString() location?: string;
  @IsOptional() @IsString() trade?: string;
  @IsOptional() @IsIn(PRIORITY_LEVELS) priority?: PriorityLevel;
  @IsOptional() @IsUUID() assignedTo?: string;
  @IsOptional() @IsDateString() dueDate?: string;
  @IsOptional() @IsUUID() locationId?: string;
  @IsOptional() @IsUUID() buildingId?: string;
  @IsOptional() @IsUUID() levelId?: string;
}
