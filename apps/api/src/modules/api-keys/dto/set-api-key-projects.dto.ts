import { ArrayMaxSize, ArrayNotEmpty, IsArray, IsUUID } from 'class-validator';

// Replaces the key's project list. Also converts a legacy company-wide key to a scoped key.
export class SetApiKeyProjectsDto {
  @IsArray() @ArrayNotEmpty() @ArrayMaxSize(500) @IsUUID('all', { each: true })
  projectIds: string[];
}
