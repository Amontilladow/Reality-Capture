import { CanActivate, ExecutionContext, ForbiddenException, Injectable } from '@nestjs/common';
import { ProjectAccessService } from '../authorization/project-access.service';

// Owner decision (3 Dec 2026): the audit endpoints follow the approved all-projects policy, not
// COMPANY_ROLE_WEIGHT. This guard admits exactly the roles in ALL_PROJECTS_ACCESS_ROLES (plus any
// PROJECT_ACCESS_EXTRA_ROLES the deployment has configured), so the audit log and project access can
// never drift apart. Technical Director, Project Director and BIM Manager are refused even though
// their weight exceeds the old threshold. The error code is unchanged from RolesGuard so clients
// keep working.
//
// Apply with @UseGuards(AllProjectsRoleGuard). It runs after the global chain (JWT, session
// freshness, project access), so request.user.companyRole is already the fresh role.
@Injectable()
export class AllProjectsRoleGuard implements CanActivate {
  constructor(private readonly access: ProjectAccessService) {}

  canActivate(context: ExecutionContext): boolean {
    const { user } = context.switchToHttp().getRequest();
    if (!user) return false;
    if (!this.access.hasAllProjectsAccess(user.companyRole)) {
      throw new ForbiddenException({
        code: 'INSUFFICIENT_ROLE',
        message: 'This action is limited to the company-wide management roles.',
      });
    }
    return true;
  }
}
