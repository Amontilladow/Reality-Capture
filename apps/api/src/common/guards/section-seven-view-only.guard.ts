import { Injectable, CanActivate, ExecutionContext, ForbiddenException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { SECTION_7_VIEW_ONLY_COMPANY_ROLES, type CompanyRole } from '@engineeringos/types';
import { isPublicRoute } from '../decorators/public.decorator';
import { WRITE_METHODS } from '../http/write-methods';
import { apiPath } from '../../config/api-prefix';

// Category matrix section 7: Chairman, General Manager and Operations
// Manager (SECTION_7_VIEW_ONLY_COMPANY_ROLES, named titles, not the whole
// 'management' category) are view-only on the Risk Register, Reports,
// Snagging, BuildLens captures and Reality Capture alignment (plan registration and panorama direction). Every other role keeps its existing
// access. The AI Assistant's `ask` is not gated: asking a question writes
// no project data, so view-only has nothing to block there.

const VIEW_ONLY_MODULE_PATTERN =
  apiPath(String.raw`\/projects\/[^/]+\/(risk|reports|progress-reports|snag-items|captures|reality)(\/|$)`);

const RISK_EXPORT_PATH_PATTERN = apiPath(String.raw`\/projects\/[^/]+\/risk\/pdf$`);

/** Whether this rule refuses a write to this address. Shared with ProjectCapabilitiesService. */
export function sectionSevenBlocksWrite(companyRole: CompanyRole, path: string): boolean {
  if (!SECTION_7_VIEW_ONLY_COMPANY_ROLES.includes(companyRole)) return false;
  // Express routes ignore letter case and a trailing slash, so compare the address the same way.
  const address = path.toLowerCase().replace(/\/+$/, '');
  // Exporting the risk report changes nothing: management may (owner, 31 Dec 2026).
  return VIEW_ONLY_MODULE_PATTERN.test(address) && !RISK_EXPORT_PATH_PATTERN.test(address);
}

@Injectable()
export class SectionSevenViewOnlyGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    if (isPublicRoute(this.reflector, context)) return true;

    const request = context.switchToHttp().getRequest();
    const user = request.user;
    if (!user) return true; // no authenticated user: not this guard's concern

    if (!WRITE_METHODS.has(request.method)) return true; // reads are never restricted here

    if (!sectionSevenBlocksWrite(user.companyRole, request.path ?? request.url)) return true;

    throw new ForbiddenException({
      code: 'SECTION_7_VIEW_ONLY',
      message: 'Your role has view-only access to the Risk Register, Reports, Snagging, BuildLens, BuildLens Captures and Reality Capture alignment.',
    });
  }
}
