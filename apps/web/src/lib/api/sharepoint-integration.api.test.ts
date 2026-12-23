import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('./client', () => ({ apiGet: vi.fn(), apiPut: vi.fn(), apiDelete: vi.fn() }));

import { apiDelete, apiGet, apiPut } from './client';
import * as sp from './sharepoint-integration.api';

const base = '/site-drawings/sharepoint-integration';

beforeEach(() => vi.clearAllMocks());

describe('sharepoint-integration.api', () => {
  it('reads status, connects and disconnects', async () => {
    vi.mocked(apiGet).mockResolvedValue({ connected: true });
    await expect(sp.getSharePointStatus()).resolves.toEqual({ connected: true });
    expect(apiGet).toHaveBeenCalledWith(base);
    await sp.connectSharePoint('tenant-1');
    expect(apiPut).toHaveBeenLastCalledWith(base, { tenantId: 'tenant-1' });
    await sp.disconnectSharePoint();
    expect(apiDelete).toHaveBeenLastCalledWith(base);
  });

  it('maps and unmaps a project site', async () => {
    const cfg = { siteId: 's1', driveId: 'd1', folderPath: '/Drawings' };
    await sp.mapSharePointProjectSite('p1', cfg);
    expect(apiPut).toHaveBeenLastCalledWith(`${base}/projects/p1`, cfg);
    await sp.unmapSharePointProjectSite('p1');
    expect(apiDelete).toHaveBeenLastCalledWith(`${base}/projects/p1`);
  });
});
