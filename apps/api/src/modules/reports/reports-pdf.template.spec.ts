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

import { renderReportsPdf, type ReportsPdfData, type ReportsPdfSectionData } from './reports-pdf.template';

type El = { type: unknown; props: Record<string, unknown> };
const findAll = (node: unknown, type: string, out: El[] = []): El[] => {
  if (Array.isArray(node)) { node.forEach((n) => findAll(n, type, out)); return out; }
  if (!node || typeof node !== 'object') return out;
  const el = node as El;
  if (el.type === type) out.push(el);
  findAll(el.props?.children, type, out);
  return out;
};
const lastTree = () => {
  const calls = (jest.requireMock('@react-pdf/renderer') as { renderToBuffer: jest.Mock }).renderToBuffer.mock.calls;
  return calls[calls.length - 1][0];
};

const section = (over: Partial<ReportsPdfSectionData> = {}): ReportsPdfSectionData => ({
  title: 'Issues', summaryTiles: [{ label: 'Total', value: 12 }, { label: 'Overdue', value: '3' }],
  byStatus: { open: 2, in_progress: 1, closed: 0 }, byPriority: { high: 4, low: 1 }, byCategory: {},
  categoryLabel: 'Discipline', openItems: [], ...over,
});
const data = (over: Partial<ReportsPdfData> = {}): ReportsPdfData => ({
  projectName: 'Tower A', generatedAt: '22 Dec 2026', issues: section(), snagging: section({ title: 'Snags', byStatus: {}, byPriority: {}, categoryLabel: 'Trade' }), ...over,
});
const lines = async (d: ReportsPdfData) => (await renderReportsPdf(d)).toString().split('\n');

describe('renderReportsPdf', () => {
  it('prints the header with the project name (and code when set) and generation time', async () => {
    expect(await lines(data())).toEqual(expect.arrayContaining(['Tower A', 'PROJECT REPORT', 'Generated 22 Dec 2026']));
    expect(await lines(data({ projectCode: 'TA-1' }))).toContain('Tower A · TA-1');
  });

  it('renders both sections with their tiles, chart titles and open-items heading', async () => {
    const l = await lines(data());
    expect(l).toEqual(expect.arrayContaining(['Issues', '12', 'Total', '3', 'Overdue', 'By Status', 'By Priority', 'By Discipline', 'Currently Open Issues', 'Snags', 'By Trade', 'Currently Open Snags']));
  });

  it('builds a capitalised legend only for non-zero status counts, and "No data" for empty charts', async () => {
    const l = await lines(data());
    expect(l).toEqual(expect.arrayContaining(['Open (2)', 'In progress (1)']));
    expect(l).not.toContain('Closed (0)');
    // issues byCategory + snagging status/priority/category are all empty
    expect(l.filter((x) => x === 'No data')).toHaveLength(4);
  });

  it('draws one pie slice per non-zero status, and a full circle when only one status has items', async () => {
    await renderReportsPdf(data());
    let tree = lastTree();
    expect(findAll(tree, 'Path')).toHaveLength(2);
    expect(findAll(tree, 'Circle')).toHaveLength(0);
    await renderReportsPdf(data({ issues: section({ byStatus: { open: 5 } }) }));
    tree = lastTree();
    expect(findAll(tree, 'Circle')).toHaveLength(1);
    expect(findAll(tree, 'Path')).toHaveLength(0);
  });

  it('scales bars to the largest count and labels them with counts and truncated names', async () => {
    await renderReportsPdf(data({ issues: section({ byPriority: { high: 4, low: 1 }, byCategory: { mechanical_services_long: 2 } }) }));
    const rects = findAll(lastTree(), 'Rect');
    expect(rects).toHaveLength(3);
    expect(rects[0].props.height).toBe(70);
    expect(rects[1].props.height).toBeCloseTo(17.5);
    expect(rects[1].props.y).toBeCloseTo(52.5);
    const l = (await renderReportsPdf(data({ issues: section({ byCategory: { mechanical_services_long: 2 } }) }))).toString().split('\n');
    expect(l).toContain('Mechanical');
  });

  it('shows "No open items." or a table with capitalised status/priority and dashes for missing fields', async () => {
    expect(await lines(data())).toContain('No open items.');
    const l = await lines(data({ issues: section({ openItems: [
      { number: 'ISS-1', title: 'Leak', status: 'in_review', priority: 'high', category: 'plumbing', assignedToName: 'Sam' },
      { number: 'ISS-2', title: 'Crack', status: 'open', priority: 'low' },
    ] }) }));
    expect(l).toEqual(expect.arrayContaining(['Number', 'Title', 'Discipline', 'Assigned To', 'ISS-1', 'Leak', 'In review', 'High', 'Plumbing', 'Sam', 'ISS-2', 'Open', 'Low']));
    expect(l.filter((x) => x === '—')).toHaveLength(2);
  });
});
