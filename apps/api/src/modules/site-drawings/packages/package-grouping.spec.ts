import { SITE_DRAWING_UNGROUPED_PACKAGE_KEY } from '@engineeringos/types';
import { groupLogicalDrawings, type RegisterMember } from '../logical-register';
import {
  buildPackageGroups, defaultPackageName, hasActiveFilters, matchingDrawings, packageDisplayName, sortPackages, summarisePackage,
  type BatchInfo, type PackageMeta,
} from './package-grouping';

let n = 0;
const member = (over: Partial<RegisterMember> = {}): RegisterMember => {
  n += 1;
  return {
    id: `d${n}`, numberKey: `num-${n}`, drawingNumber: `DWG-${String(n).padStart(3, '0')}`, createdAt: new Date('2026-12-01'), updatedAt: new Date('2026-12-01'),
    discipline: 'ST', buildingOrZone: null, floorOrLevel: null, responsibleSubcontractor: null, currentWorkflowStatus: 'UNDER_REVIEW',
    currentIsSuperseded: false, currentRevisionId: `r${n}`, currentRevisionLabel: '00', currentRevisionCreatedAt: new Date('2026-12-01'), searchMatch: true, ...over,
  };
};
const batch = (id: string, filename: string, createdAt: string): BatchInfo =>
  ({ id, originalFilename: filename, createdAt: new Date(createdAt), sourceSystem: 'aconex', status: 'COMPLETED', uploaderName: 'Sara Doc' });

