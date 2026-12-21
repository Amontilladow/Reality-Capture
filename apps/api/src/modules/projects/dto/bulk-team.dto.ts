import { ArrayMaxSize, ArrayMinSize, ArrayUnique, IsArray, IsIn, IsOptional, IsString, IsUUID, ValidateIf } from 'class-validator';

// Several people in one action (pilot round 1, item 6). Same rules as the one-at-a-time routes, applied together.
export class BulkAddMembersDto {
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(100) @ArrayUnique() @IsUUID('all', { each: true }) userIds: string[];
  /** Applied to people who are new to the project; an existing member's role is never changed here. */
  @IsOptional() @IsIn(['viewer', 'project_lead']) role?: 'viewer' | 'project_lead';
  /** The organization on this project every added person belongs to (validated against the slot list). */
  @IsOptional() @IsString() organizationSlot?: string;
}

export class BulkSetOrganizationDto {
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(100) @ArrayUnique() @IsUUID('all', { each: true }) userIds: string[];
  /** null removes their organization designation. */
  @ValidateIf((_, v) => v !== null) @IsString() slot: string | null;
}
