import { IsNumber, IsPositive, IsString, MaxLength } from 'class-validator';

export class FormaUploadUrlDto {
  @IsString() @MaxLength(200) filename: string;
  @IsNumber() @IsPositive() sizeBytes: number;
}

export class FormaFileDto {
  @IsString() storageKey: string;
}
