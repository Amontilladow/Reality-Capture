import type { CanActivate, Provider, Type } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { ThrottlerGuard } from '@nestjs/throttler';
import { JwtAuthGuard } from './common/guards/jwt-auth.guard';
import { RolesGuard } from './common/guards/roles.guard';
import { ExactRolesGuard } from './common/guards/exact-roles.guard';
import { PendingApprovalGuard } from './common/guards/pending-approval.guard';
import { ProjectPermissionGuard } from './common/guards/project-permission.guard';
import { CategoryActionGuard } from './common/guards/category-action.guard';
import { TenancyGuard } from './common/guards/tenancy.guard';
import { ProjectAccessGuard } from './common/guards/project-access.guard';
import { ProjectIdFormatGuard } from './common/guards/project-id-format.guard';
import { SessionFreshnessGuard } from './modules/auth/session-freshness.guard';
import { SiteRoleRestrictionGuard } from './common/guards/site-role-restriction.guard';
import { SubcontractorRfiAccessGuard } from './common/guards/subcontractor-rfi-access.guard';
import { ExternalAccessGuard } from './common/guards/external-access.guard';
import { SectionSevenViewOnlyGuard } from './common/guards/section-seven-view-only.guard';

/**
 * The global guard chain, in the order Nest runs it. Nest runs APP_GUARD
 * providers in registration order, so this array is the single source of
 * that order: app.module.ts registers it as is, and specs that rebuild part
 * of the chain take their subset from here (see `globalGuardsSubset`).
 */
export const GLOBAL_GUARDS: ReadonlyArray<{ guard: Type<CanActivate>; reason: string }> = [
  { guard: ThrottlerGuard, reason: 'Cheap rate limit; rejects abuse before any auth work.' },
  { guard: JwtAuthGuard, reason: 'Populates request.user; honours @Public().' },
  { guard: SessionFreshnessGuard, reason: 'Rejects stale tokens (role change, deactivation) so every later guard sees the current role.' },
  { guard: PendingApprovalGuard, reason: 'Blocks unapproved users except @AllowPending() routes, before role weight, so they get PENDING_APPROVAL.' },
  { guard: TenancyGuard, reason: 'Re-checks companies.is_active on every request.' },
  // SubscriptionGuard (@RequireFeature() plan gating) is off until payments are connected: owner's decision,
  // 20 Dec 2026. To turn plan limits back on, put this line back here, after TenancyGuard:
  //   { guard: SubscriptionGuard, reason: '@RequireFeature() plan gating; after TenancyGuard so an inactive company is reported as such.' },
  { guard: ProjectIdFormatGuard, reason: 'Malformed project ids get 400 before the membership lookup.' },
  { guard: ProjectAccessGuard, reason: 'Project membership (or an all-projects role) for /projects/:projectId routes.' },
  { guard: RolesGuard, reason: 'Company role weight threshold (@Roles()).' },
  { guard: ExactRolesGuard, reason: 'Exact role membership (@RequireExactRoles()).' },
  { guard: ProjectPermissionGuard, reason: 'One project, one named capability (@RequireProjectPermission()).' },
  { guard: CategoryActionGuard, reason: 'Org-category matrix OR discretionary grants (@RequireCategoryAction()).' },
  { guard: SiteRoleRestrictionGuard, reason: 'Narrowing only: site roles are read-only outside their working modules.' },
  { guard: SubcontractorRfiAccessGuard, reason: 'Narrowing only: subcontractor members reach the RFI module only.' },
  { guard: ExternalAccessGuard, reason: 'Narrowing only: outside parties reach the modules their company was given on the project.' },
  { guard: SectionSevenViewOnlyGuard, reason: 'Narrowing only: executive roles are view-only on Risk/Reports/Snagging/Captures.' },
];

export function globalGuardProviders(): Provider[] {
  return GLOBAL_GUARDS.map(({ guard }) => ({ provide: APP_GUARD, useClass: guard }));
}

/**
 * The given guards in global-chain order, so a test module that registers
 * only some of them keeps app.module.ts's relative order.
 */
export function globalGuardsSubset(include: ReadonlyArray<Type<CanActivate>>): Type<CanActivate>[] {
  const missing = include.filter((g) => !GLOBAL_GUARDS.some((entry) => entry.guard === g));
  if (missing.length) throw new Error(`Not a global guard: ${missing.map((g) => g.name).join(', ')}`);
  return GLOBAL_GUARDS.map((entry) => entry.guard).filter((g) => include.includes(g));
}
