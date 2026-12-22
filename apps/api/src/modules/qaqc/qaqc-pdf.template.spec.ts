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

import { renderQaqcPdf, type QaqcPdfData } from './qaqc-pdf.template';
import { SIGNAL, BLUEPRINT, OK, INK_MUTED } from '../../common/pdf/brand';

type El = { type: unknown; props: Record<string, unknown> };
const findText = (node: unknown, text: string): El | undefined => {
  if (Array.isArray(node)) { for (const n of node) { const r = findText(n, text); if (r) return r; } return undefined; }
  if (!node || typeof node !== 'object') return undefined;
  const el = node as El;
  if (el.type === 'Text' && el.props.children === text) return el;
  return findText(el.props?.children, text);
};
const lastTree = () => {
  const calls = (jest.requireMock('@react-pdf/renderer') as { renderToBuffer: jest.Mock }).renderToBuffer.mock.calls;
  return calls[calls.length - 1][0];
};
const badgeColor = (text: string) => ((findText(lastTree(), text)!.props.style as Array<{ color?: string }>)[1]).color;

const base: QaqcPdfData = { recordNumber: 'NCR-003', recordType: 'ncr', status: 'open', priority: 'high', subject: 'Honeycombing', description: 'Column C4', disciplineLabel: 'Civil', projectName: 'Villa 2', createdAt: '2026-12-01' };
const lines = async (d: Partial<QaqcPdfData> = {}) => (await renderQaqcPdf({ ...base, ...d })).toString().split('\n');

describe('renderQaqcPdf', () => {
  it.each([
    ['ncr', 'NON-CONFORMANCE REPORT'], ['sor', 'SITE OBSERVATION REPORT'], ['wir', 'WORK INSPECTION REQUEST'], ['mir', 'MATERIAL INSPECTION REQUEST'],
  ] as const)('titles a %s record "%s"', async (recordType, title) => {
    expect(await lines({ recordType })).toContain(title);
  });

  it('shows the status badge text and colour for known statuses and upper-cases unknown ones in muted ink', async () => {
    await renderQaqcPdf(base); expect(badgeColor('OPEN')).toBe(SIGNAL);
    await renderQaqcPdf({ ...base, status: 'pending_confirmation' }); expect(badgeColor('PENDING CONFIRMATION')).toBe(BLUEPRINT);
    await renderQaqcPdf({ ...base, status: 'closed' }); expect(badgeColor('CLOSED')).toBe(OK);
    await renderQaqcPdf({ ...base, status: 'reopened' }); expect(badgeColor('REOPENED')).toBe(SIGNAL);
    await renderQaqcPdf({ ...base, status: 'void' }); expect(badgeColor('VOID')).toBe(INK_MUTED);
  });

  it('prints details with capitalised priority, discipline suffix, dashes and eyebrow code', async () => {
    const l = await lines({ projectCode: 'V2', disciplineOther: 'Precast' });
    expect(l).toEqual(expect.arrayContaining(['Villa 2 · V2', 'NCR-003', 'Honeycombing', 'Civil — Precast', 'High', 'Column C4', '—  ·  2026-12-01']));
    expect(l.filter((x) => x === '—')).toHaveLength(2);
  });

  it('omits response, comment and responder/confirmer columns when absent', async () => {
    const l = await lines();
    expect(l).not.toContain('Response');
    expect(l).not.toContain('Responded By');
    expect(l).not.toContain('Confirmed By');
    expect(l.some((x) => x.startsWith('QAQC'))).toBe(false);
  });

  it('shows response, responder and confirmer, dashing missing dates, and names the comment by status', async () => {
    const l = await lines({ response: 'Repaired', respondedByName: 'Sub', confirmedByName: 'QA', confirmedAt: 'd2', confirmationComment: 'Accepted', issuedByName: 'Eng' });
    expect(l).toEqual(expect.arrayContaining(['Response', 'Repaired', 'Responded By', 'Sub  ·  —', 'Confirmed By', 'QA  ·  d2', 'QAQC Confirmation Comment', 'Accepted', 'Eng  ·  2026-12-01']));
    expect(await lines({ status: 'reopened', confirmationComment: 'Not acceptable' })).toContain('QAQC Rejection Comment');
  });
});
