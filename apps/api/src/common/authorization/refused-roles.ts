import { ForbiddenException } from '@nestjs/common';
import { isRoleRefused, type AuthenticatedUser, type ProjectCapability } from '@engineeringos/types';

/** Refuses the titles ROLES_REFUSED names, ahead of any project role or grant. */
export function assertRoleNotRefused(user: AuthenticatedUser, capability: ProjectCapability): void {
  if (!isRoleRefused(user.companyRole, capability)) return;
  throw new ForbiddenException({ code: 'ROLE_NOT_PERMITTED', message: 'Your role cannot do this.' });
}
