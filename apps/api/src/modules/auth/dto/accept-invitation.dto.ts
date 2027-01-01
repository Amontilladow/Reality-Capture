import { IsString, MinLength, IsIn, IsOptional } from 'class-validator';
import { SELF_REQUESTABLE_COMPANY_ROLES, type CompanyRole } from '@engineeringos/types';

export class AcceptInvitationDto {
  @IsString()
  token: string;

  @IsString()
  @MinLength(2)
  firstName: string;

  @IsString()
  @MinLength(2)
  lastName: string;

  @IsString()
  @MinLength(12)
  password: string;

  // Self-selected: super_admin deliberately excluded, stays pending until
  // a company_admin/super_admin approves (or overrides) it.
  // Ignored when the inviter already assigned a position; only read for older invitations that carry none.
  @IsOptional()
  @IsIn(SELF_REQUESTABLE_COMPANY_ROLES)
  requestedRole?: CompanyRole;
}