import { IsString, IsOptional, IsUUID, IsDateString, IsIn } from 'class-validator';
import { PickType } from '@nestjs/swagger';
import { ISSUE_STATUSES, type IssueStatus } from '@engineeringos/types';
import { CreateIssueDto } from './create-issue.dto';

const UPDATABLE_ISSUE_STATUSES = ISSUE_STATUSES.filter((s) => s !== 'closed');

// Fields that validate the same on create and update are inherited from
// CreateIssueDto. The rest are declared here because update validates them
// differently (no title length limits, discipline and deadline optional,
// elementId nullable, status limited to non-closed values).
export class UpdateIssueDto extends PickType(CreateIssueDto, [
  'description', 'category', 'trade', 'buildingId', 'levelId', 'locationId',
  'assignedTo', 'responsibleCompany', 'tags',
] as const) {
  @IsOptional() @IsString()  title?: string;
  @IsOptional() @IsIn(['critical','high','medium','low']) priority?: string;

  // Any status except 'closed' passes validation, so a client can send the
  // issue's current status back unchanged. IssuesService.update() only lets
  // the status CHANGE to waiting_for_information or void; every other move
  // happens through the workflow (opening, submitting, verifying), and
  // closing only through POST :id/close.
  @IsOptional()
  @IsIn(UPDATABLE_ISSUE_STATUSES)
  status?: IssueStatus;

  @IsOptional() @IsIn(['MEP','ARC','STR','CIV','ELE','INFRA','LANDSCAPE','OTHER']) discipline?: string;
  @IsOptional() @IsUUID()    elementId?: string | null;
  @IsOptional() @IsDateString() deadline?: string;
}
