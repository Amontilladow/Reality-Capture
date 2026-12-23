import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('./client', () => ({
  apiGet: vi.fn(), apiGetWithMeta: vi.fn(), apiPost: vi.fn(), apiPatch: vi.fn(), apiDelete: vi.fn(),
}));

import { apiDelete, apiGet, apiGetWithMeta, apiPatch, apiPost } from './client';
import * as qa from './qa-inspections.api';

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(apiGet).mockResolvedValue('get-result');
  vi.mocked(apiGetWithMeta).mockResolvedValue({ data: [], meta: undefined });
  vi.mocked(apiPost).mockResolvedValue('post-result');
  vi.mocked(apiPatch).mockResolvedValue('patch-result');
  vi.mocked(apiDelete).mockResolvedValue('del-result');
});

describe('qa-inspections.api', () => {
  it('lists inspections with filters and reads summary and one inspection', async () => {
    await qa.listInspections('p1', { status: 'failed', page: 2 });
    expect(apiGetWithMeta).toHaveBeenCalledWith('/projects/p1/qa-inspections', { params: { status: 'failed', page: 2 } });
    await qa.getQaSummary('p1');
    expect(apiGet).toHaveBeenLastCalledWith('/projects/p1/qa-inspections/summary');
    await expect(qa.getInspection('p1', 'i9')).resolves.toBe('get-result');
    expect(apiGet).toHaveBeenLastCalledWith('/projects/p1/qa-inspections/i9');
  });

  it('creates, updates, deletes and bulk-deletes inspections', async () => {
    const payload = { title: 'Slab pour', checklist: '[]' };
    await expect(qa.createInspection('p1', payload)).resolves.toBe('post-result');
    expect(apiPost).toHaveBeenLastCalledWith('/projects/p1/qa-inspections', payload);
    await qa.updateInspection('p1', 'i1', { status: 'passed' });
    expect(apiPatch).toHaveBeenLastCalledWith('/projects/p1/qa-inspections/i1', { status: 'passed' });
    await qa.deleteInspection('p1', 'i1');
    expect(apiDelete).toHaveBeenLastCalledWith('/projects/p1/qa-inspections/i1');
    await qa.bulkDeleteInspections('p1', ['a', 'b']);
    expect(apiPost).toHaveBeenLastCalledWith('/projects/p1/qa-inspections/bulk-delete', { ids: ['a', 'b'] });
  });
});
