import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('./client', () => ({ apiGet: vi.fn(), apiPost: vi.fn(), apiPut: vi.fn(), apiDelete: vi.fn() }));

import { apiDelete, apiGet, apiPost, apiPut } from './client';
import * as keys from './api-keys.api';

beforeEach(() => vi.clearAllMocks());

describe('api-keys.api', () => {
  it('lists, creates, rescopes and revokes keys', async () => {
    vi.mocked(apiPost).mockResolvedValue({ id: 'k1', apiKey: 'eos_secret' });
    await keys.listApiKeys();
    expect(apiGet).toHaveBeenCalledWith('/api-keys');
    await expect(keys.createApiKey('CI', ['p1'])).resolves.toEqual({ id: 'k1', apiKey: 'eos_secret' });
    expect(apiPost).toHaveBeenCalledWith('/api-keys', { name: 'CI', projectIds: ['p1'] });
    await keys.setApiKeyProjects('k1', ['p1', 'p2']);
    expect(apiPut).toHaveBeenCalledWith('/api-keys/k1/projects', { projectIds: ['p1', 'p2'] });
    await keys.revokeApiKey('k1');
    expect(apiDelete).toHaveBeenCalledWith('/api-keys/k1');
  });
});
