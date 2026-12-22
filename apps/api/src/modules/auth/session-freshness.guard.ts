import { Injectable, CanActivate, ExecutionContext, Logger, ServiceUnavailableException, UnauthorizedException } from '@nestjs/common';
import type { CompanyRole } from '@engineeringos/types';
import { Reflector } from '@nestjs/core';
import { ConfigService } from '@nestjs/config';
import { IS_PUBLIC_KEY } from '../../common/decorators/public.decorator';
import { DatabaseService } from '../../database/database.service';
import { ProjectAccessService } from '../../common/authorization/project-access.service';
import { SessionInvalidationService } from './session-invalidation.service';

export type SessionFreshnessMode = 'privileged' | 'all' | 'off';

// Security remediation: runs right after JwtAuthGuard, before every other guard.
//
// 1. Stale token: if the user's sessions were invalidated after this token was issued (role
//    change, approval, deactivation), reject with 401 TOKEN_STALE. Clients refresh once on 401
//    and retry, so the user sees nothing and the next token carries the current role.
// 2. Database check (default 'all' since the 3 Dec 2026 owner decision: every role; 'privileged' limits it
//    to the all-projects roles incl. company_admin and super_admin; 'off' disables it): confirm the
//    user is still active and replace the role claim with the current database role. This does not
//    use Redis, so a Redis outage or restart cannot extend a demoted or deactivated user's access;
//    it costs one primary-key lookup per request for every role it covers.
//    The lookup fails closed (503 SESSION_CHECK_UNAVAILABLE) when the database cannot answer.
@Injectable()
export class SessionFreshnessGuard implements CanActivate {
  private readonly logger = new Logger(SessionFreshnessGuard.name);

  constructor(
    private readonly reflector: Reflector,
    private readonly config: ConfigService,
    private readonly db: DatabaseService,
    private readonly access: ProjectAccessService,
    private readonly invalidation: SessionInvalidationService,
  ) {}

  get mode(): SessionFreshnessMode {
    const m = this.config.get<string>('app.sessionFreshnessDbCheck');
    return m === 'privileged' || m === 'off' ? m : 'all';
  }

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [context.getHandler(), context.getClass()]);
    if (isPublic) return true;

    const request = context.switchToHttp().getRequest();
    const user = request.user as { id: string; companyId: string; companyRole: CompanyRole; issuedAt?: number } | undefined;
    if (!user) return true; // JwtAuthGuard has already rejected unauthenticated requests

    if (await this.invalidation.isStale(user.id, user.issuedAt)) {
      this.logger.log(`Stale token for user ${user.id}; client will refresh`);
      throw new UnauthorizedException({ code: 'TOKEN_STALE', message: 'Your session changed and needs to be refreshed.' });
    }

    const mode = this.mode;
    if (mode === 'off') return true;
    if (mode === 'privileged' && !this.access.hasAllProjectsAccess(user.companyRole)) return true;

    // Fails CLOSED: if the freshness lookup itself errors, the request is refused (503) instead of
    // being allowed on the strength of a token whose role and active flag could not be confirmed.
    let row: { companyRole?: unknown; isActive?: unknown } | undefined;
    try {
      // ONE statement, ONE round trip (owner decision 3 Dec 2026). withTenant() costs four (BEGIN,
      // set_config, SELECT, COMMIT). The tenant context is set inside the same statement: set_config(..., true)
      // is transaction-local and the statement runs in its own implicit transaction, so nothing leaks to the
      // pooled connection. The LATERAL reference forces the context row to be produced before the users scan,
      // so the row-level-security policy sees the tenant. If that ordering ever failed, the policy would
      // match no row and the user would be refused (ACCOUNT_INACTIVE), never admitted: it fails closed.
      [row] = await this.db.query`
        SELECT u.company_role, u.is_active
        FROM (SELECT set_config('app.current_company_id', ${user.companyId}, true) AS company_id) ctx
        CROSS JOIN LATERAL (
          SELECT company_role, is_active FROM users
          WHERE id = ${user.id} AND company_id = ctx.company_id::uuid
        ) u
      `;
    } catch (err) {
      this.logger.error(`Session freshness lookup failed (mode=${mode}): ${(err as Error).message}`);
      throw new ServiceUnavailableException({ code: 'SESSION_CHECK_UNAVAILABLE', message: 'Your session could not be verified. Please retry.' });
    }
    if (!row || !row.isActive) {
      this.logger.warn(`Session refused (ACCOUNT_INACTIVE) for user ${user.id}: ${row ? 'account inactive' : 'no row returned by the freshness lookup'}`);
      throw new UnauthorizedException({ code: 'ACCOUNT_INACTIVE', message: 'This account is no longer active.' });
    }
    if (row.companyRole !== user.companyRole) user.companyRole = row.companyRole as CompanyRole;
    return true;
  }
}
