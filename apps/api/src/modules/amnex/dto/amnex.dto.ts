import { Type } from 'class-transformer';
import {
  ArrayMaxSize, IsArray, IsBoolean, IsIn, IsInt, IsISO8601, IsNotEmpty, IsNumber, IsObject, IsOptional, IsString, IsUUID, Matches, Max,
  MaxLength, Min, ValidateNested,
} from 'class-validator';
import {
  ACTION_SOURCES, ACTION_STATUSES, ACTION_TYPES, AMNEX_ENTITIES, ASSESSMENT_KINDS, CHECK_TYPES, CONTROL_LEVELS,
  FINDING_SEVERITIES, HAZARD_CATEGORIES, HAZARD_KINDS, HAZARD_STATUSES, INCIDENT_STATUSES, INCIDENT_TYPES,
  type ActionSource, type ActionStatus, type ActionType, type AmnexEntity, type AssessmentKind, type CheckType, type ControlLevel,
  type FindingSeverity, type HazardCategory, type HazardKind, type HazardStatus, type IncidentStatus, type IncidentType,
} from '@engineeringos/types';

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;

class ControlDto {
  @IsIn(CONTROL_LEVELS) level: ControlLevel;
  @IsString() @IsNotEmpty() @MaxLength(500) description: string;
  @IsOptional() @IsString() @MaxLength(200) owner?: string;
}

class PlaceDto {
  @IsOptional() @IsUUID() locationId?: string | null;
  @IsOptional() @IsString() @MaxLength(200) area?: string | null;
  @IsOptional() @IsUUID() contractorId?: string | null;
}

export class RequestIdDto {
  /** Sent by the screen so a double tap or a retry creates one record. */
  @IsOptional() @IsUUID() clientRequestId?: string;
}

export class NoteDto { @IsOptional() @IsString() @MaxLength(2000) note?: string }

export class HazardDto extends PlaceDto {
  @IsOptional() @IsUUID() clientRequestId?: string;
  @IsIn(HAZARD_KINDS) kind: HazardKind;
  @IsString() @IsNotEmpty() @MaxLength(200) title: string;
  @IsOptional() @IsString() @MaxLength(4000) description?: string;
  @IsIn(HAZARD_CATEGORIES) category: HazardCategory;
  @IsOptional() @IsString() @MaxLength(200) activity?: string | null;
  @IsInt() @Min(1) @Max(5) likelihood: number;
  @IsInt() @Min(1) @Max(5) severity: number;
  @IsOptional() @IsInt() @Min(1) @Max(5) residualLikelihood?: number | null;
  @IsOptional() @IsInt() @Min(1) @Max(5) residualSeverity?: number | null;
  @IsOptional() @IsArray() @ArrayMaxSize(30) @ValidateNested({ each: true }) @Type(() => ControlDto) controls?: ControlDto[];
  @IsOptional() @IsUUID() responsibleId?: string | null;
  @IsOptional() @Matches(DATE) reviewDate?: string | null;
}

class AssessmentRowDto {
  @IsString() @MaxLength(500) step: string;
  @IsString() @IsNotEmpty() @MaxLength(500) hazard: string;
  @IsInt() @Min(1) @Max(5) likelihood: number;
  @IsInt() @Min(1) @Max(5) severity: number;
  @IsArray() @ArrayMaxSize(20) @ValidateNested({ each: true }) @Type(() => ControlDto) controls: ControlDto[];
  @IsInt() @Min(1) @Max(5) residualLikelihood: number;
  @IsInt() @Min(1) @Max(5) residualSeverity: number;
}

export class AssessmentDto {
  @IsOptional() @IsUUID() clientRequestId?: string;
  @IsIn(ASSESSMENT_KINDS) kind: AssessmentKind;
  @IsString() @IsNotEmpty() @MaxLength(200) title: string;
  @IsOptional() @IsString() @MaxLength(200) activity?: string | null;
  @IsOptional() @IsUUID() locationId?: string | null;
  @IsOptional() @IsUUID() contractorId?: string | null;
  @IsOptional() @Matches(DATE) reviewDate?: string | null;
  @IsArray() @ArrayMaxSize(100) @ValidateNested({ each: true }) @Type(() => AssessmentRowDto) rows: AssessmentRowDto[];
}

