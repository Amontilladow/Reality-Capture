import { ForbiddenException, NotFoundException } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import { ProgressReportsService } from './progress-reports.service';
import type { DatabaseService } from '../../database/database.service';
import type { StorageService } from '../storage/storage.service';
import type { CapturesService } from '../captures/captures.service';
import type { BimService } from '../bim/bim.service';

// The public progress-report link is the only credential for an
// unauthenticated viewer, so how a token is issued, listed, revoked and
// checked is pinned here.
describe('ProgressReportsService share links', () => {
  type Call = { text: string; values: unknown[]; scope: 'tenant' | 'bypass'; companyId?: string };

  function build(replies: { tenant?: unknown[][]; bypass?: unknown[][] } = {}) {
    const calls: Call[] = [];
    const tenantReplies = [...(replies.tenant ?? [])];
    const bypassReplies = [...(replies.bypass ?? [])];
    const sqlFor = (scope: Call['scope'], companyId?: string) => (strings: TemplateStringsArray, ...values: unknown[]) => {
      calls.push({ text: strings.join('?'), values, scope, companyId });
      return Promise.resolve((scope === 'tenant' ? tenantReplies : bypassReplies).shift() ?? []);
    };
    const db = {
      withTenant: jest.fn((companyId: string, fn: (sql: unknown) => unknown) => fn(sqlFor('tenant', companyId))),
      withSystemBypass: jest.fn((fn: (sql: unknown) => unknown) => fn(sqlFor('bypass'))),
    } as unknown as DatabaseService;
    const config = { get: jest.fn(() => 'https://m4os.example') } as unknown as ConfigService;
    const svc = new ProgressReportsService(db, config, {} as StorageService, {} as CapturesService, {} as BimService);
    return { svc, calls };
  }

  it('issues a 128-character random token, valid for 14 days by default, inside the caller\'s company', async () => {
    const { svc, calls } = build({ tenant: [[{ id: 's1' }]] });
    const before = Date.now();
    const share = await svc.createShare('c1', 'p1', 'u1', { dateFrom: '2026-12-01', dateTo: '2026-12-20' } as never);

    const token = share.shareUrl.split('/progress-report/')[1];
    expect(token).toMatch(/^[0-9a-f]{128}$/);
    expect(share.shareUrl).toBe(`https://m4os.example/progress-report/${token}`);
    expect(calls[0]).toMatchObject({ scope: 'tenant', companyId: 'c1' });
    const expiresAt = new Date(calls[0].values[7] as string).getTime();
    expect(expiresAt - before).toBeGreaterThanOrEqual(14 * 86_400_000 - 1000);
    expect(expiresAt - before).toBeLessThanOrEqual(14 * 86_400_000 + 1000);
  });

  it('two links never share a token', async () => {
    const { svc } = build({ tenant: [[{}], [{}]] });
    const a = await svc.createShare('c1', 'p1', 'u1', { dateFrom: 'x', dateTo: 'y' } as never);
    const b = await svc.createShare('c1', 'p1', 'u1', { dateFrom: 'x', dateTo: 'y' } as never);
    expect(a.shareUrl).not.toBe(b.shareUrl);
  });

  it('never shows the token again when listing links', async () => {
    const { svc, calls } = build();
    await svc.listShares('c1', 'p1');
    expect(calls[0].text).not.toMatch(/\btoken\b/);
    expect(calls[0].text).not.toContain('*');
  });

  it('revoking an unknown or already revoked link is a not-found', async () => {
    const { svc } = build({ tenant: [[]] });
    await expect(svc.revokeShare('c1', 'p1', 's9', 'u1')).rejects.toBeInstanceOf(NotFoundException);
  });

  describe('opening a link', () => {
    const share = {
      id: 's1', companyId: 'c1', projectId: 'p1', buildingId: 'b1', levelId: null,
      dateFrom: new Date('2026-12-01T00:00:00Z'), dateTo: new Date('2026-12-20T00:00:00Z'),
    };

    it('a valid token shows only the project, building and dates it was issued for, and records the view', async () => {
      const { svc, calls } = build({ bypass: [[share]] });
      const generate = jest.spyOn(svc, 'generate').mockResolvedValue({} as never);
      await svc.generateByToken('tok');

      expect(generate).toHaveBeenCalledWith('c1', 'p1', {
        buildingId: 'b1', levelId: null, dateFrom: '2026-12-01T00:00:00.000Z', dateTo: '2026-12-20T00:00:00.000Z',
      });
      expect(calls[0].text).toContain('expires_at > NOW() AND revoked_at IS NULL');
      const touch = calls.find((c) => c.text.includes('SET used_at = NOW()'));
      expect(touch).toMatchObject({ scope: 'tenant', companyId: 'c1' });
    });

    it('a revoked token is refused with LINK_REVOKED', async () => {
      const { svc } = build({ bypass: [[], [{ revokedAt: new Date(), expiresAt: new Date(Date.now() + 86_400_000) }]] });
      await expect(svc.generateByToken('tok')).rejects.toMatchObject({ response: { code: 'LINK_REVOKED' } });
    });

    it('an expired token is refused with LINK_EXPIRED', async () => {
      const { svc } = build({ bypass: [[], [{ revokedAt: null, expiresAt: new Date(Date.now() - 1000).toISOString() }]] });
      const err = await svc.generateByToken('tok').catch((e: unknown) => e);
      expect(err).toBeInstanceOf(ForbiddenException);
      expect(err).toMatchObject({ response: { code: 'LINK_EXPIRED' } });
    });

    it('an unknown token is LINK_INVALID and records nothing', async () => {
      const { svc, calls } = build({ bypass: [[], []] });
      await expect(svc.generateByToken('nope')).rejects.toMatchObject({ response: { code: 'LINK_INVALID' } });
      expect(calls.some((c) => c.text.includes('used_at'))).toBe(false);
    });
  });
});
