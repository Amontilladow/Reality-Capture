import { IsBoolean, IsOptional, IsString, IsUUID, MaxLength } from 'class-validator';

// Optional name and category for the package made by one upload. Both may be omitted or cleared.
export class SetDrawingPackageDetailsDto {
  @IsOptional() @IsString() @MaxLength(200)
  name?: string | null;

  @IsOptional() @IsUUID('4')
  categoryId?: string | null;
}

export class CreatePackageCategoryDto {
  @IsString() @MaxLength(120)
  name!: string;

  @IsOptional() @IsString() @MaxLength(120)
  groupName?: string;
}

export class UpdatePackageCategoryDto {
  @IsOptional() @IsString() @MaxLength(120)
  name?: string;

  @IsOptional() @IsString() @MaxLength(120)
  groupName?: string;

  @IsOptional() @IsBoolean()
  isActive?: boolean;
}