describe('package grouping (pure rules)', () => {
  const A = batch('aaaaaaaa-0000-4000-8000-000000000001', 'Columns Package.zip', '2026-12-10T08:00:00Z');
  const B = batch('bbbbbbbb-0000-4000-8000-000000000002', 'Columns Package.zip', '2026-12-12T08:00:00Z'); // SAME file name, different upload

  it('two uploads with identical names and disciplines never merge: the batch id is the identity', () => {
    const a1 = member(); const a2 = member(); const b1 = member();
    const groups = groupLogicalDrawings([a1, a2, b1]);
    const origin = new Map<string, string | null>([[a1.id, A.id], [a2.id, A.id], [b1.id, B.id]]);
    const pk = buildPackageGroups(groups, origin, [A, B], new Map());
    expect(pk.map((p) => [p.key, p.drawings.length])).toEqual([[A.id, 2], [B.id, 1]]);
  });

  it('a drawing belongs to exactly one package (no duplicates across packages)', () => {
    const ms = Array.from({ length: 6 }, () => member());
    const origin = new Map<string, string | null>(ms.map((m, i) => [m.id, i % 2 ? A.id : i === 0 ? null : B.id]));
    const pk = buildPackageGroups(groupLogicalDrawings(ms), origin, [A, B], new Map());
    const ids = pk.flatMap((p) => p.drawings.map((g) => g.representative.id));
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids.length).toBe(6);
  });

  it('drawings with no upload batch, or an unknown one, go to the ungrouped bucket', () => {
    const manual = member(); const stray = member();
    const pk = buildPackageGroups(groupLogicalDrawings([manual, stray]), new Map([[manual.id, null], [stray.id, 'cccccccc-0000-4000-8000-000000000003']]), [A], new Map());
    const un = pk.find((p) => p.key === SITE_DRAWING_UNGROUPED_PACKAGE_KEY)!;
    expect(un.drawings).toHaveLength(2);
    expect(pk.find((p) => p.key === A.id)!.drawings).toHaveLength(0); // an upload with nothing registered still exists as a package
  });

  it('names: custom name wins, else the upload file name without its extension', () => {
    expect(defaultPackageName('Columns Package.ZIP')).toBe('Columns Package');
    const meta: PackageMeta = { name: 'Columns Package', categoryId: 'c1', categoryName: 'Columns', categoryGroup: 'Structural / Civil' };
    const [p] = buildPackageGroups([], new Map(), [A], new Map([[A.id, { ...meta, name: 'L1 Columns' }]]));
    expect(packageDisplayName(p)).toBe('L1 Columns');
    const [q] = buildPackageGroups([], new Map(), [A], new Map());
    expect(packageDisplayName(q)).toBe('Columns Package');
  });

  describe('status roll-up never hides individual statuses', () => {
    const build = (statuses: string[]) => {
      const ms = statuses.map((s) => member({ currentWorkflowStatus: s }));
      const [p] = buildPackageGroups(groupLogicalDrawings(ms), new Map(ms.map((m) => [m.id, A.id])), [A], new Map());
      return summarisePackage(p, p.drawings);
    };
    it('one shared status is reported as that status, with its count', () => {
      const s = build(['APPROVED_WITH_COMMENTS', 'APPROVED_WITH_COMMENTS']);
      expect(s.overallStatus).toBe('APPROVED_WITH_COMMENTS');
      expect(s.statusCounts).toEqual({ APPROVED_WITH_COMMENTS: 2 });
    });
    it('different statuses are MIXED and every status stays visible in the counts', () => {
      const s = build(['APPROVED_WITH_COMMENTS', 'APPROVED_WITH_COMMENTS', 'UNDER_REVIEW', 'REJECTED']);
      expect(s.overallStatus).toBe('MIXED');
      expect(s.statusCounts).toEqual({ APPROVED_WITH_COMMENTS: 2, UNDER_REVIEW: 1, REJECTED: 1 });
    });
    it('an empty package is EMPTY, never an invented status', () => {
      expect(build([]).overallStatus).toBe('EMPTY');
    });
    it('a filter cannot make a mixed package look uniform: the roll-up uses every drawing', () => {
      const ms = [member({ currentWorkflowStatus: 'APPROVED' }), member({ currentWorkflowStatus: 'REJECTED' })];
      const [p] = buildPackageGroups(groupLogicalDrawings(ms), new Map(ms.map((m) => [m.id, A.id])), [A], new Map());
      const matched = matchingDrawings(p, { workflowStatus: 'APPROVED' });
      const s = summarisePackage(p, matched);
      expect(s.matchedCount).toBe(1);
      expect(s.drawingCount).toBe(2);
      expect(s.overallStatus).toBe('MIXED');
    });
  });

  describe('filters', () => {
    const ms = [
      member({ drawingNumber: 'COL-L01', discipline: 'ST', currentRevisionLabel: '01', currentWorkflowStatus: 'APPROVED', searchMatch: false }),
      member({ drawingNumber: 'COL-L02', discipline: 'AR', currentRevisionLabel: 'A', currentWorkflowStatus: 'UNDER_REVIEW', searchMatch: false }),
    ];
    const meta = new Map<string, PackageMeta>([[A.id, { name: 'Level Columns', categoryId: 'cat1', categoryName: 'Columns', categoryGroup: 'Structural / Civil' }]]);
    const [p] = buildPackageGroups(groupLogicalDrawings(ms), new Map(ms.map((m) => [m.id, A.id])), [A], meta);

    it('discipline, status and revision narrow the drawings', () => {
      expect(matchingDrawings(p, { discipline: 'ST' })).toHaveLength(1);
      expect(matchingDrawings(p, { workflowStatus: 'UNDER_REVIEW' })).toHaveLength(1);
      expect(matchingDrawings(p, { revision: 'a' })).toHaveLength(1);
      expect(matchingDrawings(p, { discipline: 'ST', workflowStatus: 'UNDER_REVIEW' })).toHaveLength(0);
    });
    it('search matches drawing number, package name and category name', () => {
      expect(matchingDrawings(p, { search: 'l02' })).toHaveLength(1);
      expect(matchingDrawings(p, { search: 'level columns' })).toHaveLength(2);
      expect(matchingDrawings(p, { search: 'structural' })).toHaveLength(2);
      expect(matchingDrawings(p, { search: 'zzz' })).toHaveLength(0);
    });
    it('upload date and category filter the package as a whole', () => {
      expect(matchingDrawings(p, { uploadedFrom: '2026-12-10', uploadedTo: '2026-12-10' })).toHaveLength(2);
      expect(matchingDrawings(p, { uploadedFrom: '2026-12-11' })).toHaveLength(0);
      expect(matchingDrawings(p, { categoryId: 'cat1' })).toHaveLength(2);
      expect(matchingDrawings(p, { categoryId: 'other' })).toHaveLength(0);
    });
    it('hasActiveFilters ignores blank values', () => {
      expect(hasActiveFilters({ search: '  ' })).toBe(false);
      expect(hasActiveFilters({ revision: 'A' })).toBe(true);
    });
  });

  it('packages are listed newest upload first with the ungrouped bucket last', () => {
    const mk = (key: string, uploadedAt?: string) => ({ key, uploadedAt } as never);
    const sorted = sortPackages([mk(SITE_DRAWING_UNGROUPED_PACKAGE_KEY), mk('a', '2026-12-01T00:00:00Z'), mk('b', '2026-12-09T00:00:00Z')]);
    expect(sorted.map((s) => s.key)).toEqual(['b', 'a', SITE_DRAWING_UNGROUPED_PACKAGE_KEY]);
  });
});
