import { CanActivate, createParamDecorator, ExecutionContext, Injectable, UnauthorizedException } from '@nestjs/common';
import { DatabaseService } from '../../database/database.service';
import { sha256Hex } from './cad-tokens';

export interface CadAgentContext {
  agentId: string;
  companyId: string;
  name: string;
}

// CAD Agent device authentication: a third credential type, beside the JWT session and the Public API key.
// The CAD agent controller is @Public() (the JWT/tenancy/role guards no-op on it, same pattern as
// ApiKeyAuthGuard) and applies this guard itself. The agent sends "Authorization: Bearer cad_<secret>";
// only the SHA-256 of that secret exists server-side. A revoked or disabled device is refused on its very
// next request, with a code the agent recognises so it stops polling and asks to be re-enrolled.
@Injectable()
export class CadAgentAuthGuard implements CanActivate {
  constructor(private readonly db: DatabaseService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest();
    const header = (request.headers['authorization'] as string | undefined) ?? '';
    const token = header.startsWith('Bearer ') ? header.slice(7).trim() : '';
    if (!token.startsWith('cad_') || token.length < 40) {
      throw new UnauthorizedException({ code: 'CAD_AGENT_TOKEN_MISSING', message: 'This request needs a CAD agent device token.' });
    }
    // withSystemBypass: the company is exactly what this lookup resolves (same bootstrap case as ApiKeyAuthGuard).
    const [agent] = await this.db.withSystemBypass(sql => sql<{ id: string; companyId: string; name: string; revokedAt: string | null; enabled: boolean }[]>`
      SELECT id, company_id, name, revoked_at, enabled FROM cad_agents WHERE token_hash = ${sha256Hex(token)}
    `);
    if (!agent) {
      throw new UnauthorizedException({ code: 'CAD_AGENT_TOKEN_INVALID', message: 'This CAD agent is not enrolled. Enroll it again with a new code.' });
    }
    if (agent.revokedAt || !agent.enabled) {
      throw new UnauthorizedException({ code: 'CAD_AGENT_REVOKED', message: 'This CAD agent has been revoked by an administrator.' });
    }
    request.cadAgent = { agentId: agent.id, companyId: agent.companyId, name: agent.name } satisfies CadAgentContext;
    return true;
  }
}

export const CurrentCadAgent = createParamDecorator((_data: unknown, ctx: ExecutionContext): CadAgentContext =>
  ctx.switchToHttp().getRequest().cadAgent as CadAgentContext);
