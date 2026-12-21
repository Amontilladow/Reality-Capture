import { Type } from 'class-transformer';
import {
  ArrayMaxSize, IsArray, IsDateString, IsIn, IsOptional, IsString, IsUUID, Length, MaxLength, ValidateNested,
} from 'class-validator';

export class EnrollWorkforceAgentDto {
  @IsString() @Length(4, 40) code: string;
  @IsOptional() @IsString() @MaxLength(255) hostname?: string;
  @IsOptional() @IsString() @MaxLength(50) agentVersion?: string;
  @IsOptional() @IsString() @MaxLength(100) osVersion?: string;
}

export class WorkforceAgentHeartbeatDto {
  @IsOptional() @IsString() @MaxLength(50) agentVersion?: string;
}

// The agent's own activity item: the same fields as IngestActivityItemDto minus deviceId, which the
// server takes from the device token instead of trusting the body.
export class WorkforceAgentActivityDto {
  @IsOptional() @IsString() @MaxLength(255) clientEventId?: string;
  @IsString() @MaxLength(255) applicationNameRaw: string;
  @IsIn(['ACTIVE', 'IDLE']) activityType: 'ACTIVE' | 'IDLE';
  @IsOptional() @IsString() @MaxLength(500) windowTitle?: string;
  @IsDateString() startedAt: string;
  @IsDateString() endedAt: string;
}

export class WorkforceAgentActivitiesDto {
  @IsArray() @ArrayMaxSize(500) @ValidateNested({ each: true }) @Type(() => WorkforceAgentActivityDto)
  activities: WorkforceAgentActivityDto[];
}

export class WorkforceAgentRecordScreenshotDto {
  @IsString() @MaxLength(500) storageKey: string;
  @IsDateString() capturedAt: string;
}

export class CreateWorkforceEnrollmentCodeDto {
  @IsUUID() userId: string;
}
