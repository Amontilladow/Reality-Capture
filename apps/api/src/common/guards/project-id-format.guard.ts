import { Injectable, CanActivate, ExecutionContext, BadRequestException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { IS_PUBLIC_KEY } from '../decorators/public.decorator';
import { UUID_PATTERN } from '../authorization/project-access.service';

// Same pattern ProjectAccessGuard uses (plus the singular "/project/" audit route).
const PROJECT_ROUTE = /\/projects?\/:(projectId|id)(?:\/|$)/;

// Security remediation (Phase 2): one central place that rejects a malformed project id with
// HTTP 400 before any handler or database call. Without it a non-UUID id reached Postgres and
// surfaced as a 500 ("invalid input syntax for type uuid"). Independent of PROJECT_ACCESS_MODE,
// because a malformed id is never a valid request in any mode. ProjectAccessGuard is
// deliberately left unchanged and still ignores malformed ids; this guard runs just before it.
@Injectable()
export class ProjectIdFormatGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [context.getHandler(), context.getClass()]);
    if (isPublic) return true;

    const request = context.switchToHttp().getRequest();
    const match = PROJECT_ROUTE.exec(request.route?.path ?? '');
    if (!match) return true;

    const projectId: unknown = request.params?.[match[1]];
    if (typeof projectId !== 'string' || !UUID_PATTERN.test(projectId)) {
      throw new BadRequestException({ code: 'INVALID_PROJECT_ID', message: 'The project id in the URL is not a valid UUID.' });
    }
    return true;
  }
}
