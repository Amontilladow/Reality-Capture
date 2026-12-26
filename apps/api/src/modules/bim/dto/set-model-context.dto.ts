import { IsOptional, IsUUID, ValidateIf } from 'class-validator';

export class SetModelContextDto {
  // null clears the value.
  @IsOptional() @ValidateIf((o) => o.buildingId !== null) @IsUUID() buildingId?: string | null;
  @IsOptional() @ValidateIf((o) => o.levelId !== null) @IsUUID() levelId?: string | null;
}
