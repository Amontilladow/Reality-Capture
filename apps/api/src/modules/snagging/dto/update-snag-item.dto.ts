import { IsString, IsOptional, IsUUID, IsDateString, MaxLength, IsIn } from 'class-validator';
import { PRIORITY_LEVELS, type PriorityLevel } from '@engineeringos/types';

export class UpdateSnagItemDto {
  @IsOptional() @IsString() @MaxLength(500) title?: string;
  @IsOptional() @IsString() description?: string;
  @IsOptional() @IsString() location?: string;
  @IsOptional() @IsString() trade?: string;
  @IsOptional() @IsIn(PRIORITY_LEVELS) priority?: PriorityLevel;
  @IsOptional() @IsIn(['open', 'fixed', 'verified', 'void']) status?: string;
  @IsOptional() @IsUUID() assignedTo?: string;
  @IsOptional() @IsDateString() dueDate?: string;
  @IsOptional() @IsUUID() locationId?: string;
  @IsOptional() @IsUUID() buildingId?: string;
  @IsOptional() @IsUUID() levelId?: string;
}
