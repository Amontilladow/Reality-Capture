import { IsNumber, IsOptional, IsPositive, IsString, MaxLength, ValidateIf } from 'class-validator';

export class CoverUploadUrlDto {
  @IsString() @MaxLength(255) filename: string;
  @IsNumber() @IsPositive() sizeBytes: number;
}

// storageKey null removes the photo.
export class SetCoverDto {
  @IsOptional() @ValidateIf((_o, v) => v !== null) @IsString() @MaxLength(500) storageKey: string | null;
}
