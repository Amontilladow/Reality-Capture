import { Injectable, CanActivate, ExecutionContext, ForbiddenException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { IS_PUBLIC_KEY } from '../decorators/public.decorator';
import { ProjectAccessService, UUID_PATTERN } from '../authorization/project-access.service';

// Matches the project segment of every authenticated project-scoped route:
//   /api/v1/projects/:projectId/...   (every module controller)
//   /api/v1/projects/:id/...          (ProjectsController's own routes)
//   /api/v1/audit/project/:projectId  (singular; Phase 2: previously outside the guard)
const PROJECT_ROUTE = /\/projects?\/:(projectId|id)(?:\/|$)/;

// Baseline project-level read/write boundary (security remediation Phase 1).
// Applied to every project-scoped route by default, so a newly added module
// is protected without remembering a per-controller decorator; the existing
// @RequireProjectPermission()/role guards still run afterwards and only ever
// narrow access further. Never relies on the frontend.
@Injectable()
export class ProjectAccessGuard implements CanActivate {
  constructor(
    private readonly access: ProjectAccessService,
    private readonly reflector: Reflector,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (isPublic) return true;

    const request = context.switchToHttp().getRequest();
    const routePath: string = request.route?.path ?? '';
    const match = PROJECT_ROUTE.exec(routePath);
    if (!match) return true; // not a project-scoped route

    const mode = this.access.mode;
    if (mode === 'off') return true;

    const user = request.user;
    if (!user) return false;

    const projectId: string | undefined = request.params?.[match[1]];
    if (!projectId || !UUID_PATTERN.test(projectId)) {
      // Not a real project id: nothing to authorise here, and the route's own
      // handler rejects it exactly as it did before this guard existed.
      return true;
    }

    const allowed = await this.access.canAccessProject({ companyId: user.companyId, id: user.id, companyRole: user.companyRole }, projectId);
    if (allowed) return true;

    if (mode === 'log') {
      this.access.logDenied(user.id, projectId, `${request.method} ${routePath}`);
      return true;
    }

    throw new ForbiddenException({
      code: 'PROJECT_ACCESS_DENIED',
      message: 'You are not a member of this project.',
    });
  }
}
