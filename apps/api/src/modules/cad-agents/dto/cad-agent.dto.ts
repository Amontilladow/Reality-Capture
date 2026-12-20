import { Type } from 'class-transformer';
import {
  ArrayMaxSize, IsArray, IsBoolean, IsIn, IsInt, IsNotEmpty, IsObject, IsOptional, IsString, IsUUID, Length, Matches, Max,
  MaxLength, Min, ValidateNested,
} from 'class-validator';
import { CAD_OUTPUT_KINDS } from '../cad-agent.constants';

const SHA256 = /^[a-f0-9]{64}$/;

// ── Agent → M4OS ────────────────────────────────────────────────────────────

/** What the workstation reports about itself. Operational facts only: no activity, apps or window titles. */
export class CadAgentFactsDto {
  @IsString() @IsNotEmpty() @MaxLength(255) name!: string;
  @IsOptional() @IsString() @MaxLength(50) agentVersion?: string;
  @IsOptional() @IsString() @MaxLength(100) osVersion?: string;
  @IsOptional() @IsString() @MaxLength(100) autocadProduct?: string;
  @IsOptional() @IsString() @MaxLength(50) autocadVersion?: string;
  @IsOptional() @IsString() @MaxLength(500) accoreconsolePath?: string;
  @IsOptional() @IsBoolean() accoreconsoleFound?: boolean;
  @IsOptional() @Matches(SHA256) qcToolSha256?: string;
}

export class EnrollCadAgentDto extends CadAgentFactsDto {
  @IsString() @Length(8, 40) code!: string;
}

export class CadHeartbeatDto extends CadAgentFactsDto {
  @IsIn(['AVAILABLE', 'BUSY', 'UNAVAILABLE', 'UNHEALTHY']) availability!: 'AVAILABLE' | 'BUSY' | 'UNAVAILABLE' | 'UNHEALTHY';
  @IsOptional() @IsString() @MaxLength(50) @Matches(/^[A-Z_]+$/) availabilityReason?: string;
  @IsOptional() @IsInt() @Min(0) @Max(100) cpuLoadPct?: number;
  @IsOptional() @IsInt() @Min(0) memoryAvailableMb?: number;
  /** Results of the local health check (booleans and short codes, e.g. { trustedPath: true, tempWritable: true }). */
  @IsOptional() @IsObject() health?: Record<string, unknown>;
}

export class CadClaimDto {
  /** Computed on the workstation from the configured idle minutes. A boolean only; nothing about activity is sent or kept. */
  @IsBoolean() idle!: boolean;
}

export class CadLeaseDto {
  @IsUUID() leaseToken!: string;
}

export class CadProgressDto extends CadLeaseDto {
  @IsOptional() @IsIn(['CONVERTING', 'RUNNING_QC', 'UPLOADING']) status?: 'CONVERTING' | 'RUNNING_QC' | 'UPLOADING';
  /** Short operational detail: exit code, duration, step name. */
  @IsOptional() @IsObject() detail?: Record<string, unknown>;
}

export class CadUploadUrlsDto extends CadLeaseDto {
  @IsArray() @ArrayMaxSize(10) @IsString({ each: true }) @MaxLength(200, { each: true })
  files!: string[];
}

export class CadOutputDto {
  @IsIn(CAD_OUTPUT_KINDS as unknown as string[]) kind!: (typeof CAD_OUTPUT_KINDS)[number];
  @IsString() @IsNotEmpty() @MaxLength(200) name!: string;
  @IsString() @IsNotEmpty() @MaxLength(1000) storageKey!: string;
  @Matches(SHA256) sha256!: string;
  @IsInt() @Min(0) sizeBytes!: number;
}

export class CadCompleteDto extends CadLeaseDto {
  @IsArray() @ArrayMaxSize(10) @ValidateNested({ each: true }) @Type(() => CadOutputDto)
  outputs!: CadOutputDto[];
  @IsOptional() @IsString() @MaxLength(50) autocadVersion?: string;
  @IsOptional() @Matches(SHA256) qcToolSha256?: string;
  /** Exit codes, durations, the console summaries the agent kept. */
  @IsOptional() @IsObject() execution?: Record<string, unknown>;
}

export const CAD_FAILURE_REASONS = [
  'INPUT_DOWNLOAD_FAILED', 'INPUT_HASH_MISMATCH', 'CONVERSION_FAILED', 'DWG_NOT_CREATED', 'DWG_WRONG_FORMAT', 'QC_FAILED',
  'QC_REPORT_MISSING', 'TIMEOUT', 'AUTOCAD_CRASHED', 'AGENT_NOT_READY', 'AGENT_RESTARTED', 'UPLOAD_FAILED', 'OTHER',
] as const;
export type CadFailureReason = (typeof CAD_FAILURE_REASONS)[number];

export class CadFailDto extends CadLeaseDto {
  @IsIn(CAD_FAILURE_REASONS as unknown as string[]) reason!: CadFailureReason;
  @IsString() @MaxLength(2000) message!: string;
  /** false = retrying the same input cannot help; the job fails now. */
  @IsBoolean() retryable!: boolean;
  @IsOptional() @IsObject() execution?: Record<string, unknown>;
}

// ── Admin / engineer → M4OS ─────────────────────────────────────────────────

export class CreateEnrollmentCodeDto {
  @IsOptional() @IsString() @MaxLength(200) label?: string;
}

export class RevokeCadAgentDto {
  @IsOptional() @IsString() @MaxLength(500) reason?: string;
}

export class CadAgentPolicyDto {
  @IsOptional() @Matches(/^(([01]\d|2[0-3]):[0-5]\d)?$/) workingHoursStart?: string;
  @IsOptional() @Matches(/^(([01]\d|2[0-3]):[0-5]\d)?$/) workingHoursEnd?: string;
  @IsOptional() @IsArray() @ArrayMaxSize(7) @IsInt({ each: true }) @Min(0, { each: true }) @Max(6, { each: true }) workingDays?: number[];
  @IsOptional() @IsInt() @Min(0) @Max(240) idleMinutes?: number;
  @IsOptional() @IsInt() @Min(0) @Max(86400) preferIdleGraceSeconds?: number;
  @IsOptional() @IsInt() @Min(256) @Max(262144) minFreeMemoryMb?: number;
  @IsOptional() @IsInt() @Min(10) @Max(100) maxCpuLoadPct?: number;
}

export class UpdateCadAgentDto {
  @IsOptional() @IsBoolean() enabled?: boolean;
  @IsOptional() @ValidateNested() @Type(() => CadAgentPolicyDto) policy?: CadAgentPolicyDto;
}

export class CreateCadJobsDto {
  /** Prepared outputs (paths inside the GIS job package) to send. Empty = every prepared DXF of the job. */
  @IsOptional() @IsArray() @ArrayMaxSize(50) @IsString({ each: true }) outputPaths?: string[];
}
