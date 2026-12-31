import { PDFDocument } from 'pdf-lib';
import { PROJECT_A, PROJECT_B, client, signIn, upload, type Session } from './client';

const hub = `/projects/${PROJECT_A}/site-drawings`;
const documents = `/projects/${PROJECT_A}/documents`;
async function pdf(text: string): Promise<Buffer> {
  const doc = await PDFDocument.create();
  doc.addPage([842, 595]).drawText(text, { x: 50, y: 500, size: 24 });
  return Buffer.from(await doc.save());
}
const fetchFile = async (url: string) => Buffer.from(await (await fetch(url)).arrayBuffer());

describe('the life of a drawing', () => {
  let control: Session;
  let builder: Session;
  let id: string;
  let first: { id: string; file: Buffer };
  let second: { id: string; file: Buffer };
  const as = (s: Session, method: string, path: string, body?: object) => s.call(method, `${hub}${path}`, { token: s.token, body });
  const link = (s: Session, revision: string, purpose: string) => as(s, 'GET', `/revisions/${revision}/download?purpose=${purpose}`);

  beforeAll(async () => { [control, builder] = [await signIn('control@a.test'), await signIn('builder@a.test')]; });

  it('is registered with its first revision and can be found', async () => {
    const file = await pdf('Sheet revision 00');
    const storageKey = await upload(control, `${hub}/upload-url`, { filename: 'plan.pdf' }, file);
    const res = await as(control, 'POST', '', { drawingNumber: 'SYN-SD-ST-001', drawingTitle: 'Synthetic plan', revisionNumber: '00', workflowStatus: 'APPROVED', storageKey });
    expect(res.status).toBe(201);
    id = res.body!.data.id;
    first = { id: res.body!.data.currentRevision.id, file };
    const found = await as(builder, 'GET', '?search=SYN-SD-ST-001');
    expect(found.body!.data.map((d: { id: string }) => d.id)).toEqual([id]);
    expect((await as(builder, 'GET', '?search=NO-SUCH-DRAWING')).body!.data).toEqual([]);
  });

  it('keeps the old revision in its history when a new one replaces it', async () => {
    const file = await pdf('Sheet revision 01');
    const storageKey = await upload(control, `${hub}/upload-url`, { filename: 'plan.pdf' }, file);
    const res = await as(control, 'POST', `/${id}/revisions`, { revisionNumber: '01', workflowStatus: 'APPROVED', storageKey });
    expect(res.status).toBe(201);
    second = { id: res.body!.data.currentRevision.id, file };
    const history = (await as(builder, 'GET', `/${id}/revisions`)).body!.data as Array<{ id: string; revisionNumber: string; isSuperseded: boolean }>;
    expect(history.map((r) => [r.revisionNumber, r.isSuperseded])).toEqual([['01', false], ['00', true]]);
  });

  it('never hands out the unmarked file of a superseded revision, to anyone', async () => {
    const admin = await signIn('admin@a.test');
    for (const s of [admin, control, builder]) {
      expect((await link(s, first.id, 'download')).status).toBe(403);
      const view = await link(s, first.id, 'view');
      expect(view.body!.data).toMatchObject({ isSuperseded: true, watermarked: true });
      const served = await fetchFile(view.body!.data.url);
      expect((await PDFDocument.load(served)).getPageCount()).toBe(1);
      expect(served.equals(first.file)).toBe(false);
    }
  });

  it('gives the site only a stamped copy of a drawing that is not released for construction', async () => {
    expect((await link(builder, second.id, 'download')).status).toBe(403);
    const view = await link(builder, second.id, 'view');
    expect(view.body!.data).toMatchObject({ isSuperseded: false, edarStamp: 'pending' });
    expect((await fetchFile(view.body!.data.url)).equals(second.file)).toBe(false);
  });

  it('refuses approval and deletion by people who may only read', async () => {
    const clientRep = await signIn('client@a.test');
    for (const s of [clientRep, builder]) {
      expect((await as(s, 'PATCH', `/${id}/revisions/${second.id}/workflow-status`, { workflowStatus: 'APPROVED_FOR_CONSTRUCTION' })).status).toBe(403);
      expect((await as(s, 'DELETE', `/${id}`)).status).toBe(403);
      expect((await as(s, 'POST', '/bulk-delete', { ids: [id] })).status).toBe(403);
    }
    expect((await as(control, 'GET', `/${id}`)).status).toBe(200);
  });

  it('refuses a file type that is not allowed and a file that belongs elsewhere', async () => {
    expect((await as(control, 'POST', '/upload-url', { filename: 'plan.exe' })).status).toBe(400);
    const admin = await signIn('admin@a.test');
    const elsewhere = await upload(admin, `/projects/${PROJECT_B}/site-drawings/upload-url`, { filename: 'secret.pdf' }, await pdf('Other project'));
    const res = await as(control, 'POST', '', { drawingNumber: 'SYN-SD-ST-002', drawingTitle: 'Taken', revisionNumber: '00', workflowStatus: 'APPROVED', storageKey: elsewhere });
    expect(res.status).toBe(403);
  });

  it('is gone, with its history, once the project lead deletes it', async () => {
    const lead = await signIn('lead@a.test');
    expect((await as(lead, 'DELETE', `/${id}`)).status).toBe(200);
    expect((await as(lead, 'GET', `/${id}`)).status).toBe(404);
    expect((await link(lead, second.id, 'view')).status).toBe(404);
  });
});

describe('a public share link', () => {
  it('opens that one file without a sign-in, until it is revoked', async () => {
    const lead = await signIn('lead@a.test');
    const as = (method: string, path: string, body?: object) => lead.call(method, `${documents}${path}`, { token: lead.token, body });
    const file = await pdf('Shared letter');
    const storageKey = await upload(lead, `${documents}/upload-url`, { filename: 'letter.pdf' }, file);
    const id = (await as('POST', '', { docType: 'other', title: 'Shared letter', storageKey })).body!.data.id as string;
    const share = (await as('POST', `/${id}/shares`, {})).body!.data as { id: string; shareUrl: string };
    const secret = share.shareUrl.split('/').pop()!;

    const visitor = client();
    const open = await visitor('GET', `/public/documents/${secret}`);
    expect(open.status).toBe(200);
    expect(Object.keys(open.body!.data).sort()).toEqual(['docType', 'documentNumber', 'downloadUrl', 'revision', 'title']);
    expect((await fetchFile(open.body!.data.downloadUrl)).equals(file)).toBe(true);
    expect((await visitor('GET', `/public/documents/${secret.replace(/^./, (c) => (c === '0' ? '1' : '0'))}`)).status).toBe(404);

    expect(JSON.stringify((await as('GET', `/${id}/shares`)).body)).not.toContain(secret); // never shown again
    expect((await as('DELETE', `/${id}/shares/${share.id}`)).status).toBe(200);
    const closed = await visitor('GET', `/public/documents/${secret}`);
    expect([closed.status, closed.body!.error!.code]).toEqual([403, 'LINK_REVOKED']);
  });
});
