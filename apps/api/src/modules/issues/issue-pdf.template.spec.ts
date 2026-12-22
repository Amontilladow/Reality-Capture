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

import { renderIssuePdf, type IssuePdfData } from './issue-pdf.template';

const base: IssuePdfData = { issueNumber: 'ISS-42', title: 'Water leak', status: 'in_progress', priority: 'high', issueTypeLabel: 'Defect', createdAt: '2026-12-01', projectName: 'Villa 9' };
const lines = async (d: Partial<IssuePdfData> = {}) => (await renderIssuePdf({ ...base, ...d })).toString().split('\n');

describe('renderIssuePdf', () => {
  it('prints the header with eyebrow, number and a capitalised status/priority badge', async () => {
    expect(await lines()).toEqual(expect.arrayContaining(['Villa 9', 'ISSUE', 'ISS-42', 'In progress · High', 'Water leak']));
    expect(await lines({ projectCode: 'V9' })).toContain('Villa 9 · V9');
  });

  it('dashes every missing info field and the missing description, and shows empty states', async () => {
    const l = await lines();
    // Discipline, Category, Assigned To, Location, Due Date, Description
    expect(l.filter((x) => x === '—')).toHaveLength(6);
    expect(l).toEqual(expect.arrayContaining(['No attachments.', 'No comments.', 'No activity recorded.', 'Raised by: —  ·  2026-12-01', 'Closed: —']));
    expect(l).not.toContain('Photos from Pin');
  });

  it('fills info fields, description, comments, activity and closing date', async () => {
    const l = await lines({
      disciplineLabel: 'MEP', categoryLabel: 'Plumbing', assignedToName: 'Rahul', locationName: 'Kitchen', deadline: '2026-12-30',
      description: 'Pipe joint failed', createdByName: 'Ali', closedAt: '2026-12-20',
      comments: [{ userName: 'Sam', body: 'On it', createdAt: 'c1' }, { body: 'Done', createdAt: 'c2' }],
      statusEvents: [{ action: 'status → closed', userName: 'Sam', occurredAt: 'e1' }, { action: 'created', occurredAt: 'e0' }],
    });
    expect(l).toEqual(expect.arrayContaining(['MEP', 'Plumbing', 'Rahul', 'Kitchen', '2026-12-30', 'Pipe joint failed',
      'Sam  ·  c1', 'On it', 'Someone  ·  c2', 'status → closed', 'System', 'Raised by: Ali  ·  2026-12-01', 'Closed: 2026-12-20']));
    expect(l).not.toContain('—');
  });

  it('lists file attachments as text and images as captioned thumbnails, plus a pin photos section', async () => {
    const l = await lines({
      attachments: [{ filename: 'report.pdf' }, { filename: 'photo.jpg', imageBuffer: Buffer.from('x') }],
      pinPhotos: [{ filename: 'pin1.jpg', imageBuffer: Buffer.from('y') }],
    });
    expect(l).toEqual(expect.arrayContaining(['• report.pdf', '• photo.jpg', 'Photos from Pin', '• pin1.jpg']));
    expect(l.filter((x) => x === '[image]')).toHaveLength(2);
  });
});
