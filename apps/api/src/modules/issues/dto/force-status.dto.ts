import { IsIn } from 'class-validator';
import { ISSUE_STATUSES, type IssueStatus } from '@engineeringos/types';

// Every issue status, pending_verification included: this admin-only path
// (gated by @Roles at the controller) bypasses the normal transition rules.
// IssuesService.forceStatus() still refuses to reopen a finished issue.
export class ForceStatusDto {
  @IsIn(ISSUE_STATUSES)
  status: IssueStatus;
}
