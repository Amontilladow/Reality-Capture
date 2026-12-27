import { IsString, IsOptional, MaxLength, IsIn } from 'class-validator';
import { PickType } from '@nestjs/swagger';
import { RFI_DISCIPLINES, type RfiDiscipline } from '@engineeringos/types';
import { CreateRfiDto } from './create-rfi.dto';

// The impact, assignment, priority and answer fields are inherited from
// CreateRfiDto with their validators unchanged. The rest are declared here
// because update validates them differently: subject and question have no
// @MinLength, discipline is optional, and disciplineOther is a plain optional
// string (create requires it only when discipline is 'other').
export class UpdateRfiDto extends PickType(CreateRfiDto, [
  'answer', 'priority',
  // Legacy boolean shape: unchanged, kept for backward compatibility.
  'costImpact', 'timeImpact',
  // 4-state impact shape.
  'costImpactLevel', 'costImpactAmount', 'costImpactCurrency', 'costImpactDescription',
  'timeImpactLevel', 'timeImpactDays', 'timeImpactDescription',
  'drawingImpactLevel', 'drawingImpactDescription', 'drawingUpdateOwnerId',
  'assignedTo', 'dueDate',
] as const) {
  @IsOptional() @IsString() @MaxLength(500) subject?: string;
  @IsOptional() @IsString() question?: string;
  // Unchanged: this is the legacy update path (see rfis.service.ts
  // update()). The new workflow statuses are only reachable through the
  // dedicated submit/request-clarification/respond/close/reopen endpoints.
  @IsOptional() @IsIn(['open', 'answered', 'closed', 'void']) status?: string;
  @IsOptional() @IsIn(RFI_DISCIPLINES) discipline?: RfiDiscipline;
  @IsOptional() @IsString() disciplineOther?: string;
}
