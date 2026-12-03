/* eslint-disable @typescript-eslint/no-explicit-any -- test doubles and loosely typed HTTP/DB rows */
import { ForbiddenException } from '@nestjs/common';
import { ApiKeyScopeService } from './api-key-scope.service';

const PROJ = 'a1a1a1a1-a1a1-4a1a-8a1a-a1a1a1a1a1a1';
const OTHER = 'a2a2a2a2-a2a2-4a2a-8a2a-a2a2a2a2a2a2';
const CO = '11111111-1111-4111-8111-111111111111';

function make(mode: string | undefined, granted: string[]) {
  const db: any = {
    withTenant: jest.fn(async (_c: string, fn: any) => fn((strings: any, ...vals: any[]) => {
      const text = strings.join('?');
      if (text.includes('SELECT 1 AS ok')) return Promise.resolve(granted.includes(vals[1]) ? [{ ok: 1 }] : []);
      return Promise.resolve(granted.map((p) => ({ projectId: p })));
    })),
  };
  const config: any = { get: () => mode };
  return new ApiKeyScopeService(db, config);
}
const scoped = { apiKeyId: 'k1', companyId: CO, scopes: [], projectAccess: 'scoped' as const };
const legacy = { ...scoped, projectAccess: 'legacy_all' as const };

describe('ApiKeyScopeService', () => {
  it('scoped key: allowed project passes, other project is 403', async () => {
    const s = make('log', [PROJ]);
    await expect(s.assertProjectAllowed(scoped, PROJ, 'r')).resolves.toBeUndefined();
    await expect(s.assertProjectAllowed(scoped, OTHER, 'r')).rejects.toBeInstanceOf(ForbiddenException);
  });
  it('scoped key is enforced even when the mode is off', async () => {
    await expect(make('off', []).assertProjectAllowed(scoped, PROJ, 'r')).rejects.toBeInstanceOf(ForbiddenException);
  });
  it('key with no recorded access type fails closed (treated as scoped)', async () => {
    const s = make('off', []);
    await expect(s.assertProjectAllowed({ ...scoped, projectAccess: undefined }, PROJ, 'r')).rejects.toBeInstanceOf(ForbiddenException);
  });
  it('legacy key: log and off allow, enforce refuses', async () => {
    await expect(make('log', []).assertProjectAllowed(legacy, PROJ, 'r')).resolves.toBeUndefined();
    await expect(make('off', []).assertProjectAllowed(legacy, PROJ, 'r')).resolves.toBeUndefined();
    await expect(make('enforce', []).assertProjectAllowed(legacy, PROJ, 'r')).rejects.toMatchObject({ response: { code: 'API_KEY_PROJECT_SCOPE_REQUIRED' } });
  });
  it('unknown or missing mode falls back to log', async () => {
    await expect(make(undefined, []).assertProjectAllowed(legacy, PROJ, 'r')).resolves.toBeUndefined();
    await expect(make('bogus', []).assertProjectAllowed(legacy, PROJ, 'r')).resolves.toBeUndefined();
  });
  it('listing: scoped key gets its ids, legacy gets null (log) or 403 (enforce)', async () => {
    await expect(make('log', [PROJ]).allowedProjectIds(scoped, 'r')).resolves.toEqual([PROJ]);
    await expect(make('log', []).allowedProjectIds(legacy, 'r')).resolves.toBeNull();
    await expect(make('enforce', []).allowedProjectIds(legacy, 'r')).rejects.toBeInstanceOf(ForbiddenException);
  });
  it('queries run under the key company (RLS tenant)', async () => {
    const s = make('log', [PROJ]);
    await s.assertProjectAllowed(scoped, PROJ, 'r');
    expect((s as any).db.withTenant).toHaveBeenCalledWith(CO, expect.any(Function));
  });
});
