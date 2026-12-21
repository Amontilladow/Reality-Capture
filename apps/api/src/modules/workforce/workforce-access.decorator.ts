import { applyDecorators } from '@nestjs/common';
import { RequireExactRoles } from '../../common/decorators/require-exact-roles.decorator';

/**
 * Workforce (activity, screenshots, devices, team, schedules, reports, settings) is visible to the
 * company's super admin only. Nobody else, company_admin included, may read or change any of it.
 * ExactRolesGuard (global chain) enforces it on every route a controller carrying this decorator exposes;
 * workforce-access.spec.ts fails if a workforce controller route is reachable without it.
 *
 * The Windows Workforce Agent does not use these routes: it writes the enrolled employee's own data
 * through /workforce-agent/v1 with a device token and can read nothing back.
 */
export const WORKFORCE_ALLOWED_ROLES = ['super_admin'] as const;
export const WorkforceSuperAdminOnly = () => applyDecorators(RequireExactRoles(...WORKFORCE_ALLOWED_ROLES));
