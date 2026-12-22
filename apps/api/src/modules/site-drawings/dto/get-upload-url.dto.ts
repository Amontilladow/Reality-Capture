import { IsIn, IsNotEmpty, IsOptional, IsString } from 'class-validator';
import { DOCUMENT_CATEGORIES } from '@engineeringos/types';

export class GetSiteDrawingUploadUrlDto {
  @IsString() @IsNotEmpty()
  filename!: string;

  // Decides which file types are accepted (Site Drawings: PDF only). Omitted = Site Drawings.
  @IsOptional() @IsIn(DOCUMENT_CATEGORIES as unknown as string[])
  documentCategory?: string;
}
