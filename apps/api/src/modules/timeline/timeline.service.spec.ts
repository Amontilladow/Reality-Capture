import { TimelineService } from './timeline.service';
import type { DatabaseService } from '../../database/database.service';
import type { StorageService } from '../storage/storage.service';

// A stand-in for the tagged-template sql client: records each query's text
// (placeholders as ?) and bound values, and answers from `rows`.
function setup(rows: unknown[][] = [], urls: Record<string, string> = {}) {
  const calls: Array<{ text: string; values: unknown[] }> = [];
  const sql = jest.fn((strings: TemplateStringsArray, ...values: unknown[]) => {
    calls.push({ text: strings.join('?'), values });
    return Promise.resolve(rows.shift() ?? []);
  });
  const withTenant = jest.fn((_companyId: string, fn: (s: unknown) => unknown) => fn(sql));
  const resolveUrls = jest.fn(async (keys: string[]) => new Map(keys.filter((k) => urls[k]).map((k) => [k, urls[k]])));
  const svc = new TimelineService({ withTenant } as unknown as DatabaseService, { resolveUrls } as unknown as StorageService);
  return { svc, calls, withTenant, resolveUrls };
}

describe('TimelineService', () => {
  describe('create', () => {
    it('inserts the entry in the caller\'s tenant, nulling absent optional fields, and returns the row', async () => {
      const { svc, calls, withTenant } = setup([[{ id: 't1', title: 'Pour' }]]);
      const out = await svc.create('c1', 'p1', 'u1', { phase: 'structure', entryDate: '2026-01-02', title: 'Pour' });
      expect(out).toEqual({ id: 't1', title: 'Pour' });
      expect(withTenant).toHaveBeenCalledWith('c1', expect.any(Function));
      expect(calls[0].text).toContain('INSERT INTO timeline_entries');
      expect(calls[0].values).toEqual(['c1', 'p1', null, null, 'structure', '2026-01-02', 'Pour', null, null, 'u1']);
    });

    it('binds the optional location, capture, description and work type when given', async () => {
      const { svc, calls } = setup([[{ id: 't2' }]]);
      await svc.create('c1', 'p1', 'u1', {
        phase: 'finishes', entryDate: '2026-02-01', title: 'Paint', description: 'Coat 2', workType: 'painting', locationId: 'l1', captureId: 'cap1',
      });
      expect(calls[0].values).toEqual(['c1', 'p1', 'l1', 'cap1', 'finishes', '2026-02-01', 'Paint', 'Coat 2', 'painting', 'u1']);
    });
  });

  describe('getProjectTimeline', () => {
    it('scopes to project and company and passes every filter (null when absent) twice', async () => {
      const { svc, calls } = setup([[{ id: 'e1' }]]);
      expect(await svc.getProjectTimeline('c1', 'p1', { phase: 'structure', dateTo: '2026-03-01' })).toEqual([{ id: 'e1' }]);
      expect(calls[0].values).toEqual(['p1', 'c1', 'structure', 'structure', null, null, null, null, '2026-03-01', '2026-03-01']);
      expect(calls[0].text).toContain('ORDER BY te.entry_date DESC');
    });
  });

  describe('getLocationHistory', () => {
    it('only reads ready captures at the location and attaches resolved thumbnail/preview urls', async () => {
      const { svc, calls, resolveUrls } = setup(
        [[
          { id: 'a', thumbnailKey: 'th-a', previewKey: 'pv-a' },
          { id: 'b', thumbnailKey: null, previewKey: 'pv-b' },
          { id: 'c', thumbnailKey: null, previewKey: null },
        ]],
        { 'th-a': 'https://t/a', 'pv-a': 'https://p/a', 'pv-b': 'https://p/b' },
      );
      const out = await svc.getLocationHistory('c1', 'p1', 'l1');
      expect(calls[0].values).toEqual(['l1', 'l1', 'p1', 'c1']);
      expect(calls[0].text).toContain("c.status = 'ready'");
      expect(resolveUrls).toHaveBeenCalledWith(['th-a', 'pv-a', 'pv-b']);
      expect(out).toEqual([
        { id: 'a', thumbnailKey: 'th-a', previewKey: 'pv-a', thumbnailUrl: 'https://t/a', previewUrl: 'https://p/a' },
        { id: 'b', thumbnailKey: null, previewKey: 'pv-b', thumbnailUrl: undefined, previewUrl: 'https://p/b' },
        { id: 'c', thumbnailKey: null, previewKey: null, thumbnailUrl: undefined, previewUrl: undefined },
      ]);
    });
  });

  describe('getComparison', () => {
    it('returns null without resolving urls when fewer than two captures are visible to the tenant', async () => {
      const { svc, calls, resolveUrls } = setup([[{ id: 'a', previewKey: 'pv-a' }]]);
      expect(await svc.getComparison('c1', 'p1', 'a', 'b')).toBeNull();
      expect(calls[0].values).toEqual(['a', 'b', 'c1', 'p1']);
      expect(resolveUrls).not.toHaveBeenCalled();
    });

    it('prefers the preview rendition and falls back to the original image', async () => {
      const { svc, resolveUrls } = setup(
        [[{ id: 'a', previewKey: 'pv-a', originalKey: 'or-a' }, { id: 'b', previewKey: null, originalKey: 'or-b' }]],
        { 'pv-a': 'https://p/a', 'or-b': 'https://o/b' },
      );
      const out = await svc.getComparison('c1', 'p1', 'a', 'b');
      expect(resolveUrls).toHaveBeenCalledWith(['pv-a', 'or-b']);
      expect(out).toEqual([
        { id: 'a', previewKey: 'pv-a', originalKey: 'or-a', imageUrl: 'https://p/a' },
        { id: 'b', previewKey: null, originalKey: 'or-b', imageUrl: 'https://o/b' },
      ]);
    });
  });

  it('getPhaseOverview groups the project\'s entries by phase', async () => {
    const rows = [{ phase: 'structure', entryCount: 3 }];
    const { svc, calls } = setup([rows]);
    expect(await svc.getPhaseOverview('c1', 'p1')).toBe(rows);
    expect(calls[0].values).toEqual(['p1', 'c1']);
    expect(calls[0].text).toContain('GROUP BY phase');
  });
});
