import { readFileSync } from 'fs';
import { join } from 'path';
import { PROJECT_A, signIn } from './client';

// Upload link -> storage -> registration -> Redis/Bull -> IFC worker -> PostgreSQL -> API, on a real IFC4 file.
const models = `/projects/${PROJECT_A}/bim/models`;

it('imports an IFC file from upload to a viewable model', async () => {
  const { call, token } = await signIn('admin@a.test');
  const file = readFileSync(join(__dirname, '../../../ifc-service/test-fixtures/IfcOpenHouse_IFC4.ifc'));

  const link = await call('POST', `${models}/upload-url`, { token, body: { filename: 'house.ifc' } });
  expect(link.status).toBe(201);
  expect((await fetch(link.body!.data.uploadUrl, { method: 'PUT', body: file })).status).toBe(200);

  const registered = await call('POST', models, { token, body: { name: 'House', storageKey: link.body!.data.storageKey, originalFilename: 'house.ifc' } });
  expect(registered.status).toBe(201);
  const id = registered.body!.data.id as string;

  let last: { status: string; processingProgress: number } | undefined;
  const progress: number[] = [];
  for (let i = 0; i < 80; i++) {
    const res = await call('GET', `${models}/${id}/status`, { token });
    expect(res.status).toBe(200);
    last = res.body!.data;
    progress.push(last!.processingProgress);
    if (last!.status === 'ready' || last!.status === 'failed') break;
    await new Promise((r) => setTimeout(r, 250));
  }
  expect(last).toMatchObject({ status: 'ready', processingProgress: 100 });
  expect(progress).toEqual([...progress].sort((a, b) => a - b)); // never moves backwards

  const list = await call('GET', models, { token });
  expect(list.body!.data.find((m: { id: string }) => m.id === id)).toMatchObject({ status: 'ready', elementCount: 40 });
  const viewer = await call('GET', `${models}/${id}/viewer-data`, { token });
  expect(viewer.status).toBe(200);
});
