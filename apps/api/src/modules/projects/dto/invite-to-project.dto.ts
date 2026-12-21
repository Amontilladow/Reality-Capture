import { IsEmail, IsIn, IsOptional } from 'class-validator';
import { PROJECT_ORGANIZATION_SLOTS, SELF_REQUESTABLE_COMPANY_ROLES, type CompanyRole, type ProjectOrganizationSlot } from '@engineeringos/types';

// Invite one person and, in the same action, record the party they represent on THIS project (client / PMC / LDC /
// main contractor / subcontractor). The slot is a project-level designation only: it never sets or changes the
// invitee's company role (authorization), which stays what UsersService.invite() decides.
export class InviteToProjectDto {
  @IsEmail()
  email: string;

  @IsOptional()
  @IsIn(PROJECT_ORGANIZATION_SLOTS as unknown as string[])
  organizationSlot?: ProjectOrganizationSlot;

  // The position (company role) the inviter assigns. The invitee cannot change it on the accept screen.
  @IsOptional()
  @IsIn(SELF_REQUESTABLE_COMPANY_ROLES as unknown as string[])
  companyRole?: CompanyRole;
}
