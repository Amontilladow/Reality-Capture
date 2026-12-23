import { CanActivate, ExecutionContext, ForbiddenException, Injectable } from '@nestjs/common';
import { canManageCadWorkstations } from '@engineeringos/types';

/**
 * CAD workstation administration: company administrators and above, and the technical and BIM team
 * (Technical Manager, Technical Coordinator, BIM Coordinator, BIM Lead, BIM Manager), by company role.
 * Runs after PlatformOwnerGuard, which keeps the Toolbox gate (Platform Owner, the Toolbox team, or everyone
 * when ENGINEERING_TOOLS_PUBLIC=true). The verified Platform Owner always passes.
 */
@Injectable()
export class CadAdminAccessGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const req = context.switchToHttp().getRequest();
    if (req.platformOwner === true || canManageCadWorkstations(req.user?.companyRole)) return true;
    throw new ForbiddenException({ code: 'CAD_ADMIN_FORBIDDEN', message: 'Only administrators and the technical and BIM team can manage CAD workstations.' });
  }
}
