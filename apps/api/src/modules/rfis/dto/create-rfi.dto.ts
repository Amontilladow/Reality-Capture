import { IsString, IsOptional, IsUUID, IsDateString, IsBoolean, IsNumber, MinLength, MaxLength, IsIn, ValidateIf, IsInt, Min } from 'class-validator';
import {
  RFI_DISCIPLINES, RFI_IMPACT_LEVELS, PROJECT_ORGANIZATION_SLOTS, RFI_ORIGINS, PRIORITY_LEVELS,
  type RfiDiscipline, type RfiImpactLevel, type ProjectOrganizationSlot, type RfiOrigin, type PriorityLevel, type CreateRfiInput,
} from '@engineeringos/types';

export class CreateRfiDto implements CreateRfiInput {
  @IsString() @MinLength(3) @MaxLength(500)
  subject: string;

  @IsString() @MinLength(3)
  question: string;

  @IsOptional() @IsIn(PRIORITY_LEVELS) priority?: PriorityLevel;

  // Required: the numbering scheme (see rfis.service.ts generateRfiNumber)
  // needs a discipline code for every RFI.
  @IsIn(RFI_DISCIPLINES) discipline: RfiDiscipline;

  // Only meaningful (and required) when discipline === 'other'.
  @ValidateIf((dto: CreateRfiDto) => dto.discipline === 'other')
  @IsString() @MinLength(1)
  disciplineOther?: string;

  // Legacy boolean shape, still accepted for API clients that send it; the web
  // app sends costImpactLevel/timeImpactLevel below.
  @IsOptional() @IsBoolean() costImpact?: boolean;
  @IsOptional() @IsBoolean() timeImpact?: boolean;

  // New 4-state shape. All optional; when omitted, the service
  // derives the level from the legacy boolean; when both are omitted,
  // defaults as today ('no'/false).
  @IsOptional() @IsIn(RFI_IMPACT_LEVELS) costImpactLevel?: RfiImpactLevel;
  @IsOptional() @IsNumber() costImpactAmount?: number;
  @IsOptional() @IsString() @MaxLength(10) costImpactCurrency?: string;
  @IsOptional() @IsString() costImpactDescription?: string;

  @IsOptional() @IsIn(RFI_IMPACT_LEVELS) timeImpactLevel?: RfiImpactLevel;
  @IsOptional() @IsNumber() timeImpactDays?: number;
  @IsOptional() @IsString() timeImpactDescription?: string;

  // Third impact field, same 4-state vocabulary, no amount/currency-or-days
  // companion; just level + description (see migration 044).
  @IsOptional() @IsIn(RFI_IMPACT_LEVELS) drawingImpactLevel?: RfiImpactLevel;
  @IsOptional() @IsString() drawingImpactDescription?: string;
  @IsOptional() @IsUUID() drawingUpdateOwnerId?: string;

  // Consumed to date: actual figures, kept apart from the estimated impact above.
  @IsOptional() @IsNumber() @Min(0) timeConsumedHours?: number;
  @IsOptional() @IsInt() @Min(0) delayDaysToDate?: number;
  @IsOptional() @IsNumber() @Min(0) costIncurred?: number;
  @IsOptional() @IsString() @MaxLength(2000) costIncurredNote?: string;

  @IsOptional() @IsUUID() assignedTo?: string;
  @IsOptional() @IsDateString() dueDate?: string;

  // Which organization is raising this RFI: normal callers leave this
  // unset (server defaults to 'main_contractor'); the frontend's
  // Subcontractor's-RFIs window sends 'subcontractor' explicitly, but
  // RfisService.create() re-derives and overrides it server-side from the
  // caller's actual project role regardless of what's sent here, so a
  // subcontractor can never spoof 'main_contractor' and vice versa.
  @IsOptional() @IsIn(PROJECT_ORGANIZATION_SLOTS) raisedByOrganizationSlot?: ProjectOrganizationSlot;

  // Upload-RFI quick-create fields (a DC backfilling an RFI actually raised
  // and answered on Aconex/Procore/email): all optional, every normal
  // create() call omits them and gets the pre-existing behavior unchanged.
  @IsOptional() @IsIn(RFI_ORIGINS) origin?: RfiOrigin;
  @IsOptional() @IsString() @MaxLength(255) originReference?: string;
  @IsOptional() @IsIn(['open', 'answered', 'closed']) initialStatus?: 'open' | 'answered' | 'closed';
  @IsOptional() @IsString() answer?: string;
}
