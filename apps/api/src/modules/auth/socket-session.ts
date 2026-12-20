import type { JwtService } from '@nestjs/jwt';
import type { AuthenticatedUser, JwtPayload } from '@engineeringos/types';
import type { DatabaseService } from '../../database/database.service';
import type { SessionRevocationService } from './session-revocation.service';
import type { SessionInvalidationService } from './session-invalidation.service';

// A Socket.io connection authenticated with the same access token as REST.
// The socket outlives the handshake, so gateways keep this on client.data
// and re-check it with isSocketSessionValid() on every event.
export interface SocketSession {
  user: AuthenticatedUser;
  tokenExpiresAt: number; // epoch seconds, from the JWT's exp claim
  issuedAt?: number;      // epoch seconds, from the JWT's iat claim (staleness check)
}

export interface SocketSessionChecks {
  jwtService: JwtService;
  db: DatabaseService;
  sessionRevocation: SessionRevocationService;
  invalidation?: SessionInvalidationService;
}

/**
 * Verifies a handshake token the way REST verifies a bearer token: a valid
 * JWT (JwtStrategy), not pending approval (PendingApprovalGuard), and a
 * session that is not expired, revoked or stale in a company that is still
 * active (isSocketSessionValid). Throws with the reason on rejection.
 */
export async function authenticateSocket(checks: SocketSessionChecks, token: string | undefined): Promise<SocketSession> {
  if (!token) throw new Error('No token');
  const payload = await checks.jwtService.verifyAsync<JwtPayload & { iat?: number }>(token);
  if (!payload.sub || !payload.companyId || !payload.exp) throw new Error('Invalid payload');
  if (payload.pendingApproval) throw new Error('Account awaiting approval');

  // Same field mapping as JwtStrategy.validate().
  const user: AuthenticatedUser = {
    id: payload.sub,
    email: payload.email,
    companyId: payload.companyId,
    companyRole: payload.companyRole,
    firstName: payload.firstName ?? '',
    lastName: payload.lastName ?? '',
    pendingApproval: false,
  };
  const session: SocketSession = { user, tokenExpiresAt: payload.exp, issuedAt: payload.iat };
  if (!(await isSocketSessionValid(checks, session))) throw new Error('Session expired, revoked or company inactive');
  return session;
}

// The REST equivalent is JwtStrategy.validate() (deny-list) plus
// TenancyGuard (company still active), which run on every HTTP request.
export async function isSocketSessionValid(checks: SocketSessionChecks, session: SocketSession): Promise<boolean> {
  if (Date.now() / 1000 >= session.tokenExpiresAt) return false;
  if (await checks.sessionRevocation.isDenied(session.user.id)) return false;
  if (checks.invalidation && await checks.invalidation.isStale(session.user.id, session.issuedAt)) return false;
  const [company] = await checks.db.withSystemBypass(sql => sql`
    SELECT id FROM companies WHERE id = ${session.user.companyId} AND is_active = true
  `);
  return !!company;
}
