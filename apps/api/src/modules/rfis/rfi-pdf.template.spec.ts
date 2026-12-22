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

import { renderRfiPdf, type RfiPdfData } from './rfi-pdf.template';

const base: RfiPdfData = {
  rfiNumber: 'RFI-007', status: 'under_review', priority: 'high', subject: 'Slab sleeve clash',
  question: '<p>Where do the <strong>sleeves</strong> go?</p><p>Tom &amp; Jerry</p>', disciplineLabel: 'Structural',
  costImpactLevel: 'yes', costImpactAmount: 1500, costImpactCurrency: 'AED', costImpactDescription: 'Extra cores',
  timeImpactLevel: 'potential', timeImpactDays: 1, projectName: 'Yamm Villas', projectCode: 'YBV', createdByName: 'Ali', createdAt: '2026-12-01',
};
const render = async (d: Partial<RfiPdfData> = {}) => (await renderRfiPdf({ ...base, ...d })).toString().split('\n');

describe('renderRfiPdf', () => {
  it('prints the header with project eyebrow, title, number and labelled status/priority badge', async () => {
    const lines = await render();
    expect(lines).toEqual(expect.arrayContaining(['Yamm Villas · YBV', 'REQUEST FOR INFORMATION', 'RFI-007', 'Under review · High']));
  });

  it('omits the code from the eyebrow when the project has none and falls back to raw unknown enum values', async () => {
    const lines = await render({ projectCode: undefined, status: 'weird', priority: 'zzz' });
    expect(lines).toContain('Yamm Villas');
    expect(lines).toContain('weird · zzz');
  });

  it('converts the rich-text question to plain text', async () => {
    const lines = await render();
    expect(lines.join('\n')).toContain('Where do the sleeves go?\nTom & Jerry');
    expect(lines.join('\n')).not.toContain('<p>');
  });

  it('shows cost amount with currency, singular day count and the impact labels', async () => {
    const lines = await render();
    expect(lines).toEqual(expect.arrayContaining(['Yes', 'AED 1500', 'Extra cores', 'Potential', '1 day']));
    const plural = await render({ timeImpactDays: 3, costImpactCurrency: undefined });
    expect(plural).toEqual(expect.arrayContaining(['3 days', '1500']));
  });

  it('appends the "Other" discipline text and dashes empty fields', async () => {
    const lines = await render({ disciplineLabel: 'Other', disciplineOther: 'Landscape' });
    expect(lines).toContain('Other — Landscape');
    expect(lines.filter((l) => l === '—').length).toBeGreaterThanOrEqual(2); // Assigned To + Due Date
  });

  it('shows empty-state notes for comments and audit trail, and no Response section without an answer', async () => {
    const lines = await render();
    expect(lines).toContain('No comments.');
    expect(lines).toContain('No audit events recorded.');
    expect(lines).not.toContain('Response');
    expect(lines).toContain('Answered by: —');
  });

  it('lists comments, audit events, answer and answerer', async () => {
    const lines = await render({
      comments: [{ userName: 'Sara', organizationSlot: 'consultant', body: 'Please clarify', createdAt: 'd1' }, { body: 'anon', createdAt: 'd2' }],
      auditEvents: [{ action: 'created', occurredAt: 't1' }, { action: 'answered', userName: 'Omar', occurredAt: 't2' }],
      answer: '<p>Use grid B</p>', answeredByName: 'Omar', answeredAt: 'd3',
    });
    expect(lines).toEqual(expect.arrayContaining([
      'Sara (consultant)  ·  d1', 'Please clarify', 'Someone  ·  d2', 'created', 'System', 'answered', 'Omar',
      'Response', 'Use grid B', 'Answered by: Omar  ·  d3',
    ]));
  });

  it('renders all organization slots with a placeholder for a missing logo', async () => {
    const out = (await renderRfiPdf({ ...base, organizations: [{ slot: 'client', label: 'Client', buffer: Buffer.from('x') }, { slot: 'pmc', label: 'PMC' }] })).toString();
    expect(out).toContain('Client');
    expect(out).toContain('PMC');
    expect(out.split('\n').filter((l) => l === 'No logo')).toHaveLength(1);
  });

  it('labels attachments by document type, images as thumbnails, and shows response attachments before an answer exists', async () => {
    const lines = await render({
      queryAttachments: [
        { filename: 'a.pdf', documentType: 'drawing' },
        { filename: 'b.docx', documentType: 'other', documentTypeOther: 'Letter' },
        { filename: 'c.png', imageBuffer: Buffer.from('img') },
      ],
      responseAttachments: [{ filename: 'r.pdf', documentType: 'specification' }],
    });
    expect(lines).toEqual(expect.arrayContaining([
      'Query Attachments', '• a.pdf  (Drawing)', '• b.docx  (Other — Letter)', '• c.png  (Other)',
      'Response Attachments', '• r.pdf  (Specification)',
    ]));
    expect(lines.filter((l) => l === '[image]')).toHaveLength(1);
  });

  it('shows upload stamp panels only when given, dashing missing parts', async () => {
    const without = await render();
    expect(without).not.toContain('Query Upload Stamp');
    const lines = await render({ queryStamp: { stamp: 'Q-STAMP', uploadedBy: 'Ali' }, answerStamp: { stamp: 'A-STAMP', dateTime: 'now' } });
    expect(lines).toEqual(expect.arrayContaining(['Query Upload Stamp', 'Q-STAMP', 'Ali', 'Answer Upload Stamp', 'A-STAMP', 'now']));
  });
});
