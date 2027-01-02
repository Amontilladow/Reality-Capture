import { randomUUID } from 'crypto';
import { PROJECT_A, PROJECT_B, signIn, upload, type Session } from './client';

// AMNEX over real requests: who may use it, and each workflow from start to end.
const HSE_ID = 'a0000000-0000-4000-8000-000000000011';
const ENGINEER_ID = 'a0000000-0000-4000-8000-000000000002';
const amnex = `/projects/${PROJECT_A}/amnex`;
let admin: Session;
let lead: Session;
let hse: Session;
let site: Session;
const as = (s: Session, method: string, path: string, body?: object) => s.call(method, `${amnex}${path}`, { token: s.token, body });
const notices = async (s: Session) => {
  const res = await s.call('GET', '/notifications?limit=100', { token: s.token });
  return JSON.stringify(res.body);
};
const today = new Date().toISOString().slice(0, 10);
const month = today.slice(0, 7);

beforeAll(async () => {
  [admin, lead, hse, site] = [await signIn('admin@a.test'), await signIn('lead@a.test'), await signIn('hse@a.test'), await signIn('member@a.test')];
});

describe('access', () => {
  it('gives each person the powers of their role on the project', async () => {
    const access = async (s: Session) => (await as(s, 'GET', '/options')).body!.data.access;
    expect(await access(hse)).toMatchObject({ view: true, report: true, record: true, investigate: true, manage: true, confidential: true });
    expect(await access(lead)).toMatchObject({ manage: true, confidential: false });
    expect(await access(site)).toMatchObject({ report: true, record: true, investigate: false, manage: false, confidential: false });
  });

  it('keeps out the client, people not on the project and other companies', async () => {
    for (const email of ['client@a.test', 'outsider@a.test', 'admin@b.test']) {
      const s = await signIn(email);
      const res = await as(s, 'GET', '/hazards');
      expect({ email, refused: res.status === 403 || res.status === 404 }).toEqual({ email, refused: true });
    }
    const client = await signIn('client@a.test');
    expect((await client.call('GET', '/amnex/projects-summary', { token: client.token })).status).toBe(403);
    // A member of Tower A cannot reach Tower B.
    expect((await site.call('GET', `/projects/${PROJECT_B}/amnex/hazards`, { token: site.token })).status).toBe(403);
  });

  it('counts only the projects the caller can open', async () => {
    const res = await site.call('GET', '/amnex/projects-summary', { token: site.token });
    expect(res.status).toBe(200);
    expect(res.body!.data.map((p: { projectId: string }) => p.projectId)).toEqual([PROJECT_A]);
  });
});

describe('hazards', () => {
  const hazard = { kind: 'hazard', title: 'Open slab edge on level 3', category: 'work_at_height', likelihood: 4, severity: 5 };
  let id: string;

  it('lets a site engineer report one once, however often the request is sent', async () => {
    const clientRequestId = randomUUID();
    const first = await as(site, 'POST', '/hazards', { ...hazard, clientRequestId });
    const again = await as(site, 'POST', '/hazards', { ...hazard, clientRequestId });
    expect(first.status).toBe(201);
    expect(first.body!.data).toMatchObject({ reference: 'HAZ-0001', status: 'open' });
    expect(again.body!.data.id).toBe(first.body!.data.id);
    id = first.body!.data.id;
    expect((await as(site, 'GET', '/hazards')).body!.data).toHaveLength(1);
    expect(await notices(hse)).toContain('HAZ-0001: critical risk reported');
  });

  it('refuses a risk rating that does not add up', async () => {
    const noControls = await as(site, 'POST', '/hazards', { ...hazard, residualLikelihood: 2, residualSeverity: 2 });
    const worse = await as(site, 'POST', '/hazards', { ...hazard, likelihood: 1, severity: 1, controls: [{ level: 'engineering', description: 'Rail' }], residualLikelihood: 5, residualSeverity: 5 });
    const outOfRange = await as(site, 'POST', '/hazards', { ...hazard, likelihood: 6 });
    expect([noControls.status, worse.status, outOfRange.status]).toEqual([400, 400, 400]);
  });

  it('is approved by an HSE lead, not by the person who sent it, and then closed', async () => {
    expect((await as(site, 'POST', `/hazards/${id}/submit`, {})).status).toBe(400);
    const edit = { ...hazard, controls: [{ level: 'engineering', description: 'Fixed edge protection' }], residualLikelihood: 1, residualSeverity: 5 };
    expect((await as(site, 'PUT', `/hazards/${id}`, edit)).status).toBe(200);
    expect((await as(site, 'POST', `/hazards/${id}/submit`, {})).body!.data.status).toBe('submitted');
    expect((await as(site, 'POST', `/hazards/${id}/approve`, {})).status).toBe(403);
    expect((await as(hse, 'POST', `/hazards/${id}/approve`, {})).body!.data.status).toBe('approved');
    expect((await as(hse, 'POST', `/hazards/${id}/close`, { note: 'Edge protected' })).body!.data.status).toBe('closed');
    expect((await as(hse, 'POST', `/hazards/${id}/close`, {})).status).toBe(400);
    const history = (await as(site, 'GET', `/records/hazard/${id}/history`)).body!.data;
    expect(history.map((e: { action: string }) => e.action)).toEqual(['reported', 'edited', 'submit', 'approve', 'close']);
  });
});

