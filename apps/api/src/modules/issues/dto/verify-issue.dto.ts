import { IsIn, IsOptional, IsString, MaxLength } from 'class-validator';

export class VerifyIssueDto {
  @IsIn(['resolve', 'reopen']) decision: 'resolve' | 'reopen';
  // Mandatory (min 5 chars) when reopening; enforced in IssuesService.verify().
  @IsOptional() @IsString() @MaxLength(5000) comment?: string;
}
