import { CanActivate, ExecutionContext, ForbiddenException, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { accessAllows, isOutsideParty } from '@engineeringos/types';
import { apiPath } from '../../config/api-prefix';
import { ExternalAccessService } from '../authorization/external-access.service';
import { UUID_PATTERN } from '../authorization/project-access.service';
import { isPublicRoute } from '../decorators/public.decorator';

const PROJECT_PATH = apiPath(String.raw`\/projects\/([^/]+)(?:\/(.*))?$`);
const ANY_PATH = apiPath(String.raw`\/(.*)$`);

/** All an outside party may use away from a project: signing in, their project list, their own notices and settings. */
const OUTSIDE_COMPANY_ROUTES: ReadonlyArray<[methods: string, path: RegExp]> = [
  ['GET POST', /^auth\/[a-z0-9/_-]+$/],
  ['GET', /^(health(\/ready)?|status|platform-owner\/me|company|projects)$/],
  ['POST', /^(projects\/join|contact|telemetry\/web-vitals)$/],
  ['GET PATCH', /^me\/preferences$/],
  ['GET POST DELETE', /^me\/saved(\/[^/]+\/[^/]+)?$/],
  ['GET POST PATCH DELETE', /^notifications(\/(?!admin\/).*)?$/],
];

function outsideMayUse(method: string, path: string, userId: string): boolean {
  if (method === 'OPTIONS') return true;
  const asked = method === 'HEAD' ? 'GET' : method;
  // Their own profile only.
  if (path === `users/${userId.toLowerCase()}`) return asked === 'GET' || asked === 'PATCH';
  return OUTSIDE_COMPANY_ROUTES.some(([methods, allowed]) => methods.split(' ').includes(asked) && allowed.test(path));
}

/** Narrowing only: an outside party reaches just the modules given to their company on a project, and no company-wide pages. */
@Injectable()
export class ExternalAccessGuard implements CanActivate {
  constructor(private readonly access: ExternalAccessService, private readonly reflector: Reflector) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    if (isPublicRoute(this.reflector, context)) return true;
    const request = context.switchToHttp().getRequest();
    const user = request.user;
    if (!user) return true;
    // Express routes ignore letter case and a trailing slash, so compare the address the same way.
    const path = String(request.path ?? request.url).toLowerCase().replace(/\/+$/, '');
    const match = PROJECT_PATH.exec(path);
    if (!match || !UUID_PATTERN.test(match[1])) {
      const rest = ANY_PATH.exec(path)?.[1];
      if (rest !== undefined && isOutsideParty(user.companyRole) && !outsideMayUse(request.method, rest, user.id)) {
        this.refuse('Company pages are for the main contractor’s own team.');
      }
      return true;
    }
    const mine = await this.access.forUser(user, match[1]);
    if (mine && !accessAllows(mine.modules, request.method, match[2] ?? '')) this.refuse();
    return true;
  }

  private refuse(message = 'Your company has not been given access to this on this project.'): never {
    throw new ForbiddenException({ code: 'MODULE_NOT_SHARED', message });
  }
}