describe('risk assessments and JSA', () => {
  const row = { step: 'Lift shutter', hazard: 'Falling load', likelihood: 3, severity: 5, controls: [{ level: 'engineering', description: 'Exclusion zone' }], residualLikelihood: 1, residualSeverity: 5 };
  const doc = { kind: 'jsa', title: 'Shutter lifting', rows: [row] };

  it('keeps every approved revision', async () => {
    const created = await as(site, 'POST', '/assessments', doc);
    expect(created.body!.data).toMatchObject({ reference: 'JSA-0001', status: 'draft', revision: 1 });
    const id = created.body!.data.id;
    expect((await as(site, 'POST', `/assessments/${id}/submit`)).body!.data.status).toBe('submitted');
    expect((await as(hse, 'PUT', `/assessments/${id}`, doc)).status).toBe(400);
    expect((await as(hse, 'POST', `/assessments/${id}/return`, {})).status).toBe(400);
    expect((await as(hse, 'POST', `/assessments/${id}/approve`, {})).body!.data.status).toBe('approved');
    const revised = await as(site, 'PUT', `/assessments/${id}`, { ...doc, rows: [{ ...row, step: 'Lift and land shutter' }] });
    expect(revised.body!.data).toMatchObject({ status: 'draft', revision: 2 });
    expect(revised.body!.data.revisions).toHaveLength(1);
    expect(revised.body!.data.revisions[0].rows[0].step).toBe('Lift shutter');
  });

  it('will not let an HSE lead approve what they sent themselves', async () => {
    const id = (await as(hse, 'POST', '/assessments', doc)).body!.data.id;
    await as(hse, 'POST', `/assessments/${id}/submit`);
    expect((await as(hse, 'POST', `/assessments/${id}/approve`, {})).status).toBe(400);
    expect((await as(lead, 'POST', `/assessments/${id}/approve`, {})).status).toBe(201);
  });
});

describe('inspections', () => {
  let inspectionId: string;
  let items: { id: string; label: string }[];

  it('uses the standard checklists an HSE lead adds, and keeps old versions', async () => {
    expect((await as(site, 'POST', '/templates/standard')).status).toBe(403);
    const templates = (await as(hse, 'POST', '/templates/standard')).body!.data;
    expect(templates).toHaveLength(14);
    expect((await as(hse, 'POST', '/templates/standard')).body!.data).toHaveLength(14);

    const fire = templates.find((t: { name: string }) => t.name === 'Fire safety');
    const next = await as(hse, 'PUT', `/templates/${fire.id}`, { name: 'Fire safety', items: [...fire.items, { id: 'extra-1', label: 'Muster list is current', type: 'pass_fail' }] });
    expect(next.body!.data).toMatchObject({ version: 2, status: 'draft' });
    expect((await as(hse, 'POST', `/templates/${next.body!.data.id}/publish`)).body!.data.status).toBe('published');
    // The old version can no longer start an inspection.
    expect((await as(site, 'POST', '/inspections', { templateId: fire.id })).status).toBe(400);
    const started = await as(site, 'POST', '/inspections', { templateId: next.body!.data.id, area: 'Core 2' });
    expect(started.body!.data).toMatchObject({ reference: 'INS-0001', templateVersion: 2, status: 'draft' });
    inspectionId = started.body!.data.id;
    items = started.body!.data.items;
  });

  const answers = (first: object) => Object.fromEntries(items.map((i, n) => [i.id, n === 0 ? first : { value: 'pass' }]));

  it('cannot be signed until every failed check says what was wrong and how bad', async () => {
    await as(site, 'PUT', `/inspections/${inspectionId}`, { area: 'Core 2', answers: answers({ value: 'fail' }) });
    expect((await as(site, 'POST', `/inspections/${inspectionId}/submit`, { signedName: 'Synthetic Member' })).status).toBe(400);
  });

  it('raises one corrective action per failed check, even when submitted again', async () => {
    const fail = { value: 'fail', note: 'Extinguisher missing', severity: 'high', assigneeId: ENGINEER_ID };
    await as(site, 'PUT', `/inspections/${inspectionId}`, { area: 'Core 2', answers: answers(fail) });
    const done = await as(site, 'POST', `/inspections/${inspectionId}/submit`, { signedName: 'Synthetic Member' });
    expect(done.body!.data).toMatchObject({ status: 'submitted', failCount: 1, passCount: items.length - 1 });
    expect((await as(hse, 'POST', `/inspections/${inspectionId}/return`, { note: 'Add where' })).status).toBe(201);
    await as(site, 'PUT', `/inspections/${inspectionId}`, { area: 'Core 2', answers: answers({ ...fail, note: 'Extinguisher missing at stair B' }) });
    expect((await as(site, 'POST', `/inspections/${inspectionId}/submit`, { signedName: 'Synthetic Member' })).status).toBe(201);

    const actions = (await as(site, 'GET', `/actions?sourceId=${inspectionId}`)).body!.data;
    expect(actions).toHaveLength(1);
    expect(actions[0]).toMatchObject({ sourceReference: 'INS-0001', priority: 'high', description: 'Extinguisher missing at stair B', assigneeId: ENGINEER_ID });
    expect((await as(hse, 'POST', `/inspections/${inspectionId}/approve`, {})).body!.data.status).toBe('approved');
    expect((await as(site, 'PUT', `/inspections/${inspectionId}`, { answers: {} })).status).toBe(400);
  });
});

