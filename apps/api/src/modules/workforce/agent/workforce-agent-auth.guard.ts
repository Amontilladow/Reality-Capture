import { CanActivate, createParamDecorator, ExecutionContext, Injectable, UnauthorizedException } from '@nestjs/common';
import { DatabaseService } from '../../../database/database.service';
import { sha256Hex } from '../../cad-agents/cad-tokens';

export interface WorkforceAgentContext {
  deviceId: string;
  companyId: string;
  userId: string;
}

export const WORKFORCE_AGENT_TOKEN_PREFIX = 'wfa_';

// Workforce Agent device authentication (docs/workforce-agent-api.md). The agent controller is @Public(), so
// the JWT/tenancy/role guards no-op on it, and it applies this guard itself (same pattern as CadAgentAuthGuard).
// The agent sends "Authorization: Bearer wfa_<secret>"; only the SHA-256 of that secret exists server-side.
// The token is bound to one device row, and that row to one employee: the agent can only ever write that
// employee's own activity and screenshots, and can read nothing back.
@Injectable()
export class WorkforceAgentAuthGuard implements CanActivate {
  constructor(private readonly db: DatabaseService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest();
    const header = (request.headers['authorization'] as string | undefined) ?? '';
    const token = header.startsWith('Bearer ') ? header.slice(7).trim() : '';
    if (!token.startsWith(WORKFORCE_AGENT_TOKEN_PREFIX) || token.length < 40) {
      throw new UnauthorizedException({ code: 'WORKFORCE_AGENT_TOKEN_MISSING', message: 'This request needs a Workforce Agent device token.' });
    }
    // withSystemBypass: the company is exactly what this lookup resolves (same bootstrap case as ApiKeyAuthGuard).
    const [device] = await this.db.withSystemBypass(sql => sql<{ id: string; companyId: string; userId: string; isActive: boolean; revokedAt: string | null; userActive: boolean | null }[]>`
      SELECT d.id, d.company_id, d.user_id, d.is_active, d.revoked_at, u.is_active AS user_active
      FROM devices d LEFT JOIN users u ON u.id = d.user_id
      WHERE d.token_hash = ${sha256Hex(token)}
    `);
    if (!device) {
      throw new UnauthorizedException({ code: 'WORKFORCE_AGENT_TOKEN_INVALID', message: 'This PC is not enrolled. Enroll it again with a new code.' });
    }
    if (device.revokedAt || !device.isActive || device.userActive === false) {
      throw new UnauthorizedException({ code: 'WORKFORCE_AGENT_REVOKED', message: 'This PC has been removed from Workforce by the super admin.' });
    }
    request.workforceAgent = { deviceId: device.id, companyId: device.companyId, userId: device.userId } satisfies WorkforceAgentContext;
    return true;
  }
}

export const CurrentWorkforceAgent = createParamDecorator((_data: unknown, ctx: ExecutionContext): WorkforceAgentContext =>
  ctx.switchToHttp().getRequest().workforceAgent as WorkforceAgentContext);
