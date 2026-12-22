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

import { renderRiskPdf, type RiskPdfData } from './risk-pdf.template';
import { SIGNAL, OK, DANGER, HIGH, INK } from '../../common/pdf/brand';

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
const textColor = (tree: unknown, text: string) => {
  const [el] = findAll(tree, (e) => e.type === 'Text' && e.props.children === text);
  const style = el.props.style as Array<{ color?: string }>;
  return [...style].reverse().find((s) => s && s.color)?.color;
};

const base: RiskPdfData = {
  projectName: 'Tower B', generatedAt: 'today', overallScore: 72, overallLevel: 'HIGH', overallScoreTrendPct: 12,
  criticalCount: 2, highCount: 0, increasingCount: 1, overdueCount: 0, totalOpenRisks: 9,
  byDiscipline: [], clusters: [], topRisks: [], register: [], dataAvailabilityNotes: ['Issues: live', 'RFIs: none'],
};
const lines = async (d: Partial<RiskPdfData> = {}) => (await renderRiskPdf({ ...base, ...d })).toString().split('\n');

describe('renderRiskPdf', () => {
  it('prints the header and the executive summary tiles', async () => {
    const l = await lines({ projectCode: 'TB' });
    expect(l).toEqual(expect.arrayContaining(['Tower B · TB', 'PROJECT RISK INTELLIGENCE REPORT', 'Generated today', 'Executive Summary',
      '72/100', 'Overall Score', 'HIGH', '+12%', '7-Day Trend', '9', 'Open Risks', '2', 'Critical']));
  });

  it('colours a rising trend red and a falling trend green, and shows N/A without a trend', async () => {
    await renderRiskPdf(base);
    expect(textColor(lastTree(), '+12%')).toBe(SIGNAL);
    await renderRiskPdf({ ...base, overallScoreTrendPct: -5 });
    expect(textColor(lastTree(), '-5%')).toBe(OK);
    expect(await lines({ overallScoreTrendPct: null })).toContain('N/A');
  });

  it('only colours critical/high/overdue counts when they are above zero', async () => {
    await renderRiskPdf({ ...base, criticalCount: 3, highCount: 0, overdueCount: 0, increasingCount: 7, totalOpenRisks: 8 });
    const tree = lastTree();
    expect(textColor(tree, '3')).toBe(DANGER);
    expect(textColor(tree, '0')).toBe(INK);
  });

  it('shows the AI briefing card only when a briefing is given', async () => {
    expect(await lines()).not.toContain('AI-Generated Briefing');
    expect(await lines({ aiBriefing: 'Risks are rising on level 3.' })).toEqual(expect.arrayContaining(['AI-Generated Briefing', 'Risks are rising on level 3.']));
  });

  it('shows empty-state text for the chart, clusters and both risk tables', async () => {
    const l = await lines();
    expect(l).toContain('No data');
    expect(l).toContain('No risk clusters detected.');
    expect(l.filter((x) => x === 'No open risks currently recorded.')).toHaveLength(2);
  });

  it('lists clusters, a discipline bar chart and risk rows with capitalised level/status/trend', async () => {
    const risk = { title: 'Late steel', category: 'Schedule', discipline: 'Structural', score: 81, level: 'CRITICAL', status: 'open', trend: 'increasing' };
    const l = await lines({
      clusters: [{ location: 'Level 3', connectedRiskCount: 4, averageScore: 66 }],
      byDiscipline: [{ label: 'mechanical_and_plumbing', count: 4 }, { label: 'civil', count: 2 }],
      topRisks: [risk], register: [{ ...risk, discipline: undefined, title: 'Rain', level: 'HIGH', status: 'in_progress' }],
    });
    expect(l).toEqual(expect.arrayContaining(['Level 3', '4', '66', 'Mechanical and', 'Civil',
      'Late steel', 'Schedule (Structural)', '81', 'CRITICAL', 'Open', 'Increasing', 'Rain', 'Schedule', 'In progress']));
    const tree = lastTree();
    const rects = findAll(tree, (e) => e.type === 'Rect');
    expect(rects.map((r) => r.props.height)).toEqual([60, 30]);
    expect(textColor(tree, 'CRITICAL')).toBe(DANGER);
    expect(textColor(tree, 'HIGH')).toBe(HIGH);
  });

  it('prints every data-availability note', async () => {
    expect(await lines()).toEqual(expect.arrayContaining(['Data Sources', 'Issues: live', 'RFIs: none']));
  });
});