describe('incidents and corrective actions', () => {
  let incidentId: string;
  let actionId: string;
  const report = {
    type: 'lti', severity: 4, title: 'Fall from ladder', description: 'Operative fell from a ladder.', occurredAt: new Date(Date.now() - 3600_000).toISOString(),
    lostDays: 5, persons: [{ name: 'Private Person', injury: 'Broken wrist' }], witnesses: [{ name: 'Private Witness' }],
  };

  it('shows names only to the reporter and the HSE team', async () => {
    const created = await as(site, 'POST', '/incidents', report);
    expect(created.status).toBe(201);
    incidentId = created.body!.data.id;
    expect(created.body!.data).toMatchObject({ reference: 'INC-0001', status: 'reported', confidentialVisible: true });
    const forLead = (await as(lead, 'GET', `/incidents/${incidentId}`)).body!.data;
    expect(forLead).toMatchObject({ confidentialVisible: false, persons: [], witnesses: [] });
    expect(JSON.stringify((await as(hse, 'GET', '/incidents')).body)).not.toContain('Private Person');
    expect((await as(hse, 'GET', `/incidents/${incidentId}`)).body!.data.persons[0].name).toBe('Private Person');
    expect(await notices(lead)).toContain('INC-0001');
  });

  it('keeps the names when someone who cannot see them edits the incident', async () => {
    const res = await as(lead, 'PUT', `/incidents/${incidentId}`, { ...report, persons: [], witnesses: [], immediateActions: 'Area cordoned off' });
    expect(res.status).toBe(200);
    expect((await as(hse, 'GET', `/incidents/${incidentId}`)).body!.data.persons).toHaveLength(1);
  });

  it('restricts evidence to the reporter and the HSE team', async () => {
    const target = { entityType: 'incident', entityId: incidentId, fileName: 'scene.jpg' };
    const storageKey = await upload(site, `${amnex}/files/upload-url`, target, 'picture');
    expect((await as(site, 'POST', '/files', { ...target, storageKey })).body!.data).toHaveLength(1);
    expect((await as(hse, 'GET', `/records/incident/${incidentId}/files`)).body!.data[0].url).toContain('http');
    expect((await as(lead, 'GET', `/records/incident/${incidentId}/files`)).status).toBe(403);
    expect((await as(site, 'POST', '/files/upload-url', { ...target, fileName: 'run.exe' })).status).toBe(400);
    // A key from another project is not accepted.
    const foreign = storageKey.replace(PROJECT_A, PROJECT_B);
    expect((await as(site, 'POST', '/files', { ...target, storageKey: foreign })).status).toBe(403);
  });

  it('needs a root cause and a second person before it is approved', async () => {
    const step = (s: Session, name: string, note?: string) => as(s, 'POST', `/incidents/${incidentId}/${name}`, note ? { note } : {});
    expect((await step(site, 'investigate')).status).toBe(403);
    expect((await step(hse, 'investigate')).body!.data.status).toBe('investigating');
    const notified = await as(hse, 'PUT', `/incidents/${incidentId}`, { ...report, firstAidGiven: true, restrictedDays: 3, authorityNotifiedAt: report.occurredAt, authorityReference: 'SYN-1', potentialSeverity: 5 });
    expect(notified.body!.data).toMatchObject({ firstAidGiven: true, restrictedDays: 3, authorityReference: 'SYN-1', potentialSeverity: 5 });
    expect((await step(hse, 'submit')).status).toBe(400);
    const investigation = { team: ['Synthetic Safety'], timeline: [{ at: '08:00', event: 'Ladder used' }], fiveWhys: ['Ladder slipped'], rootCause: 'No tower access provided', contributingFactors: ['Rushing'] };
    await as(hse, 'PUT', `/incidents/${incidentId}`, { ...report, investigation });
    const action = await as(hse, 'POST', '/actions', { sourceType: 'incident', sourceId: incidentId, title: 'Provide tower access', actionType: 'preventive', priority: 'critical', assigneeId: ENGINEER_ID, dueDate: today });
    expect(action.body!.data).toMatchObject({ sourceReference: 'INC-0001', status: 'open', overdueDays: 0 });
    actionId = action.body!.data.id;
    expect((await step(hse, 'submit')).body!.data.status).toBe('pending_approval');
    expect((await step(hse, 'approve')).status).toBe(400);
    expect((await step(lead, 'approve')).body!.data.status).toBe('approved');
    const early = await step(hse, 'close');
    expect(early.status).toBe(400);
    expect(early.body!.error!.message).toContain('still open');
  });

  it('verifies a finished action independently, then closes the incident', async () => {
    const step = (s: Session, name: string, note?: string) => as(s, 'POST', `/actions/${actionId}/${name}`, note ? { note } : {});
    expect((await step(site, 'complete')).status).toBe(400);
    expect((await step(site, 'complete', 'Tower erected')).body!.data.status).toBe('pending_verification');
    expect((await step(site, 'verify')).status).toBe(403);
    expect((await step(hse, 'reject', 'Tag is missing')).body!.data.status).toBe('in_progress');
    await step(site, 'complete', 'Tag fitted');
    expect((await step(hse, 'verify')).body!.data.status).toBe('closed');
    expect((await step(hse, 'reopen', 'Tower removed')).body!.data.status).toBe('open');
    await step(hse, 'complete', 'Replaced');
    expect((await step(hse, 'verify')).status).toBe(400);
    expect((await step(admin, 'verify')).body!.data.status).toBe('closed');
    expect((await as(hse, 'POST', `/incidents/${incidentId}/close`, {})).body!.data.status).toBe('closed');
  });

  it('refuses a person from outside the company, an unknown location and a future date', async () => {
    const outside = await as(hse, 'POST', '/actions', { sourceType: 'manual', title: 'x', actionType: 'corrective', priority: 'low', assigneeId: 'a0000000-0000-4000-8000-000000000005' });
    const place = await as(site, 'POST', '/incidents', { ...report, locationId: randomUUID() });
    const future = await as(site, 'POST', '/incidents', { ...report, occurredAt: new Date(Date.now() + 86400_000).toISOString() });
    expect([outside.status, place.status, future.status]).toEqual([400, 400, 400]);
  });
});

