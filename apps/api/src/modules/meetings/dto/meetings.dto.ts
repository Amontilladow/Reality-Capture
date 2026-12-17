import { ArrayMaxSize, ArrayMinSize, IsArray, IsDateString, IsInt, IsOptional, IsString, IsUUID, Matches, Max, MaxLength, Min, MinLength } from 'class-validator';

export class CreateMeetingDto {
  @IsUUID() projectId!: string;
  @IsString() @MinLength(1) @MaxLength(200) title!: string;
  @IsOptional() @IsString() @MaxLength(2000) description?: string;
  @IsOptional() @IsDateString() scheduledFor?: string;
}

export class JoinByCodeDto {
  @IsString() @Matches(/^[a-z0-9-]{6,20}$/i) code!: string;
}

export class CreateInvitationDto {
  // Hours until the guest link stops working. Required: a guest link never lives forever.
  @IsInt() @Min(1) @Max(24 * 30) expiresInHours!: number;
  @IsOptional() @IsString() @MaxLength(200) label?: string;
  @IsOptional() @IsInt() @Min(1) @Max(500) maxUses?: number;
}

export class GuestJoinDto {
  @IsString() @MinLength(2) @MaxLength(60) displayName!: string;
}

export class InviteMembersDto {
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(50) @IsUUID('all', { each: true }) userIds!: string[];
}

export class ProjectRoomDto {
  @IsUUID() projectId!: string;
}
