import { IsInt, IsOptional, IsString, IsUUID, MaxLength, Min, MinLength, Matches } from 'class-validator';
import { Type } from 'class-transformer';

const NAME_RE = /^[^\\/\u0000-\u001f]+$/; // no path separators or control characters in a display name

export class VaultUploadUrlDto {
  @IsString() @MinLength(1) @MaxLength(255) filename: string;
  @IsOptional() @IsString() @MaxLength(150) contentType?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) declaredSizeBytes?: number;
}
export class VaultRegisterFileDto {
  @IsString() @MaxLength(512) storageKey: string;
  @IsString() @MinLength(1) @MaxLength(255) originalFilename: string;
  @IsOptional() @IsString() @MaxLength(150) contentType?: string;
  @IsOptional() @IsString() @MinLength(1) @MaxLength(255) @Matches(NAME_RE) name?: string;
  @IsOptional() @IsUUID() folderId?: string;
  @IsOptional() @IsString() @MaxLength(5000) notes?: string;
}
export class VaultUpdateFileDto {
  @IsOptional() @IsString() @MinLength(1) @MaxLength(255) @Matches(NAME_RE) name?: string;
  @IsOptional() @IsString() @MaxLength(5000) notes?: string;
  /** null moves to the root; omitted leaves it alone. */
  @IsOptional() @IsUUID() folderId?: string | null;
}
export class VaultCreateFolderDto {
  @IsString() @MinLength(1) @MaxLength(255) @Matches(NAME_RE) name: string;
  @IsOptional() @IsUUID() parentId?: string;
}
export class VaultUpdateFolderDto {
  @IsOptional() @IsString() @MinLength(1) @MaxLength(255) @Matches(NAME_RE) name?: string;
  @IsOptional() @IsUUID() parentId?: string | null;
}
