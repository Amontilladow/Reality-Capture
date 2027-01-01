import { IsNumber, IsPositive, IsString } from 'class-validator';

export class CompanyLogoUploadUrlDto {
  @IsString() filename: string;
  @IsNumber() @IsPositive() sizeBytes: number;
}

export class CompanyLogoDto {
  @IsString() storageKey: string;
}
