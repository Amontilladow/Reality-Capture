import { IsString, IsOptional, IsUUID, IsDateString, IsArray, IsIn } from 'class-validator';
import { ISSUE_STATUSES, type IssueStatus } from '@engineeringos/types';

const UPDATABLE_ISSUE_STATUSES = ISSUE_STATUSES.filter((s) => s !== 'closed');

export class UpdateIssueDto {
  @IsOptional() @IsString()  title?: string;
  @IsOptional() @IsString()  description?: string;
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

  @IsOptional()
  @IsIn(['design_issue','bim_modeling_issue','coordination_issue','clash_detection',
    'constructability_issue','shop_drawing_issue','site_issue','rfi',
    'client_comment','consultant_comment','other'])
  category?: string;

  @IsOptional() @IsString()  trade?: string;
  @IsOptional() @IsUUID()    buildingId?: string;
  @IsOptional() @IsUUID()    levelId?: string;
  @IsOptional() @IsUUID()    locationId?: string;
  @IsOptional() @IsUUID()    elementId?: string | null;
  @IsOptional() @IsUUID()    assignedTo?: string;
  @IsOptional() @IsString()  responsibleCompany?: string;
  @IsOptional() @IsDateString() deadline?: string;
  @IsOptional() @IsArray()   tags?: string[];
}