class ShowIfDto {
  @IsString() @MaxLength(40) item: string;
  @IsIn(['pass', 'fail', 'na']) equals: 'pass' | 'fail' | 'na';
}
class ChecklistItemDto {
  // Lower case, digits and hyphens only: item ids become JSON keys, which the database driver would otherwise rewrite.
  @Matches(/^[a-z0-9-]{1,40}$/) id: string;
  @IsOptional() @IsString() @MaxLength(100) section?: string;
  @IsString() @IsNotEmpty() @MaxLength(300) label: string;
  @IsIn(CHECK_TYPES) type: CheckType;
  @IsOptional() required?: boolean;
  @IsOptional() @IsArray() @ArrayMaxSize(30) @IsString({ each: true }) options?: string[];
  @IsOptional() @ValidateNested() @Type(() => ShowIfDto) showIf?: ShowIfDto;
}
export class TemplateDto {
  @IsString() @IsNotEmpty() @MaxLength(200) name: string;
  @IsArray() @ArrayMaxSize(200) @ValidateNested({ each: true }) @Type(() => ChecklistItemDto) items: ChecklistItemDto[];
}

export class StartInspectionDto extends PlaceDto {
  @IsOptional() @IsUUID() clientRequestId?: string;
  @IsUUID() templateId: string;
}
export class SaveInspectionDto extends PlaceDto {
  /** Keyed by checklist item id; each entry is checked against the checklist by the service. */
  @IsObject() answers: Record<string, unknown>;
}
export class SubmitInspectionDto { @IsString() @IsNotEmpty() @MaxLength(200) signedName: string }

class PersonDto {
  @IsString() @IsNotEmpty() @MaxLength(200) name: string;
  @IsOptional() @IsString() @MaxLength(200) role?: string;
  @IsOptional() @IsString() @MaxLength(200) employer?: string;
  @IsOptional() @IsString() @MaxLength(1000) injury?: string;
}
class TimelineDto {
  @IsString() @MaxLength(40) at: string;
  @IsString() @IsNotEmpty() @MaxLength(1000) event: string;
}
class InvestigationDto {
  @IsArray() @ArrayMaxSize(20) @IsString({ each: true }) team: string[];
  @IsArray() @ArrayMaxSize(100) @ValidateNested({ each: true }) @Type(() => TimelineDto) timeline: TimelineDto[];
  @IsArray() @ArrayMaxSize(7) @IsString({ each: true }) @MaxLength(1000, { each: true }) fiveWhys: string[];
  @IsString() @MaxLength(4000) rootCause: string;
  @IsArray() @ArrayMaxSize(20) @IsString({ each: true }) @MaxLength(500, { each: true }) contributingFactors: string[];
}

export class IncidentDto extends PlaceDto {
  @IsOptional() @IsUUID() clientRequestId?: string;
  @IsIn(INCIDENT_TYPES) type: IncidentType;
  @IsInt() @Min(1) @Max(5) severity: number;
  @IsOptional() @IsInt() @Min(1) @Max(5) potentialSeverity?: number | null;
  @IsString() @IsNotEmpty() @MaxLength(200) title: string;
  @IsString() @IsNotEmpty() @MaxLength(8000) description: string;
  @IsISO8601() occurredAt: string;
  @IsOptional() @IsString() @MaxLength(4000) immediateActions?: string | null;
  @IsOptional() @IsInt() @Min(0) @Max(36500) lostDays?: number;
  @IsOptional() @IsInt() @Min(0) @Max(36500) restrictedDays?: number;
  @IsOptional() @IsBoolean() firstAidGiven?: boolean;
  @IsOptional() @IsISO8601() authorityNotifiedAt?: string | null;
  @IsOptional() @IsString() @MaxLength(100) authorityReference?: string | null;
  @IsOptional() @IsArray() @ArrayMaxSize(50) @ValidateNested({ each: true }) @Type(() => PersonDto) persons?: PersonDto[];
  @IsOptional() @IsArray() @ArrayMaxSize(50) @ValidateNested({ each: true }) @Type(() => PersonDto) witnesses?: PersonDto[];
  @IsOptional() @ValidateNested() @Type(() => InvestigationDto) investigation?: InvestigationDto;
}

