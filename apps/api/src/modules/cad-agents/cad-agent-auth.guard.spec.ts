import { UnauthorizedException, type ExecutionContext } from '@nestjs/common';
import { CadAgentAuthGuard } from './cad-agent-auth.guard';
import { sha256Hex } from './cad-tokens';
import type { DatabaseService } from '../../database/database.service';

const TOKEN = `cad_${'a'.repeat(43)}`;

function ctx(headers: Record<string, string>) {
  const request: Record<string, unknown> = { headers };
  return { request, context: { switchToHttp: () => ({ getRequest: () => request }) } as unknown as ExecutionContext };
}

function guardWith(rows: unknown[]) {
  const seen: unknown[][] = [];
  const sql = (_s: TemplateStringsArray, ...values: unknown[]) => { seen.push(values); return Promise.resolve(rows); };
  const db = { withSystemBypass: jest.fn((cb: (s: unknown) => unknown) => cb(sql)) } as unknown as DatabaseService;
  return { guard: new CadAgentAuthGuard(db), seen };
}

async function code(p: Promise<unknown>): Promise<string> {
  try { await p; return 'none'; } catch (e) {
    expect(e).toBeInstanceOf(UnauthorizedException);
    return ((e as UnauthorizedException).getResponse() as { code: string }).code;
  }
}

describe('CadAgentAuthGuard', () => {
  it('refuses a request without a CAD device token', async () => {
    const { guard } = guardWith([]);
    expect(await code(guard.canActivate(ctx({}).context))).toBe('CAD_AGENT_TOKEN_MISSING');
    expect(await code(guard.canActivate(ctx({ authorization: 'Bearer eyJhbGciOi.jwt' }).context))).toBe('CAD_AGENT_TOKEN_MISSING');
  });

  it('looks the device up by the SHA-256 of its token, never the token itself', async () => {
    const { guard, seen } = guardWith([{ id: 'ag-1', companyId: 'co-1', name: 'WS1', revokedAt: null, enabled: true }]);
    const { request, context } = ctx({ authorization: `Bearer ${TOKEN}` });
    await expect(guard.canActivate(context)).resolves.toBe(true);
    expect(seen[0]).toEqual([sha256Hex(TOKEN)]);
    expect(request.cadAgent).toEqual({ agentId: 'ag-1', companyId: 'co-1', name: 'WS1' });
  });

  it('refuses unknown, revoked and disabled devices with codes the agent acts on', async () => {
    expect(await code(guardWith([]).guard.canActivate(ctx({ authorization: `Bearer ${TOKEN}` }).context))).toBe('CAD_AGENT_TOKEN_INVALID');
    const revoked = guardWith([{ id: 'a', companyId: 'c', name: 'n', revokedAt: '2026-12-20', enabled: false }]);
    expect(await code(revoked.guard.canActivate(ctx({ authorization: `Bearer ${TOKEN}` }).context))).toBe('CAD_AGENT_REVOKED');
    const disabled = guardWith([{ id: 'a', companyId: 'c', name: 'n', revokedAt: null, enabled: false }]);
    expect(await code(disabled.guard.canActivate(ctx({ authorization: `Bearer ${TOKEN}` }).context))).toBe('CAD_AGENT_REVOKED');
  });
});
