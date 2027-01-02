import { readFileSync } from 'fs';
import { join } from 'path';
import { PROJECT_A, PROJECT_B, shareWithClient, signIn, upload, type Session } from './client';

// Upload link -> storage -> registration -> Redis/Bull -> IFC worker -> PostgreSQL -> API, on a real IFC4 file.
const models = `/projects/${PROJECT_A}/bim/models`;
const house = readFileSync(join(__dirname, '../../../ifc-service/test-fixtures/IfcOpenHouse_IFC4.ifc'));
let admin: Session;
beforeAll(async () => { admin = await signIn('admin@a.test'); });
const as = (s: Session, method: string, path: string, body?: object) => s.call(method, `${models}${path}`, { token: s.token, body });

async function register(name: string, file: Buffer | string): Promise<string> {
  const storageKey = await upload(admin, `${models}/upload-url`, { filename: `${name}.ifc` }, file);
  const res = await as(admin, 'POST', '', { name, storageKey, originalFilename: `${name}.ifc` });
  expect(res.status).toBe(201);
  return res.body!.data.id;
}

async function finish(id: string, seconds = 20) {
  const progress: number[] = [];
  for (const end = Date.now() + seconds * 1000; ;) {
    const res = await as(admin, 'GET', `/${id}/status`);
    expect(res.status).toBe(200);
    const now = res.body!.data as { status: string; processingProgress: number; processingError: string | null };
    progress.push(now.processingProgress);
    if (now.status === 'ready' || now.status === 'failed' || Date.now() > end) return { ...now, progress };
    await new Promise((r) => setTimeout(r, 250));
  }
}

describe('a valid model', () => {
  let id: string;
  it('goes from upload to viewable', async () => {
    id = await register('house', house);
    const done = await finish(id);
    expect(done).toMatchObject({ status: 'ready', processingProgress: 100 });
    expect(done.progress).toEqual([...done.progress].sort((a, b) => a - b)); // never moves backwards
    const list = await as(admin, 'GET', '');
    expect(list.body!.data.find((m: { id: string }) => m.id === id)).toMatchObject({ status: 'ready', elementCount: 40 });
    expect((await as(admin, 'GET', `/${id}/viewer-data`)).status).toBe(200);
  });

  it('takes a pin with its issue, but only through its own project', async () => {
    const elements = await admin.call('GET', `/projects/${PROJECT_A}/bim/elements`, { token: admin.token });
    const element = elements.body!.data[0].id as string;
    const pin = (project: string) => admin.call('POST', `/projects/${project}/bim/elements/${element}/pins`, { token: admin.token, body: { name: 'Synthetic pin' } });
    expect((await pin(PROJECT_B)).status).toBe(404);
    const created = await pin(PROJECT_A);
    expect(created.status).toBe(201);
    const raised = await admin.call('GET', `/projects/${PROJECT_A}/issues/${created.body!.data.issueId}`, { token: admin.token });
    expect(raised.body!.data).toMatchObject({ title: 'Synthetic pin', elementId: element });
  });

  it('is processed again on request with the same result', async () => {
    expect((await as(admin, 'POST', `/${id}/reprocess`)).status).toBe(201);
    expect(await finish(id)).toMatchObject({ status: 'ready' });
    const list = await as(admin, 'GET', '');
    expect(list.body!.data.find((m: { id: string }) => m.id === id)).toMatchObject({ elementCount: 40 });
  });

  it('cannot be deleted by someone who may only look, or through another project', async () => {
    await shareWithClient({ bim: 'read' });
    const viewer = await signIn('client@a.test');
    expect((await as(viewer, 'GET', `/${id}/viewer-data`)).status).toBe(200);
    expect((await as(viewer, 'DELETE', `/${id}`)).status).toBe(403);
    expect((await admin.call('DELETE', `/projects/${PROJECT_B}/bim/models/${id}`, { token: admin.token })).status).toBe(404);
    await shareWithClient({});
  });

  it('is gone with its elements once deleted', async () => {
    expect((await as(admin, 'DELETE', `/${id}`)).status).toBe(200);
    expect((await as(admin, 'GET', `/${id}/status`)).status).toBe(404);
    const elements = await admin.call('GET', `/projects/${PROJECT_A}/bim/elements`, { token: admin.token });
    expect(elements.body!.data).toEqual([]);
  });
});

it('refuses other file types and a file uploaded to another project', async () => {
  expect((await as(admin, 'POST', '/upload-url', { filename: 'model.exe' })).status).toBe(400);
  const elsewhere = await upload(admin, `/projects/${PROJECT_B}/bim/models/upload-url`, { filename: 'b.ifc' }, house);
  expect((await as(admin, 'POST', '', { name: 'Taken', storageKey: elsewhere })).status).toBe(403);
});

// The first failure. The worker still retries twice in the background, which this does not wait for.
it('ends as failed, with a reason a person can read, when the file is damaged', async () => {
  const id = await register('damaged', 'ISO-10303-21;\nthis is not a model');
  const done = await finish(id, 60);
  expect(done.status).toBe('failed');
  expect(done.processingError).toBeTruthy();
  expect(done.processingError).not.toMatch(/\bat .+:\d+|node_modules|Error:/); // no stack trace
}, 75_000);
