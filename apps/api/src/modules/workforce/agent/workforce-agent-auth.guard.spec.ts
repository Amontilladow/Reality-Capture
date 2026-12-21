import { UnauthorizedException, type ExecutionContext } from '@nestjs/common';
import { WorkforceAgentAuthGuard } from './workforce-agent-auth.guard';
import { sha256Hex } from '../../cad-agents/cad-tokens';
import type { DatabaseService } from '../../../database/database.service';

const TOKEN = `wfa_${'b'.repeat(43)}`;

function ctx(headers: Record<string, string>) {
  const request: Record<string, unknown> = { headers };
  return { request, context: { switchToHttp: () => ({ getRequest: () => request }) } as unknown as ExecutionContext };
}

function guardWith(rows: unknown[]) {
  const seen: unknown[][] = [];
  const sql = (_s: TemplateStringsArray, ...values: unknown[]) => { seen.push(values); return Promise.resolve(rows); };
  const db = { withSystemBypass: jest.fn((cb: (s: unknown) => unknown) => cb(sql)) } as unknown as DatabaseService;
  return { guard: new WorkforceAgentAuthGuard(db), seen };
}

async function code(p: Promise<unknown>): Promise<string> {
  try { await p; return 'none'; } catch (e) {
    expect(e).toBeInstanceOf(UnauthorizedException);
    return ((e as UnauthorizedException).getResponse() as { code: string }).code;
  }
}

const live = { id: 'dev-1', companyId: 'co-1', userId: 'u-1', isActive: true, revokedAt: null, userActive: true };

describe('WorkforceAgentAuthGuard', () => {
  it('refuses a request without a Workforce Agent token, including a user session or a CAD agent token', async () => {
    const { guard } = guardWith([live]);
    expect(await code(guard.canActivate(ctx({}).context))).toBe('WORKFORCE_AGENT_TOKEN_MISSING');
    expect(await code(guard.canActivate(ctx({ authorization: 'Bearer eyJhbGciOi.jwt.sig' }).context))).toBe('WORKFORCE_AGENT_TOKEN_MISSING');
    expect(await code(guard.canActivate(ctx({ authorization: `Bearer cad_${'a'.repeat(43)}` }).context))).toBe('WORKFORCE_AGENT_TOKEN_MISSING');
  });

  it('looks the device up by the SHA-256 of its token and binds the request to that device and employee', async () => {
    const { guard, seen } = guardWith([live]);
    const { request, context } = ctx({ authorization: `Bearer ${TOKEN}` });
    await expect(guard.canActivate(context)).resolves.toBe(true);
    expect(seen[0]).toEqual([sha256Hex(TOKEN)]);
    expect(request.workforceAgent).toEqual({ deviceId: 'dev-1', companyId: 'co-1', userId: 'u-1' });
  });

  it('refuses unknown, revoked and deactivated-employee devices with the codes the agent acts on', async () => {
    const auth = { authorization: `Bearer ${TOKEN}` };
    expect(await code(guardWith([]).guard.canActivate(ctx(auth).context))).toBe('WORKFORCE_AGENT_TOKEN_INVALID');
    expect(await code(guardWith([{ ...live, revokedAt: '2026-12-20', isActive: false }]).guard.canActivate(ctx(auth).context))).toBe('WORKFORCE_AGENT_REVOKED');
    expect(await code(guardWith([{ ...live, userActive: false }]).guard.canActivate(ctx(auth).context))).toBe('WORKFORCE_AGENT_REVOKED');
  });
});
