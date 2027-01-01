import { NEXUS_DISCIPLINES, type NexusDiscipline } from '@engineeringos/types';
import { Type } from 'class-transformer';
import { ArrayMaxSize, ArrayNotEmpty, IsArray, IsBoolean, IsIn, IsInt, IsNumber, IsOptional, IsString, IsUUID, Length, Matches, Max, MaxLength, Min } from 'class-validator';

const STAGE_KEY = /^[a-z0-9_]{1,20}$/;
const DATE = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
const GUID = /^[0-9A-Za-z_$]{22}$/;

export class NexusUploadUrlDto { @IsString() @Length(1, 255) fileName!: string }
export class NexusImportScheduleDto {
  @IsString() @Length(1, 512) storageKey!: string;
  @IsString() @Length(1, 255) fileName!: string;
  @IsOptional() @IsString() @MaxLength(255) name?: string;
}
export class NexusImportBoqDto {
  @IsString() @Length(1, 512) storageKey!: string;
  @IsString() @Length(1, 255) fileName!: string;
  @IsOptional() @Matches(/^[A-Za-z]{3}$/) currency?: string;
}
export class NexusProgressDto {
  @IsString() @Length(1, 100) activityCode!: string;
  @Matches(DATE) asOf!: string;
  @IsNumber() @Min(0) @Max(100) pct!: number;
  @IsOptional() @Matches(DATE) actualStart?: string;
  @IsOptional() @Matches(DATE) actualFinish?: string;
  @IsOptional() @IsString() @MaxLength(1000) note?: string;
}
export class NexusSeriesDto { @IsUUID() previousModelId!: string }
export class NexusElementQueryDto {
  @IsOptional() @IsString() @MaxLength(100) search?: string;
  @IsOptional() @IsString() @MaxLength(100) ifcType?: string;
  @IsOptional() @IsString() @MaxLength(255) storey?: string;
  @IsOptional() @IsIn(['mapped', 'unmapped']) mapped?: 'mapped' | 'unmapped';
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) page?: number;
}
export class NexusLinkDto {
  @IsUUID() modelId!: string;
  @IsArray() @ArrayNotEmpty() @ArrayMaxSize(2000) @Matches(GUID, { each: true }) guids!: string[];
}
export class NexusLinkBoqDto extends NexusLinkDto {
  @IsString() @Length(1, 100) itemNo!: string;
  @IsString() @Length(1, 255) quantityName!: string;
}
export class NexusLinkActivityDto extends NexusLinkDto { @IsString() @Length(1, 100) activityCode!: string }
export class NexusRuleDto {
  @IsString() @Length(1, 100) itemNo!: string;
  @IsString() @Length(1, 255) quantityName!: string;
  @IsOptional() @IsNumber() @Min(0.000000001) @Max(1_000_000_000) factor?: number;
  @IsOptional() @IsNumber() @Min(0) deduction?: number;
  @IsOptional() @IsNumber() @Min(0) addition?: number;
  @IsOptional() @IsString() @MaxLength(1000) note?: string;
  @IsOptional() @Matches(STAGE_KEY) stage?: string;
}
export class NexusAdjustmentDto {
  @IsString() @Length(1, 100) itemNo!: string;
  @IsUUID() linkId!: string;
  @IsNumber() @Min(0) @Max(1_000_000_000_000) adjustedQty!: number;
  @IsString() @Length(3, 1000) reason!: string;
}
export class NexusExecutedDto {
  @IsString() @Length(1, 100) itemNo!: string;
  @Matches(DATE) period!: string;
  @IsNumber() @Min(-1_000_000_000_000) @Max(1_000_000_000_000) quantity!: number;
  @IsOptional() @IsString() @MaxLength(1000) note?: string;
}
export class NexusReviewDto {
  @IsBoolean() approve!: boolean;
  @IsOptional() @IsString() @MaxLength(1000) note?: string;
}
export class NexusMarkStageDto extends NexusLinkDto {
  @Matches(STAGE_KEY) stage!: string;
  @Matches(STAGE_KEY) groupKey!: string;
  @Matches(DATE) doneOn!: string;
  @IsOptional() @IsInt() @Min(1) @Max(100) partPct?: number;
  @IsOptional() @IsBoolean() remove?: boolean;
}
export class NexusModelRefDto { @IsUUID() modelId!: string }
export class NexusDisciplineDto { @IsIn(NEXUS_DISCIPLINES) discipline!: NexusDiscipline }
export class NexusStageSharesDto {
  @Matches(STAGE_KEY) group!: string;
  @IsArray() @ArrayMaxSize(8) stages!: Array<{ key?: string; label: string; share: number }>;
}
export class NexusBuildingDto { @IsOptional() @IsUUID() buildingId?: string | null }
export class NexusCopyLinksDto {
  @IsUUID() fromModelId!: string;
  @IsOptional() @IsString() @MaxLength(40) find?: string;
  @IsOptional() @IsString() @MaxLength(40) replace?: string;
  @IsOptional() @IsBoolean() preview?: boolean;
}
