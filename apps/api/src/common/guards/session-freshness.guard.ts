import { Injectable, CanActivate, ExecutionContext, UnauthorizedException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { ConfigService } from '@nestjs/config';
import { IS_PUBLIC_KEY } from '../decorators/public.decorator';
import { DatabaseService } from '../../database/database.service';
import { ProjectAccessService } from '../authorization/project-access.service';
import { SessionInvalidationService } from '../../modules/auth/session-invalidation.service';

export type SessionFreshnessMode = 'privileged' | 'all' | 'off';

// Security remediation (Phase 2): runs right after JwtAuthGuard, before every other guard.
//
// 1. Stale token: if the user's sessions were invalidated after this token was issued (role
//    change, approval, deactivation), reject with 401 TOKEN_STALE. Clients refresh once on 401
//    and retry, so the user sees nothing and the next token carries the current role.
// 2. Privileged tokens (all-projects roles incl. company_admin and super_admin; every role with
//    SESSION_FRESHNESS_DB_CHECK=all): confirm the user is still active and replace the role claim
//    with the current database role. This does not use Redis, so a Redis outage cannot extend a
//    demoted Company Admin's authority; it costs one primary-key lookup per request for those
//    roles only.
@Injectable()
export class SessionFreshnessGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly config: ConfigService,
    private readonly db: DatabaseService,
    private readonly access: ProjectAccessService,
    private readonly invalidation: SessionInvalidationService,
  ) {}

  get mode(): SessionFreshnessMode {
    const m = this.config.get<string>('app.sessionFreshnessDbCheck');
    return m === 'all' || m === 'off' ? m : 'privileged';
  }

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [context.getHandler(), context.getClass()]);
    if (isPublic) return true;

    const request = context.switchToHttp().getRequest();
    const user = request.user as { id: string; companyId: string; companyRole: string; issuedAt?: number } | undefined;
    if (!user) return true; // JwtAuthGuard has already rejected unauthenticated requests

    if (await this.invalidation.isStale(user.id, user.issuedAt)) {
      throw new UnauthorizedException({ code: 'TOKEN_STALE', message: 'Your session changed and needs to be refreshed.' });
    }

    const mode = this.mode;
    if (mode === 'off') return true;
    if (mode === 'privileged' && !this.access.hasAllProjectsAccess(user.companyRole)) return true;

    const [row] = await this.db.withTenant(user.companyId, (sql) => sql`
      SELECT company_role, is_active FROM users WHERE id = ${user.id} AND company_id = ${user.companyId}
    `);
    if (!row || !row.isActive) {
      throw new UnauthorizedException({ code: 'ACCOUNT_INACTIVE', message: 'This account is no longer active.' });
    }
    if (row.companyRole !== user.companyRole) user.companyRole = row.companyRole as string;
    return true;
  }
}
