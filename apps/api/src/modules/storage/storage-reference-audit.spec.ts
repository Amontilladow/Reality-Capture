import { auditRows, classifyKey, summarize, type AuditRow } from './storage-reference-audit';

const C = '11111111-1111-4111-8111-111111111111';
const OC = '22222222-2222-4222-8222-222222222222';
const P = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const OP = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const row = (key: string | null, over: Partial<AuditRow> = {}): AuditRow => ({ table: 'documents', column: 'storage_key', rowId: 'r1', companyId: C, projectId: P, key, ...over });

describe('storage reference audit classification (read-only audit)', () => {
  it('reports nothing for a correctly shaped key or an empty reference', () => {
    expect(classifyKey(row(`${C}/documents/${P}/a.pdf`))).toEqual([]);
    expect(classifyKey(row(null))).toEqual([]);
    expect(classifyKey(row(''))).toEqual([]);
  });
  it.each([
    ['another company', `${OC}/documents/${P}/a.pdf`, 'FOREIGN_COMPANY'],
    ['another project, same company', `${C}/documents/${OP}/a.pdf`, 'WRONG_PROJECT'],
    ['traversal', `${C}/documents/${P}/../${OP}/a.pdf`, 'MALFORMED_KEY'],
    ['leading slash', `/${C}/documents/${P}/a.pdf`, 'MALFORMED_KEY'],
    ['legacy layout', `${C}/legacy/a.pdf`, 'UNEXPECTED_LAYOUT'],
  ])('flags %s', (_l, key, issue) => { expect(classifyKey(row(key))).toEqual([issue]); });

  it('does not apply project rules to non-project tables (workforce screenshots)', () => {
    expect(classifyKey(row(`${C}/workforce-screenshots/u1/x.jpg`, { projectId: null }))).toEqual([]);
  });

  it('marks keys shared across companies / projects / within one project', () => {
    const k = `${C}/documents/${P}/a.pdf`;
    const f = auditRows([row(k, { rowId: 'a' }), row(k, { rowId: 'b', companyId: OC })]);
    expect(f.filter((x) => x.issue === 'SHARED_KEY').map((x) => x.detail)).toEqual(['2 references, ACROSS COMPANIES', '2 references, ACROSS COMPANIES']);
    const g = auditRows([row(k, { rowId: 'a' }), row(k, { rowId: 'b', projectId: OP })]);
    expect(g.find((x) => x.issue === 'SHARED_KEY')!.detail).toContain('ACROSS PROJECTS');
  });

  it('summarises counts per issue', () => {
    expect(summarize(auditRows([row(`${OC}/documents/${P}/a.pdf`)]))).toEqual({ FOREIGN_COMPANY: 1 });
  });
});
