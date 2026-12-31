import { Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsBoolean, IsIn, IsInt, IsOptional, IsString, IsUUID, Matches, Max, MaxLength, Min, ValidateNested } from 'class-validator';

// Request bodies of the Engineering Drawing Assurance & Release routes (EDAR).

export class EdarCommentDto {
  @IsString() @MaxLength(8000)
  text!: string;

  @IsIn(['drawing', 'package'])
  scope!: 'drawing' | 'package';

  @IsOptional() @IsUUID()
  drawingId?: string;

  @IsOptional() @IsArray() @ArrayMaxSize(200) @IsUUID('all', { each: true })
  drawingIds?: string[];

  @IsOptional() @IsString() @MaxLength(300)
  packageLabel?: string;

  @IsOptional() @IsUUID()
  importBatchId?: string;

  @IsOptional() @IsString() @MaxLength(50)
  pageRef?: string;

  @IsOptional() @IsString() @MaxLength(300)
  locationRef?: string;

  @IsOptional() @IsString() @MaxLength(100)
  discipline?: string;

  @IsOptional() @IsString() @MaxLength(4000)
  requiredAction?: string;
}

export class EdarSubmitDto {
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(200) @IsUUID('all', { each: true })
  drawingIds!: string[];

  @IsIn(['A', 'B'])
  consultantCode!: 'A' | 'B';

  @IsOptional() @IsString() @MaxLength(4000)
  note?: string;

  @IsOptional() @IsString() @MaxLength(300)
  packageLabel?: string;

  @IsOptional() @IsUUID()
  importBatchId?: string;

  @IsOptional() @IsArray() @ArrayMaxSize(100) @ValidateNested({ each: true }) @Type(() => EdarCommentDto)
  comments?: EdarCommentDto[];
}

export class EdarRegisterCommentsDto {
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(100) @ValidateNested({ each: true }) @Type(() => EdarCommentDto)
  comments!: EdarCommentDto[];

  @IsOptional() @IsString() @MaxLength(300)
  packageLabel?: string;
}

export class EdarReasonDto {
  @IsString() @MaxLength(4000)
  reason!: string;

  @IsOptional() @IsString() @MaxLength(4000)
  clarification?: string;
}

export class EdarNoteDto {
  @IsOptional() @IsString() @MaxLength(4000)
  note?: string;
}

export class EdarAssignDto {
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(200) @IsUUID('all', { each: true })
  applicabilityIds!: string[];

  @IsUUID()
  assignedTo!: string;

  @IsOptional() @IsString() @MaxLength(4000)
  instructions?: string;

  @IsOptional() @Matches(/^\d{4}-\d{2}-\d{2}$/)
  dueDate?: string;

  @IsOptional() @IsBoolean()
  requiresDrawingChange?: boolean;

  @IsOptional() @IsBoolean()
  requiresExternalApproval?: boolean;

  @IsOptional() @IsString() @MaxLength(100)
  discipline?: string;
}

export class EdarRespondDto {
  @IsString() @MaxLength(8000)
  responseText!: string;

  @IsOptional() @IsBoolean()
  submitForVerification?: boolean;
}

export class EdarVerifyDto {
  @IsIn(['accept', 'return'])
  decision!: 'accept' | 'return';

  @IsOptional() @IsString() @MaxLength(4000)
  note?: string;
}

export class EdarJustificationDto {
  @IsString() @MaxLength(4000)
  justification!: string;
}

export class EdarAssignReviewerDto {
  @IsUUID()
  reviewerId!: string;
}

export class EdarExternalApprovalDto {
  @IsIn(['PENDING', 'OBTAINED', 'NOT_REQUIRED'])
  status!: 'PENDING' | 'OBTAINED' | 'NOT_REQUIRED';

  @IsOptional() @IsString() @MaxLength(300)
  ref?: string;
}

export class EdarEvidenceUploadDto {
  @IsString() @MaxLength(255)
  filename!: string;
}

export class EdarEvidenceAttachDto {
  @IsString() @MaxLength(512)
  storageKey!: string;

  @IsString() @MaxLength(500)
  filename!: string;

  @IsIn(['revised_drawing', 'supporting'])
  kind!: 'revised_drawing' | 'supporting';
}

export class EdarSettingsDto {
  @IsOptional() @IsString() @MaxLength(120) codeALabel?: string;
  @IsOptional() @IsString() @MaxLength(2000) codeADescription?: string;
  @IsOptional() @IsString() @MaxLength(120) codeBLabel?: string;
  @IsOptional() @IsString() @MaxLength(2000) codeBDescription?: string;
  @IsOptional() @IsInt() @Min(1) @Max(720) slaHours?: number;
  @IsOptional() @IsInt() @Min(1) @Max(719) reminderHours?: number;
  @IsOptional() @IsInt() @Min(1) @Max(719) escalationHours?: number;
  @IsOptional() @IsBoolean() workingHoursEnabled?: boolean;
  @IsOptional() @IsArray() @ArrayMinSize(1) @ArrayMaxSize(7) @IsInt({ each: true }) @Min(1, { each: true }) @Max(7, { each: true }) workingDays?: number[];
  @IsOptional() @Matches(/^\d{2}:\d{2}$/) workingStart?: string;
  @IsOptional() @Matches(/^\d{2}:\d{2}$/) workingEnd?: string;
  @IsOptional() @IsString() @MaxLength(64) timeZone?: string;
  @IsOptional() @IsUUID() defaultReviewerId?: string | null;
}

export const EDAR_BULK_ACTIONS = ['start', 'release', 'hold', 'resume'] as const;
export class EdarBulkDto {
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(200) @IsUUID('all', { each: true })
  drawingIds!: string[];

  @IsIn(EDAR_BULK_ACTIONS as unknown as string[])
  action!: (typeof EDAR_BULK_ACTIONS)[number];

  @IsOptional() @IsString() @MaxLength(4000)
  reason?: string;

  @IsOptional() @IsString() @MaxLength(4000)
  note?: string;
}
