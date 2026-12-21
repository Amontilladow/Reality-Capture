import { IsInt, IsNotEmpty, IsOptional, IsPositive, IsString, Matches, MaxLength } from 'class-validator';

export class GetConvertUploadUrlDto {
  @IsString() @IsNotEmpty() @MaxLength(255)
  filename!: string;

  // The browser's File.size: client-reported, so only an early refusal; runConversion() checks the stored object.
  @IsOptional() @IsInt() @IsPositive()
  declaredSizeBytes?: number;
}

export class RunConversionDto {
  @IsString() @IsNotEmpty()
  storageKey!: string;

  @IsString() @IsNotEmpty() @MaxLength(255)
  filename!: string;

  @IsString() @Matches(/^[a-z0-9_]{1,24}$/)
  target!: string;
}
