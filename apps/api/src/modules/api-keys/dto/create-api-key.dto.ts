import { ArrayMaxSize, ArrayNotEmpty, IsArray, IsNotEmpty, IsString, IsUUID, MaxLength } from 'class-validator';

export class CreateApiKeyDto {
  @IsString() @IsNotEmpty() @MaxLength(255)
  name: string;

  // Phase 2: project-level scope is mandatory for new keys (owner decision, 3 Dec 2026). The key can
  // only ever read these projects. Each must belong to the caller's company.
  @IsArray() @ArrayNotEmpty() @ArrayMaxSize(500) @IsUUID('all', { each: true })
  projectIds: string[];
}
