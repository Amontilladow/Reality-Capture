import { ArrayMaxSize, ArrayNotEmpty, IsArray, IsUUID } from 'class-validator';

export const BULK_DOWNLOAD_MAX_DRAWINGS = 25;

export class BulkDownloadSiteDrawingsDto {
  @IsArray() @ArrayNotEmpty() @ArrayMaxSize(BULK_DOWNLOAD_MAX_DRAWINGS) @IsUUID('4', { each: true })
  ids: string[];
}
