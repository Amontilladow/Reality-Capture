import { IsString, IsEmail, MinLength, MaxLength, IsIn, IsOptional } from 'class-validator';
import { SELF_REQUESTABLE_COMPANY_ROLES, type CompanyRole } from '@engineeringos/types';

export class SelfSignupDto {
  @IsString()
  signupCode: string;

  @IsString()
  @MinLength(2)
  firstName: string;

  @IsString()
  @MinLength(2)
  lastName: string;

  @IsEmail()
  email: string;

  @IsString()
  @MinLength(12)
  password: string;

  // The external firm this person actually works for (e.g. "AECOM");
  // distinct from requestedRole, which is their internal position.
  // Required for companies that existed before owner-created companies; ignored (the company's own name is used)
  // for a company whose code is locked. The service enforces which.
  @IsOptional()
  @IsString()
  @MinLength(2)
  @MaxLength(255)
  organizationName?: string;

  // Self-selected: super_admin deliberately excluded, stays pending until
  // a company_admin/super_admin approves (or overrides) it. Same convention
  // as AcceptInvitationDto.requestedRole.
  @IsOptional()
  @IsIn(SELF_REQUESTABLE_COMPANY_ROLES)
  requestedRole?: CompanyRole;
}
