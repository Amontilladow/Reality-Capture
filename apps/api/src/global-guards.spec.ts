import { ExternalAccessGuard } from './common/guards/external-access.guard';
import { ThrottlerGuard } from '@nestjs/throttler';
import { APP_GUARD } from '@nestjs/core';
import { GLOBAL_GUARDS, globalGuardProviders, globalGuardsSubset } from './global-guards';
import { JwtAuthGuard } from './common/guards/jwt-auth.guard';
import { RolesGuard } from './common/guards/roles.guard';
import { TenancyGuard } from './common/guards/tenancy.guard';
import { SubscriptionGuard } from './common/guards/subscription.guard';
import { ProjectAccessGuard } from './common/guards/project-access.guard';
import { ProjectIdFormatGuard } from './common/guards/project-id-format.guard';
import { PendingApprovalGuard } from './common/guards/pending-approval.guard';
import { SessionFreshnessGuard } from './modules/auth/session-freshness.guard';
import { SiteRoleRestrictionGuard } from './common/guards/site-role-restriction.guard';
import { SubcontractorRfiAccessGuard } from './common/guards/subcontractor-rfi-access.guard';
import { SectionSevenViewOnlyGuard } from './common/guards/section-seven-view-only.guard';

const position = (guard: unknown) => GLOBAL_GUARDS.findIndex((g) => g.guard === guard);

describe('global guard chain', () => {
  it('registers every guard once, in chain order', () => {
    const providers = globalGuardProviders() as { provide: unknown; useClass: unknown }[];
    expect(providers.every((p) => p.provide === APP_GUARD)).toBe(true);
    expect(providers.map((p) => p.useClass)).toEqual(GLOBAL_GUARDS.map((g) => g.guard));
    expect(new Set(providers.map((p) => p.useClass)).size).toBe(providers.length);
  });

  it.each([
    [ThrottlerGuard, JwtAuthGuard],
    [JwtAuthGuard, SessionFreshnessGuard],
    [SessionFreshnessGuard, PendingApprovalGuard],
    [PendingApprovalGuard, RolesGuard],
    [TenancyGuard, ProjectIdFormatGuard],
    [ProjectIdFormatGuard, ProjectAccessGuard],
  ])('runs %p before %p', (first, second) => {
    expect(position(first)).toBeGreaterThanOrEqual(0);
    expect(position(first)).toBeLessThan(position(second));
  });

  it('leaves plan gating off until payments are connected (owner, 20 Dec 2026)', () => {
    expect(position(SubscriptionGuard)).toBe(-1);
  });

  it('keeps the narrowing-only restriction guards at the end', () => {
    const tail = GLOBAL_GUARDS.slice(-4).map((g) => g.guard);
    expect(tail).toEqual([SiteRoleRestrictionGuard, SubcontractorRfiAccessGuard, ExternalAccessGuard, SectionSevenViewOnlyGuard]);
  });

  it('returns a subset in chain order and rejects unknown guards', () => {
    expect(globalGuardsSubset([RolesGuard, JwtAuthGuard])).toEqual([JwtAuthGuard, RolesGuard]);
    class NotGlobal { canActivate() { return true; } }
    expect(() => globalGuardsSubset([NotGlobal])).toThrow('Not a global guard: NotGlobal');
  });
});
