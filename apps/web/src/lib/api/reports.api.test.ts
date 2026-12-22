import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('./client', () => ({ apiGet: vi.fn() }));

import { apiGet } from './client';
import { getCompanySummary, getReportKpis, getReportsBriefing } from './reports.api';

const get = vi.mocked(apiGet);

beforeEach(() => { vi.clearAllMocks(); });

describe('reports.api', () => {
  it('reads a project\'s KPIs and returns them unchanged', async () => {
    const kpis = { issues: { total: 3 } };
    get.mockResolvedValueOnce(kpis);
    await expect(getReportKpis('p1')).resolves.toBe(kpis);
    expect(get).toHaveBeenCalledWith('/projects/p1/reports/kpis');
  });

  it('reads the company-wide summary', async () => {
    get.mockResolvedValueOnce({ projects: [] });
    await expect(getCompanySummary()).resolves.toEqual({ projects: [] });
    expect(get).toHaveBeenCalledWith('/reports/company-summary');
  });

  it('passes through a briefing, or the unavailable marker with its reason', async () => {
    get.mockResolvedValueOnce({ unavailable: true, reason: 'AI not configured' });
    await expect(getReportsBriefing('p9')).resolves.toEqual({ unavailable: true, reason: 'AI not configured' });
    expect(get).toHaveBeenCalledWith('/projects/p9/reports/briefing');
  });

  it('propagates API errors', async () => {
    get.mockRejectedValueOnce(new Error('403'));
    await expect(getReportKpis('p1')).rejects.toThrow('403');
  });
});
