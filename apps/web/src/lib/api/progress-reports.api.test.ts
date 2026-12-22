import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('./client', () => ({ apiGet: vi.fn(), apiPost: vi.fn(), apiDelete: vi.fn(), apiDownload: vi.fn() }));

import { apiDelete, apiDownload, apiGet, apiPost } from './client';
import * as pr from './progress-reports.api';

beforeEach(() => vi.clearAllMocks());

describe('progress-reports.api', () => {
  it('sends only the date range when no building or level is chosen', async () => {
    await pr.getProgressReport('p1', { dateFrom: '2026-12-01', dateTo: '2026-12-21' });
    expect(apiGet).toHaveBeenCalledWith('/projects/p1/progress-reports', { params: { dateFrom: '2026-12-01', dateTo: '2026-12-21' } });
  });

  it('adds building and level filters when set', async () => {
    await pr.getProgressReport('p1', { dateFrom: 'a', dateTo: 'b', buildingId: 'bl1', levelId: 'lv2' });
    expect(apiGet).toHaveBeenCalledWith('/projects/p1/progress-reports', { params: { dateFrom: 'a', dateTo: 'b', buildingId: 'bl1', levelId: 'lv2' } });
  });

  it('downloads the PDF with the filters in an encoded query string', async () => {
    vi.mocked(apiDownload).mockResolvedValueOnce({});
    await pr.downloadProgressReportPdf('p1', { dateFrom: '2026-12-01', dateTo: '2026-12-21', levelId: 'L 1&2' }, 'report.pdf');
    expect(apiDownload).toHaveBeenCalledWith(
      '/projects/p1/progress-reports/pdf?dateFrom=2026-12-01&dateTo=2026-12-21&levelId=L+1%262',
      'report.pdf',
    );
  });

  it('creates a share with the filters and expiry', async () => {
    vi.mocked(apiPost).mockResolvedValueOnce({ id: 's1', shareUrl: 'https://m4os.com/r/abc' });
    const share = await pr.createProgressReportShare('p1', { dateFrom: 'a', dateTo: 'b' }, 7);
    expect(share.shareUrl).toBe('https://m4os.com/r/abc');
    expect(apiPost).toHaveBeenCalledWith('/projects/p1/progress-reports/shares', { dateFrom: 'a', dateTo: 'b', expiresInDays: 7 });
  });

  it('lists and revokes shares and reads a public report by token', async () => {
    await pr.listProgressReportShares('p1');
    expect(apiGet).toHaveBeenLastCalledWith('/projects/p1/progress-reports/shares');
    await pr.revokeProgressReportShare('p1', 's1');
    expect(apiDelete).toHaveBeenCalledWith('/projects/p1/progress-reports/shares/s1');
    await pr.getProgressReportByToken('tok123');
    expect(apiGet).toHaveBeenLastCalledWith('/public/progress-reports/tok123');
  });
});
