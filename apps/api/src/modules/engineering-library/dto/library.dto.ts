import { ArrayMaxSize, IsArray, IsInt, IsOptional, IsString, IsUUID, Matches, Max, MaxLength, Min, MinLength } from 'class-validator';
import { Type } from 'class-transformer';

export class LibraryUploadUrlDto {
  @IsString() @MinLength(1) @MaxLength(255) filename: string;
  @IsOptional() @IsString() @MaxLength(150) contentType?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) declaredSizeBytes?: number;
}

export class RegisterLibraryDocumentDto {
  @IsString() @MaxLength(512) storageKey: string;
  @IsString() @MinLength(1) @MaxLength(255) originalFilename: string;
  @IsOptional() @IsString() @MaxLength(150) contentType?: string;
  @IsString() @MinLength(1) @MaxLength(300) title: string;
  @IsOptional() @IsString() @MaxLength(5000) description?: string;
  @IsOptional() @IsUUID() categoryId?: string;
  @IsOptional() @IsArray() @ArrayMaxSize(20) @IsString({ each: true }) @MaxLength(40, { each: true }) tags?: string[];
}

/** Metadata only. There is deliberately no field for file content, storage key, uploader or permissions. */
export class UpdateLibraryDocumentDto {
  @IsOptional() @IsString() @MinLength(1) @MaxLength(300) title?: string;
  @IsOptional() @IsString() @MaxLength(5000) description?: string;
  @IsOptional() @IsUUID() categoryId?: string;
  @IsOptional() @IsArray() @ArrayMaxSize(20) @IsString({ each: true }) @MaxLength(40, { each: true }) tags?: string[];
}

export class AddLibraryVersionDto {
  @IsString() @MaxLength(512) storageKey: string;
  @IsString() @MinLength(1) @MaxLength(255) originalFilename: string;
  @IsOptional() @IsString() @MaxLength(150) contentType?: string;
}

export class CreateLibraryCategoryDto {
  @IsString() @MinLength(2) @MaxLength(120) name: string;
}

export class ListLibraryQueryDto {
  @IsOptional() @IsString() @MaxLength(200) search?: string;
  @IsOptional() @IsUUID() categoryId?: string;
  @IsOptional() @IsString() @MaxLength(40) tag?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) page?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) perPage?: number;
  @IsOptional() @Matches(/^(true|false)$/) includeDeleted?: string;
}
