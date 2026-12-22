// @react-pdf/renderer is ESM-only and can't load under ts-jest's CommonJS
// runtime, so it is replaced by a fake whose renderToBuffer flattens the
// element tree to its text (one string per line) and records the tree.
jest.mock('@react-pdf/renderer', () => {
  const texts = (node: unknown, out: string[]): string[] => {
    if (node == null || typeof node === 'boolean') return out;
    if (typeof node === 'string' || typeof node === 'number') { out.push(String(node)); return out; }
    if (Array.isArray(node)) { node.forEach((n) => texts(n, out)); return out; }
    const el = node as { type: unknown; props: Record<string, unknown> };
    if (typeof el.type === 'function') return texts((el.type as (p: unknown) => unknown)(el.props), out);
    if (el.type === 'Image') out.push('[image]');
    if (typeof el.props?.render === 'function') out.push(String((el.props.render as (a: unknown) => unknown)({ pageNumber: 1, totalPages: 1 })));
    const kids = el.props?.children;
    if (el.type === 'Text') { const parts = texts(kids, []); if (parts.length) out.push(parts.join('')); return out; }
    return texts(kids, out);
  };
  return {
    Document: 'Document', Page: 'Page', View: 'View', Text: 'Text', Image: 'Image', Link: 'Link',
    Svg: 'Svg', Path: 'Path', Rect: 'Rect', Circle: 'Circle', G: 'G', Line: 'Line', Polygon: 'Polygon',
    StyleSheet: { create: <T,>(s: T) => s },
    Font: { register: jest.fn(), registerHyphenationCallback: jest.fn() },
    renderToBuffer: jest.fn(async (el: unknown) => Buffer.from(texts(el, []).join('\n'))),
  };
});

import { renderProgressReportPdf, type ProgressReportPdfData, type ProgressReportPdfIssueRow } from './progress-report-pdf.template';

type El = { type: unknown; props: Record<string, unknown> };
const findAll = (node: unknown, pred: (e: El) => boolean, out: El[] = []): El[] => {
  if (Array.isArray(node)) { node.forEach((n) => findAll(n, pred, out)); return out; }
  if (!node || typeof node !== 'object') return out;
  const el = node as El;
  if (pred(el)) out.push(el);
  findAll(el.props?.children, pred, out);
  return out;
};
const lastTree = () => {
  const calls = (jest.requireMock('@react-pdf/renderer') as { renderToBuffer: jest.Mock }).renderToBuffer.mock.calls;
  return calls[calls.length - 1][0];
};

const base: ProgressReportPdfData = {
  projectName: 'Tower C', dateFrom: '2026-12-01T00:00:00Z', dateTo: '2026-12-15T00:00:00Z', generatedAt: 'now',
  captures: [], newIssues: [], closedIssues: [], overdueIssues: [], blockers: [],
};
const row = (n: string, over: Partial<ProgressReportPdfIssueRow> = {}): ProgressReportPdfIssueRow => ({ issueNumber: n, title: `T ${n}`, status: 'open', priority: 'critical', ...over });
const lines = async (d: Partial<ProgressReportPdfData> = {}) => (await renderProgressReportPdf({ ...base, ...d })).toString().split('\n');

describe('renderProgressReportPdf', () => {
  it('prints the header with a UK-formatted date range, with scope prefixed when given', async () => {
    expect(await lines()).toEqual(expect.arrayContaining(['Tower C', 'PROGRESS REPORT', '01/12/2026 – 15/12/2026', 'Generated now']));
    expect(await lines({ projectCode: 'TC', buildingName: 'B1', levelName: 'L2' })).toEqual(expect.arrayContaining(['Tower C · TC', 'B1 · L2 · 01/12/2026 – 15/12/2026']));
    expect(await lines({ levelName: 'L2' })).toContain('L2 · 01/12/2026 – 15/12/2026');
  });

  it('shows every empty state and no element progress section when there is none', async () => {
    const l = await lines();
    expect(l).toEqual(expect.arrayContaining(['No captures in this date range.', 'No new issues in this date range.', 'No issues closed in this date range.', 'No overdue issues.', 'No critical/high-priority open issues.']));
    expect(l).not.toContain('Planned vs Actual Progress');
    expect(await lines({ elementProgress: { overallCompletionPct: 10, byLevel: [] } })).not.toContain('Planned vs Actual Progress');
  });

  it('counts each list in the tiles and flags overdue/blocker counts only when above zero', async () => {
    await renderProgressReportPdf({ ...base, captures: [{ capturedAt: '2026-12-02T00:00:00Z' }], newIssues: [row('1'), row('2')], overdueIssues: [row('3')] });
    const tree = lastTree();
    const tileValues = findAll(tree, (e) => e.type === 'Text' && Array.isArray(e.props.style) && (e.props.style as unknown[]).length === 2 && typeof e.props.children === 'string' && /^\d+$/.test(e.props.children as string)).slice(0, 5);
    expect(tileValues.map((t) => t.props.children)).toEqual(['1', '2', '0', '1', '0']);
    const flagged = tileValues.map((t) => Object.keys((t.props.style as object[])[1]).length > 0);
    expect(flagged).toEqual([false, false, false, true, false]);
  });

  it('captions captures by location, then title, then "Capture", with an image or placeholder', async () => {
    const l = await lines({ captures: [
      { locationName: 'Lobby', title: 'x', capturedAt: '2026-12-03T10:00:00Z', imageBuffer: Buffer.from('i') },
      { title: 'Roof', capturedAt: '2026-12-04T10:00:00Z' },
      { capturedAt: '2026-12-05T10:00:00Z' },
    ] });
    expect(l).toEqual(expect.arrayContaining(['Lobby · 03/12/2026', 'Roof · 04/12/2026', 'Capture · 05/12/2026']));
    expect(l.filter((x) => x === '[image]')).toHaveLength(1);
  });

  it('renders issue tables with capitalised status/priority and dashes for missing location/assignee', async () => {
    const l = await lines({ blockers: [row('ISS-9', { status: 'in_progress', locationName: 'Core', assignedToName: 'Ana' }), row('ISS-10')] });
    expect(l).toEqual(expect.arrayContaining(['ISS-9', 'T ISS-9', 'In progress', 'Critical', 'Core', 'Ana', 'ISS-10', 'Open']));
    expect(l.filter((x) => x === '—')).toHaveLength(2);
  });

  it('renders element progress per level, treating null percentages as 0', async () => {
    const l = await lines({ elementProgress: { overallCompletionPct: null, byLevel: [
      { levelName: 'L1', buildingName: 'B1', elementTotal: 10, elementComplete: 4, elementCompletionPct: 40 },
      { levelName: 'L2', buildingName: 'B1', elementTotal: 0, elementComplete: 0, elementCompletionPct: null },
    ] } });
    expect(l).toEqual(expect.arrayContaining(['Planned vs Actual Progress', 'Overall element completion: 0%', 'L1', '4/10', '40%', 'L2', '0/0', '0%']));
  });
});
