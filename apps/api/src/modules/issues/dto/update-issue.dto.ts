import { IsString, IsOptional, IsUUID, IsDateString, IsIn } from 'class-validator';
import { PickType } from '@nestjs/swagger';
import { ISSUE_DISCIPLINES, ISSUE_STATUSES, type IssueDiscipline, type IssueStatus, type UpdateIssueInput } from '@engineeringos/types';
import { CreateIssueDto } from './create-issue.dto';

const UPDATABLE_ISSUE_STATUSES = ISSUE_STATUSES.filter((s) => s !== 'closed');

// Fields that validate the same on create and update are inherited from
// CreateIssueDto. The rest are declared here because update validates them
// differently (no title length limits, discipline and deadline optional,
// elementId nullable, status limited to non-closed values).
export class UpdateIssueDto extends PickType(CreateIssueDto, [
  'description', 'priority', 'category', 'trade', 'buildingId', 'levelId', 'locationId',
  'assignedTo', 'responsibleCompany', 'tags',
] as const) implements UpdateIssueInput {
  @IsOptional() @IsString()  title?: string;

  // Any status except 'closed' passes validation, so a client can send the
  // issue's current status back unchanged. IssuesService.update() only lets
  // the status CHANGE to waiting_for_information or void; every other move
  // happens through the workflow (opening, submitting, verifying), and
  // closing only through POST :id/close.
  @IsOptional()
  @IsIn(UPDATABLE_ISSUE_STATUSES)
  status?: IssueStatus;

  @IsOptional() @IsIn(ISSUE_DISCIPLINES) discipline?: IssueDiscipline;
  @IsOptional() @IsUUID()    elementId?: string | null;
  @IsOptional() @IsDateString() deadline?: string;
}
