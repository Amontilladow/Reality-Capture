import { UnauthorizedException } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import { CAD_AGENT_DEFAULT_POLICY } from '@engineeringos/types';
import { CadAgentsService, isOnline, sanitiseHealth, toAgent, type CadAgentRow } from './cad-agents.service';
import { sha256Hex } from './cad-tokens';
import type { DatabaseService } from '../../database/database.service';

function fake(answer: (text: string) => unknown[], fas = '') {
  const statements: { text: string; values: unknown[] }[] = [];
  const sql = ((strings: TemplateStringsArray, ...values: unknown[]) => {
    const text = strings.join('?');
    statements.push({ text, values });
    return Promise.resolve(answer(text));
  }) as unknown as Record<string, unknown>;
  sql.json = (v: unknown) => v;
  const db = {
    withTenant: jest.fn((_c: string, cb: (s: unknown) => unknown) => cb(sql)),
    withSystemBypass: jest.fn((cb: (s: unknown) => unknown) => cb(sql)),
  } as unknown as DatabaseService;
  const config = { get: jest.fn((k: string) => (k === 'CAD_QC_TOOL_SHA256' ? fas : undefined)) } as unknown as ConfigService;
  return { svc: new CadAgentsService(db, config), statements };
}

const row = (over: Partial<CadAgentRow> = {}): CadAgentRow => ({
  id: 'ag-1', companyId: 'co-1', name: 'WS-01', agentVersion: '0.1.0', osVersion: 'Windows 11', autocadProduct: 'AutoCAD',
  autocadVersion: '2025', accoreconsolePath: 'C:\\Program Files\\Autodesk\\AutoCAD 2025\\accoreconsole.exe', accoreconsoleFound: true,
  qcToolSha256: null, health: {}, availability: 'AVAILABLE', availabilityReason: null, cpuLoadPct: 12, memoryAvailableMb: 9000,
  lastHeartbeatAt: new Date(), currentJobId: null, policy: {}, enabled: true, revokedAt: null, revokedReason: null, createdAt: new Date(),
  ...over,
});

describe('CadAgentsService', () => {
  it('stores only the hash of a new enrollment code and returns the code once', async () => {
    const { svc, statements } = fake(() => [{ id: 'code-1', label: 'Moe PC', expiresAt: new Date('2026-12-21T00:00:00Z') }]);
    const c = await svc.createEnrollmentCode('co-1', 'user-1', 'Moe PC');
    expect(c.code).toMatch(/^[0-9A-Z]{4}-/);
    expect(statements[0].values).toContain(sha256Hex(c.code!));
    expect(statements[0].values).not.toContain(c.code);
  });

  it('enrollment consumes the code atomically and stores only the device token hash', async () => {
    const { svc, statements } = fake((t) => {
      if (t.includes('UPDATE cad_agent_enrollment_codes SET used_at')) return [{ id: 'code-1', companyId: 'co-1', createdBy: 'user-1' }];
      if (t.includes('INSERT INTO cad_agents')) return [row()];
      return [];
    });
    const r = await svc.enroll({ code: 'k7q2-9mxa-4trb-h3zp', name: 'WS-01', accoreconsoleFound: true });
    expect(r.token).toMatch(/^cad_/);
    const consume = statements.find(s => s.text.includes('used_at IS NULL AND expires_at > now()'))!;
    expect(consume.values[0]).toBe(sha256Hex('K7Q2-9MXA-4TRB-H3ZP'));
    const insert = statements.find(s => s.text.includes('INSERT INTO cad_agents'))!;
    expect(insert.values).toContain(sha256Hex(r.token));
    expect(insert.values).not.toContain(r.token);
    expect(r.directives.policy).toEqual(CAD_AGENT_DEFAULT_POLICY);
  });

  it('a wrong, used or expired code is refused', async () => {
    const { svc } = fake(() => []);
    await expect(svc.enroll({ code: 'AAAA-BBBB-CCCC-DDDD', name: 'WS' })).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it('revocation releases the running job back to the queue without counting an attempt, and is audited', async () => {
    const { svc, statements } = fake((t) => {
      if (t.includes('UPDATE cad_agents SET revoked_at')) return [row({ revokedAt: new Date(), enabled: false })];
      if (t.includes("UPDATE cad_jobs SET status = 'WAITING'")) return [{ id: 'job-9', status: 'WAITING', attempt: 0 }];
      return [];
    });
    const a = await svc.revoke('co-1', 'ag-1', 'admin-1', 'Laptop returned');
    expect(a.revokedAt).toBeDefined();
    expect(a.online).toBe(false);
    const release = statements.find(s => s.text.includes("UPDATE cad_jobs SET status = 'WAITING'"))!;
    expect(release.text).toContain('GREATEST(attempt - 1, 0)');
    expect(statements.filter(s => s.text.includes('INSERT INTO cad_job_events'))).toHaveLength(2);
  });

  it('heartbeat health keeps only short codes and numbers: no free text, paths or titles', () => {
    expect(sanitiseHealth({
      accoreconsole: true, tempWritable: true, freeDiskGb: 120, qcTool: 'FOUND',
      windowTitle: 'Budget.xlsx - Excel', path: 'C:\\Users\\moe\\Desktop', 'bad key': true, nested: { a: 1 },
    })).toEqual({ accoreconsole: true, tempWritable: true, freeDiskGb: 120, qcTool: 'FOUND' });
  });

  it('pushes the approved QC tool hash and merged policy to agents', () => {
    const { svc } = fake(() => [], 'A'.repeat(64));
    const d = svc.directives({ idleMinutes: 15 });
    expect(d.approvedQcToolSha256).toBe('a'.repeat(64));
    expect(d.policy.idleMinutes).toBe(15);
    expect(d.policy.minFreeMemoryMb).toBe(CAD_AGENT_DEFAULT_POLICY.minFreeMemoryMb);
    expect(fake(() => [], 'not-a-hash').svc.directives({}).approvedQcToolSha256).toBeNull();
    expect(d.update).toBeNull();   // no update unless an administrator configures one
  });

  it('online = heartbeat within 90 seconds; a revoked agent is never online', () => {
    const now = Date.now();
    expect(isOnline(new Date(now - 30_000), now)).toBe(true);
    expect(isOnline(new Date(now - 120_000), now)).toBe(false);
    expect(isOnline(null, now)).toBe(false);
    expect(toAgent(row({ revokedAt: new Date() })).online).toBe(false);
  });
});
