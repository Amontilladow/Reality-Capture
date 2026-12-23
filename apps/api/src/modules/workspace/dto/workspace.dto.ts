import { IsString, IsOptional, IsUUID, IsIn, MaxLength, MinLength, Matches, IsDateString, IsBoolean, ValidateIf, IsArray, ArrayMaxSize, ValidateNested, IsUrl } from 'class-validator';
import { Type } from 'class-transformer';
import { REPEAT_RULES } from '../task-repeat-rules';
import { TASK_STATUSES } from '@engineeringos/types';

const PRIORITIES = ['critical', 'high', 'medium', 'low'];
const STATUSES: string[] = [...TASK_STATUSES];
export const NOTE_COLORS = ['yellow', 'green', 'pink', 'blue', 'purple', 'orange'];
export const REMIND_CHOICES = [5, 10, 15, 30, 60, 120, 1440];
const LINK_TYPES = ['issue', 'rfi', 'snag', 'qaqc', 'submittal', 'inspection', 'drawing'];
export const SAVE_TYPES = [...LINK_TYPES, 'task'];

export class TaskStepDto {
  @IsString() @MinLength(1) @MaxLength(300) text: string;
  @IsBoolean() done: boolean;
}

export class CreateUserTaskDto {
  @IsString() @MinLength(1) @MaxLength(300) title: string;
  @IsOptional() @IsIn(['task', 'reminder']) kind?: 'task' | 'reminder';
  @IsOptional() @IsString() @MaxLength(5000) description?: string | null;
  @IsOptional() @IsString() @MaxLength(5000) notes?: string | null;
  @IsOptional() @IsDateString({ strict: true }) dueDate?: string | null;
  @IsOptional() @Matches(/^([01]\d|2[0-3]):[0-5]\d$/, { message: 'dueTime must be HH:MM' }) dueTime?: string | null;
  @IsOptional() @IsIn(PRIORITIES) priority?: string;
  @IsOptional() @IsIn(STATUSES) status?: string;
  @IsOptional() @IsUUID() projectId?: string | null;
  /** Give the task to someone else; omit to keep it for yourself. Draftsmen and Modelers cannot assign. */
  @IsOptional() @IsUUID() assigneeId?: string;
  @IsOptional() @ValidateIf((_, v) => v !== null) @IsIn(NOTE_COLORS) color?: string | null;
  @IsOptional() @IsBoolean() pinned?: boolean;
  /** Minutes before the due time to send a reminder; null = no reminder. */
  @IsOptional() @ValidateIf((_, v) => v !== null) @IsIn(REMIND_CHOICES) remindMinutes?: number | null;
  @IsOptional() @IsIn(LINK_TYPES) linkedType?: string | null;
  @IsOptional() @IsUUID() linkedId?: string | null;
  /** daily | weekdays | weekly | monthly; completing the task creates the next one. null = does not repeat. */
  @IsOptional() @ValidateIf((_, v) => v !== null) @IsIn([...REPEAT_RULES]) repeatRule?: string | null;
  /** A small checklist inside the task. */
  @IsOptional() @IsArray() @ArrayMaxSize(50) @ValidateNested({ each: true }) @Type(() => TaskStepDto) steps?: TaskStepDto[];
  /** Link back to where the task came from (an email in any mail system, a document, a page). */
  @IsOptional() @ValidateIf((_, v) => v !== null) @IsUrl({ protocols: ['http', 'https'], require_protocol: true }) @MaxLength(2000) sourceUrl?: string | null;
}

export class UpdateUserTaskDto {
  @IsOptional() @IsString() @MinLength(1) @MaxLength(300) title?: string;
  @IsOptional() @IsIn(['task', 'reminder']) kind?: 'task' | 'reminder';
  @IsOptional() @IsString() @MaxLength(5000) description?: string | null;
  @IsOptional() @IsString() @MaxLength(5000) notes?: string | null;
  @IsOptional() @IsDateString({ strict: true }) dueDate?: string | null;
  @IsOptional() @Matches(/^([01]\d|2[0-3]):[0-5]\d$/, { message: 'dueTime must be HH:MM' }) dueTime?: string | null;
  @IsOptional() @IsIn(PRIORITIES) priority?: string;
  @IsOptional() @IsIn(STATUSES) status?: string;
  @IsOptional() @IsUUID() projectId?: string | null;
  /** Give the task to someone else; omit to keep it for yourself. Draftsmen and Modelers cannot assign. */
  @IsOptional() @IsUUID() assigneeId?: string;
  @IsOptional() @ValidateIf((_, v) => v !== null) @IsIn(NOTE_COLORS) color?: string | null;
  @IsOptional() @IsBoolean() pinned?: boolean;
  /** Minutes before the due time to send a reminder; null = no reminder. */
  @IsOptional() @ValidateIf((_, v) => v !== null) @IsIn(REMIND_CHOICES) remindMinutes?: number | null;
  /** daily | weekdays | weekly | monthly; completing the task creates the next one. null = does not repeat. */
  @IsOptional() @ValidateIf((_, v) => v !== null) @IsIn([...REPEAT_RULES]) repeatRule?: string | null;
  /** A small checklist inside the task. */
  @IsOptional() @IsArray() @ArrayMaxSize(50) @ValidateNested({ each: true }) @Type(() => TaskStepDto) steps?: TaskStepDto[];
  /** Link back to where the task came from (an email in any mail system, a document, a page). */
  @IsOptional() @ValidateIf((_, v) => v !== null) @IsUrl({ protocols: ['http', 'https'], require_protocol: true }) @MaxLength(2000) sourceUrl?: string | null;
}

/** An answer and/or a status change on a task (migration 135). At least one of the two. */
export class CreateTaskUpdateDto {
  @IsOptional() @IsIn(STATUSES) status?: string;
  @IsOptional() @IsString() @MaxLength(4000) message?: string;
}

export class SaveItemDto {
  @IsIn(SAVE_TYPES) itemType: string;
  @IsUUID() itemId: string;
  @IsOptional() @IsString() @MaxLength(2000) note?: string;
}

export class UpdatePreferencesDto {
  @IsOptional() @IsString() @MaxLength(64) timezone?: string | null;
  @IsOptional() @IsIn(['12h', '24h', 'auto']) clockFormat?: '12h' | '24h' | 'auto';
  @IsOptional() @IsIn(['management', 'engineer', 'auto']) perspective?: 'management' | 'engineer' | 'auto';
}
