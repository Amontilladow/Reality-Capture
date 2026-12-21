import { IsArray, IsBoolean, IsEmail, IsObject, IsOptional, IsString, IsUUID, MaxLength, MinLength, ArrayMaxSize } from 'class-validator';

export class CreateRequestDto {
  @IsString() @MaxLength(60) typeSlug: string;
  @IsOptional() @IsUUID() projectId?: string | null;
  @IsObject() data: Record<string, unknown>;
}
export class EditRequestDto { @IsObject() data: Record<string, unknown>; }
export class DecisionDto {
  @IsOptional() @IsString() @MaxLength(1000) comment?: string;
  @IsOptional() @IsString() @MaxLength(2000) fulfilNotes?: string;
}
export class HrDataDto { @IsObject() hr: Record<string, unknown>; }
export class CreateTypeDto {
  @IsString() @MinLength(2) @MaxLength(120) name: string;
  @IsArray() @ArrayMaxSize(30) fields: unknown[];
  @IsArray() @ArrayMaxSize(8) chain: unknown[];
}
export class UpdateTypeDto {
  @IsOptional() @IsString() @MinLength(2) @MaxLength(120) name?: string;
  @IsOptional() @IsBoolean() isActive?: boolean;
  @IsOptional() @IsArray() @ArrayMaxSize(30) fields?: unknown[];
  @IsOptional() @IsArray() @ArrayMaxSize(8) chain?: unknown[];
}
export class RoleHoldersDto { @IsArray() @ArrayMaxSize(20) @IsEmail({}, { each: true }) emails: string[]; }
export class ProjectDirectorsDto { @IsArray() @ArrayMaxSize(10) @IsUUID('all', { each: true }) userIds: string[]; }
export class ProfileDto {
  @IsOptional() @IsString() @MaxLength(40) employeeNo?: string;
  @IsOptional() @IsString() @MaxLength(120) designation?: string;
  @IsOptional() @IsString() @MaxLength(120) department?: string;
  @IsOptional() @IsString() @MaxLength(120) trade?: string;
  @IsOptional() @IsString() @MaxLength(10) joinDate?: string;
  @IsOptional() @IsString() @MaxLength(50) mobile?: string;
}
export class SignatureDto { @IsString() @MaxLength(100_000) dataUrl: string; }