describe('command centre', () => {
  it('gives no frequency rate until the man-hours are recorded', async () => {
    const res = await as(site, 'GET', `/dashboard?from=${month}&to=${month}`);
    expect(res.status).toBe(200);
    expect(res.body!.data.trir).toMatchObject({ value: null });
    expect(res.body!.data.trir.unavailable).toContain(month);
    expect(res.body!.data.incidents).toMatchObject({ total: 1, lostTime: 1, recordable: 1, lostDays: 5 });
    expect(res.body!.data.inspections.passRate).toBeGreaterThan(0);
  });

  it('calculates them from the hours an HSE lead enters', async () => {
    expect((await as(site, 'PUT', '/man-hours', { month, hours: 100000 })).status).toBe(403);
    expect((await as(hse, 'PUT', '/man-hours', { month, hours: 100000 })).status).toBe(200);
    const data = (await as(site, 'GET', `/dashboard?from=${month}&to=${month}`)).body!.data;
    expect(data).toMatchObject({ manHours: 100000, trir: { value: 2 }, ltifr: { value: 10 } });
    const filtered = (await as(site, 'GET', `/dashboard?from=${month}&to=${month}&area=Core`)).body!.data;
    expect(filtered.trir.value).toBeNull();
    expect(filtered.inspections.approved).toBe(1);
  });

  it('lets an HSE lead set the project’s own risk matrix', async () => {
    const matrix = { likelihood: ['1', '2', '3', '4', '5'], severity: ['a', 'b', 'c', 'd', 'e'], medium: 4, high: 8, critical: 12 };
    expect((await as(site, 'PUT', '/matrix', matrix)).status).toBe(403);
    expect((await as(hse, 'PUT', '/matrix', { ...matrix, high: 3 })).status).toBe(400);
    expect((await as(hse, 'PUT', '/matrix', matrix)).status).toBe(200);
    expect((await as(site, 'GET', '/options')).body!.data.matrix.critical).toBe(12);
    expect((await as(site, 'GET', '/options')).body!.data.people.map((p: { id: string }) => p.id)).toContain(HSE_ID);
  });
});
