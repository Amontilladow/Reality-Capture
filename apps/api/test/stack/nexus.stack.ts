import { sampleBoq, sampleXer } from '../../src/modules/nexus/test-fixtures';
import { PROJECT_A, PROJECT_B, signIn, upload, type Session } from './client';

// The rules themselves are tested in nexus.db.spec.ts. This checks who may use them, over real requests.
const nexus = `/projects/${PROJECT_A}/nexus`;
let lead: Session;
let engineer: Session;
const as = (s: Session, method: string, path: string, body?: object) => s.call(method, `${nexus}${path}`, { token: s.token, body });

beforeAll(async () => { [lead, engineer] = [await signIn('lead@a.test'), await signIn('control@a.test')]; });

it('imports a schedule that the whole project can read', async () => {
  const storageKey = await upload(lead, `${nexus}/upload-url`, { fileName: 'plan.xer' }, sampleXer());
  const res = await as(lead, 'POST', '/schedules', { storageKey, fileName: 'plan.xer' });
  expect(res.status).toBe(201);
  expect(res.body!.data).toMatchObject({ revisionNo: 1, activities: 4 });
  const schedule = await as(engineer, 'GET', `/schedules/${res.body!.data.id}`);
  expect(schedule.body!.data.activities.find((a: { code: string }) => a.code === 'A1000')).toMatchObject({ isCritical: true });
});

it('shows rates and costs only to people who manage the project records', async () => {
  const storageKey = await upload(lead, `${nexus}/upload-url`, { fileName: 'boq.xlsx' }, await sampleBoq([['C.1', 'Columns', 'm3', 10, 100]]));
  const boq = await as(lead, 'POST', '/boq', { storageKey, fileName: 'boq.xlsx' });
  expect(boq.body!.data).toMatchObject({ items: 1 });
  expect((await as(lead, 'POST', `/boq/${boq.body!.data.id}/approve`)).status).toBe(201);

  const priced = ['/boq', '/cost', '/cost/export', '/adjustments', '/executed', '/items/elements?itemNo=C.1'];
  for (const path of priced) {
    const refused = await as(engineer, 'GET', path);
    expect({ path, status: refused.status, code: refused.body!.error!.code }).toEqual({ path, status: 403, code: 'INSUFFICIENT_PROJECT_PERMISSION' });
  }
  expect((await as(lead, 'GET', '/cost')).body!.data.lines[0]).toMatchObject({ itemNo: 'C.1', contractQty: 10 });
  // What everyone on the project may open must not carry the money either.
  const open = await as(engineer, 'GET', '/overview');
  expect(open.status).toBe(200);
  expect(JSON.stringify(open.body)).not.toMatch(/"(rate|amount|contractValue|modelValue|executedValue)"/);
});

it('needs a second person to verify an executed quantity', async () => {
  const admin = await signIn('admin@a.test');
  const entry = (await as(lead, 'POST', '/executed', { itemNo: 'C.1', period: '2026-01-31', quantity: 2 })).body!.data.id;
  expect((await as(lead, 'POST', `/executed/${entry}/review`, { approve: true })).status).toBe(400);
  expect((await as(lead, 'GET', '/cost')).body!.data.totals.executedValue).toBe(0);
  expect((await as(admin, 'POST', `/executed/${entry}/review`, { approve: true })).status).toBe(201);
  expect((await as(lead, 'GET', '/cost')).body!.data.totals.executedValue).toBe(200);
});

it('refuses an unreadable schedule, a wrong file type and a file of another project', async () => {
  const broken = await upload(lead, `${nexus}/upload-url`, { fileName: 'broken.xer' }, 'this is not a schedule');
  expect((await as(lead, 'POST', '/schedules', { storageKey: broken, fileName: 'broken.xer' })).status).toBe(400);
  expect((await as(lead, 'POST', '/upload-url', { fileName: 'plan.exe' })).status).toBe(400);
  const admin = await signIn('admin@a.test');
  const elsewhere = await upload(admin, `/projects/${PROJECT_B}/nexus/upload-url`, { fileName: 'plan.xer' }, sampleXer());
  expect((await as(lead, 'POST', '/schedules', { storageKey: elsewhere, fileName: 'plan.xer' })).status).toBe(403);
  expect((await as(lead, 'GET', '/schedules')).body!.data).toHaveLength(1);
});
