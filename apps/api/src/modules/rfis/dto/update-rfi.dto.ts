import { IsString, IsOptional, MaxLength, IsIn } from 'class-validator';
import { PickType } from '@nestjs/swagger';
import { RFI_DISCIPLINES, type RfiDiscipline, type UpdateRfiInput } from '@engineeringos/types';
import { CreateRfiDto } from './create-rfi.dto';

/** The refusal of a status in a general RFI edit (this DTO and RfisService.update()). */
export const RFI_STATUS_NOT_EDITABLE_MESSAGE =
  "An RFI's status can't be changed by editing it, except to void an RFI that isn't closed. Use Close RFI to close it; a closed RFI can't be reopened.";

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
  'timeConsumedHours', 'delayDaysToDate', 'costIncurred', 'costIncurredNote',
  'assignedTo', 'dueDate', 'originReference',
] as const) implements UpdateRfiInput {
  @IsOptional() @IsString() @MaxLength(500) subject?: string;
  @IsOptional() @IsString() question?: string;
  // The owner's rule: "RFI must be closed, can never be reopened." A general
  // edit can't move an RFI through its workflow: every workflow change goes
  // through its own route (submit, request-clarification, respond,
  // submit-for-review, decide-review, close), and nothing moves a closed RFI
  // back. The one value still accepted is 'void', one way only: an RFI that
  // isn't closed can be voided as before (this was always the only way to
  // void), and RfisService.update() refuses it for a closed RFI. Any other
  // value gets this clear 400 instead of the whitelist's generic message.
  @IsOptional()
  @IsIn(['void'], { message: RFI_STATUS_NOT_EDITABLE_MESSAGE })
  status?: 'void';
  @IsOptional() @IsIn(RFI_DISCIPLINES) discipline?: RfiDiscipline;
  @IsOptional() @IsString() disciplineOther?: string;
}