export class ActionDto extends RequestIdDto {
  @IsIn(ACTION_SOURCES) sourceType: ActionSource;
  @IsOptional() @IsUUID() sourceId?: string | null;
  @IsString() @IsNotEmpty() @MaxLength(300) title: string;
  @IsOptional() @IsString() @MaxLength(4000) description?: string | null;
  @IsIn(ACTION_TYPES) actionType: ActionType;
  @IsIn(FINDING_SEVERITIES) priority: FindingSeverity;
  @IsOptional() @IsUUID() assigneeId?: string | null;
  @IsOptional() @IsUUID() contractorId?: string | null;
  @IsOptional() @Matches(DATE) dueDate?: string | null;
}

export class MatrixDto {
  @IsArray() @ArrayMaxSize(5) @IsString({ each: true }) @IsNotEmpty({ each: true }) @MaxLength(40, { each: true }) likelihood: string[];
  @IsArray() @ArrayMaxSize(5) @IsString({ each: true }) @IsNotEmpty({ each: true }) @MaxLength(40, { each: true }) severity: string[];
  @IsInt() @Min(2) @Max(25) medium: number;
  @IsInt() @Min(2) @Max(25) high: number;
  @IsInt() @Min(2) @Max(25) critical: number;
}

export class ManHoursDto {
  @Matches(MONTH) month: string;
  @IsOptional() @IsUUID() contractorId?: string | null;
  /** Zero removes the figure. */
  @IsNumber({ maxDecimalPlaces: 1 }) @Min(0) @Max(100_000_000) hours: number;
}

export class FileTargetDto {
  @IsIn(AMNEX_ENTITIES) entityType: AmnexEntity;
  @IsUUID() entityId: string;
  @IsString() @IsNotEmpty() @MaxLength(255) fileName: string;
}
export class FileRegisterDto extends FileTargetDto {
  @IsString() @IsNotEmpty() @MaxLength(1000) storageKey: string;
  @IsOptional() @IsString() @MaxLength(500) note?: string;
}

export class HazardQueryDto {
  @IsOptional() @IsIn(HAZARD_STATUSES) status?: HazardStatus;
  @IsOptional() @IsIn(HAZARD_KINDS) kind?: HazardKind;
  @IsOptional() @IsUUID() contractorId?: string;
}
export class IncidentQueryDto {
  @IsOptional() @IsIn(INCIDENT_STATUSES) status?: IncidentStatus;
  @IsOptional() @IsIn(INCIDENT_TYPES) type?: IncidentType;
}
export class ActionQueryDto {
  @IsOptional() @IsIn(ACTION_STATUSES) status?: ActionStatus;
  @IsOptional() @IsIn(['true', 'false']) mine?: string;
  @IsOptional() @IsIn(['true', 'false']) overdue?: string;
  @IsOptional() @IsUUID() sourceId?: string;
}
export class DashboardQueryDto {
  @IsOptional() @Matches(MONTH) from?: string;
  @IsOptional() @Matches(MONTH) to?: string;
  @IsOptional() @IsUUID() contractorId?: string;
  @IsOptional() @IsUUID() buildingId?: string;
  @IsOptional() @IsUUID() levelId?: string;
  @IsOptional() @IsUUID() locationId?: string;
  @IsOptional() @IsString() @MaxLength(200) area?: string;
}
