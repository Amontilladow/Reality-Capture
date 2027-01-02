import { CanActivate, ExecutionContext, ForbiddenException, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { accessAllows, isOutsideParty } from '@engineeringos/types';
import { apiPath } from '../../config/api-prefix';
import { ExternalAccessService } from '../authorization/external-access.service';
import { UUID_PATTERN } from '../authorization/project-access.service';
import { isPublicRoute } from '../decorators/public.decorator';

const PROJECT_PATH = apiPath(String.raw`\/projects\/([^/]+)(?:\/(.*))?$`);
// Rolls up every project's counts, so it has no project to check.
const COMPANY_SUMMARY = apiPath(String.raw`\/reports\/company-summary(\/|$)`);

/** Narrowing only: an outside party reaches just the modules the super admin gave their company on this project. */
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
    if (COMPANY_SUMMARY.test(path) && isOutsideParty(user.companyRole)) this.refuse();
    const match = PROJECT_PATH.exec(path);
    if (!match || !UUID_PATTERN.test(match[1])) return true;
    const mine = await this.access.forUser(user, match[1]);
    if (mine && !accessAllows(mine.modules, request.method, match[2] ?? '')) this.refuse();
    return true;
  }

  private refuse(): never {
    throw new ForbiddenException({ code: 'MODULE_NOT_SHARED', message: 'Your company has not been given access to this on this project.' });
  }
}
