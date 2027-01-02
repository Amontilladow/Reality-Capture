import { PROJECT_A, shareWithClient, signIn, userId, type Session } from './client';

const project = `/projects/${PROJECT_A}`;
const issue = { title: 'Synthetic issue', issueType: 'general', discipline: 'OTHER', deadline: '2030-01-31' };
const document = { docType: 'other', title: 'Synthetic link', source: 'manual_link', externalUrl: 'https://example.test/x' };
const post = async (s: Session, path: string, body: object) => (await s.call('POST', `${project}${path}`, { token: s.token, body })).status;

describe('what each role may do', () => {
  // One row per person: may they raise an issue, add a document, ask for a drawing upload, ask for a model upload.
  it.each([
    ['admin@a.test', 201, 201, 201, 201],
    ['lead@a.test', 201, 201, 201, 201],
    ['control@a.test', 201, 403, 201, 201],
    ['builder@a.test', 201, 403, 403, 403],
    ['member@a.test', 201, 403, 403, 403],
  ])('%s', async (email, raiseIssue, addDocument, uploadDrawing, uploadModel) => {
    const s = await signIn(email);
    expect({
      raiseIssue: await post(s, '/issues', issue),
      addDocument: await post(s, '/documents', document),
      uploadDrawing: await post(s, '/site-drawings/upload-url', { filename: 'a.pdf' }),
      uploadModel: await post(s, '/bim/models/upload-url', { filename: 'a.ifc' }),
      read: (await s.call('GET', `${project}/issues`, { token: s.token })).status,
    }).toEqual({ raiseIssue, addDocument, uploadDrawing, uploadModel, read: 200 });
    // What screens are told to offer is what the server then does.
    expect((await s.call('GET', `${project}/my-access`, { token: s.token })).body!.data)
      .toMatchObject({ issuesCreate: raiseIssue === 201, bimCreate: uploadModel === 201 });
  });

  // Owner, 2 Jan 2027: an outside company reaches only what the super admin gave it on the project.
  it('gives the client nothing until the super admin does, then exactly that', async () => {
    const client = await signIn('client@a.test');
    const read = async () => (await client.call('GET', `${project}/issues`, { token: client.token })).status;
    const offered = async () => (await client.call('GET', `${project}/my-access`, { token: client.token })).body!.data.issuesCreate;
    expect([await read(), await post(client, '/issues', issue), await offered()]).toEqual([403, 403, false]);
    await shareWithClient({ issues: 'read' });
    expect([await read(), await post(client, '/issues', issue), await offered()]).toEqual([200, 403, false]);
    await shareWithClient({ issues: 'write' });
    expect([await read(), await post(client, '/issues', issue), await offered()]).toEqual([200, 201, true]);
    expect((await client.call('GET', `${project}/nexus/overview`, { token: client.token })).status).toBe(403);
    expect((await client.call('PUT', `${project}/organizations/client/access`, { token: client.token, body: { modules: { bim: 'write' } } })).status).toBe(403);
    await shareWithClient({});
    expect(await read()).toBe(403);
  });

  it('keeps company-wide pages for the main contractor', async () => {
    const [client, builder] = [await signIn('client@a.test'), await signIn('builder@a.test')];
    const get = async (s: Session, path: string) => (await s.call('GET', path, { token: s.token })).status;
    for (const path of ['/auth/me', '/projects', '/notifications', '/company', '/me/preferences']) {
      expect({ path, status: await get(client, path) }).toEqual({ path, status: 200 });
    }
    for (const path of ['/library/documents', '/messages/inbox', '/chat/dm/threads', '/users', '/me/search?q=a', '/meetings', '/reports/company-summary']) {
      expect({ path, client: await get(client, path), builder: (await get(builder, path)) === 403 }).toEqual({ path, client: 403, builder: false });
    }
  });

  it('holds a Project Manager and Construction Manager to their limits, Project Lead or not', async () => {
    const rfi = { subject: 'Synthetic RFI', question: 'Synthetic question', discipline: 'structural' };
    const capture = { filename: 'a.jpg', mimeType: 'image/jpeg', sizeBytes: 10, captureType: 'photo_standard' };
    const wir = { recordType: 'wir', subject: 'Synthetic WIR', description: 'Synthetic work', discipline: 'structural' };
    const [lead, builder] = [await signIn('lead@a.test'), await signIn('builder@a.test')];
    expect(await post(lead, '/rfis', rfi)).toBe(403);
    expect(await post(lead, '/qaqc', wir)).toBe(403);
    expect(await post(builder, '/qaqc', wir)).toBe(201);
    expect(await post(builder, '/qaqc', { ...wir, recordType: 'ncr' })).toBe(403);
    expect(await post(builder, '/qaqc', { ...wir, recordType: 'mir' })).toBe(201);
    expect(await post(lead, '/qaqc', { ...wir, recordType: 'mir' })).toBe(403);
    // A site engineer may add a capture; the Construction Manager may not add a site one.
    expect(await post(await signIn('member@a.test'), '/captures/upload-url', capture)).toBe(201);
    const registered = { storageKey: 'x', originalSizeBytes: 10, originalMimeType: 'image/jpeg', captureType: 'photo_standard', capturedAt: '2030-01-01T00:00:00Z' };
    for (const s of [lead, builder]) {
      expect(await post(s, '/captures', registered)).toBe(403);
      expect((await s.call('GET', `${project}/my-access`, { token: s.token })).body!.data)
        .toMatchObject({ rfisCreate: false, capturesCreate: false });
    }
  });

  // The web app shows a Documents Hub action only if my-permissions says so. Each answer is compared with what the
  // routes behind it really do. Nothing exists under this id, so an allowed request finds nothing and changes nothing.
  // (The package route answers 503 here: the test system has no package details table while its migration is held.)
  const none = 'a0000000-0000-4000-8000-0000000000ff';
  const hub = `${project}/site-drawings`;
  const routes: Record<string, [string, string, object?][]> = {
    add: [['POST', `${hub}/${none}/re-extract`]],
    edit: [['DELETE', `${hub}/org-mappings/${none}`], ['PUT', `${project}/site-drawing-packages/by-batch/${none}`, { name: 'x' }], ['PATCH', `${hub}/import-batches/review-queue/${none}/confirm-as-revision`, { reviewNotes: 'x' }]],
    editDetails: [['PATCH', `${hub}/${none}`, { drawingTitle: 'x' }]],
    changeContractor: [['PATCH', `${hub}/${none}/contractor`, { contractorId: none }]],
    approve: [
      ['PATCH', `${hub}/${none}/revisions/${none}/workflow-status`, { workflowStatus: 'APPROVED' }],
      ['POST', `${project}/site-drawing-bulk-status/preview`, { drawingIds: [none], packageKeys: [], workflowStatus: 'APPROVED' }],
      ['PATCH', `${hub}/revision-conflicts/${none}`, { action: 'KEEP_EXISTING', note: 'x' }],
    ],
    delete: [['DELETE', `${hub}/${none}`], ['DELETE', `${hub}/import-activity/${none}`]],
  };
  it.each([
    ['admin@a.test', ['add', 'edit', 'editDetails', 'changeContractor', 'approve', 'delete']],
    ['lead@a.test', ['add', 'edit', 'editDetails', 'changeContractor', 'approve', 'delete']],
    ['control@a.test', ['add', 'edit', 'editDetails', 'changeContractor', 'approve']],
    ['office@a.test', ['editDetails', 'changeContractor']],
    ['builder@a.test', ['editDetails']],
    ['client@a.test', []],
    ['member@a.test', []],
  ])('%s is offered exactly the drawing actions the server accepts', async (email, expected) => {
    // The client is shown the register to read, and still offered no action on it.
    await shareWithClient({ documents: 'read' });
    const s = await signIn(email);
    const offered = (await s.call('GET', `${hub}/my-permissions`, { token: s.token })).body!.data as Record<string, boolean>;
    expect(Object.keys(offered).filter((k) => offered[k])).toEqual(expected);
    expect(Object.keys(offered).sort()).toEqual(Object.keys(routes).sort());
    for (const [action, calls] of Object.entries(routes)) {
      for (const [method, path, body] of calls) {
        const { status } = await s.call(method, path, { token: s.token, body });
        expect({ method, path, refused: status === 403, understood: [200, 201, 404, 403, 503].includes(status) }).toEqual({ method, path, refused: !offered[action], understood: true });
      }
    }
  });

  afterAll(async () => { await shareWithClient({}); });

  it('lets nobody below the administrators hand out permissions, not even to themselves', async () => {
    for (const [email, n] of [['lead@a.test', 4], ['client@a.test', 5]] as const) {
      const s = await signIn(email);
      expect(await post(s, '/permission-grants', { userId: userId(n), permission: 'manage_project_records' })).toBe(403);
      const promote = await s.call('PATCH', `/users/${userId(n)}`, { token: s.token, body: { companyRole: 'super_admin' } });
      expect(promote.status).toBeGreaterThanOrEqual(400);
    }
    const s = await signIn('client@a.test');
    expect((await s.call('GET', '/auth/me', { token: s.token })).body!.data.companyRole).toBe('client_representative');
  });
});

describe('a change of access applies to a session that is already open', () => {
  let admin: Session;
  beforeAll(async () => { admin = await signIn('admin@a.test'); });
  const adminDoes = (method: string, path: string, body?: object) => admin.call(method, path, { token: admin.token, body });

  it('granting and revoking a permission', async () => {
    const office = await signIn('office@a.test'); // only a company admin can be given one
    const offered = async () => (await office.call('GET', `${project}/site-drawings/my-permissions`, { token: office.token })).body!.data.add;
    expect(await offered()).toBe(false);
    expect(await post(office, '/documents', document)).toBe(403);
    expect((await adminDoes('POST', `${project}/permission-grants`, { userId: userId(5), permission: 'manage_project_records' })).status).toBe(400);
    expect((await adminDoes('POST', `${project}/permission-grants`, { userId: userId(9), permission: 'manage_project_records' })).status).toBe(201);
    expect(await post(office, '/documents', document)).toBe(201);
    expect(await post(office, '/site-drawings/upload-url', { filename: 'a.pdf' })).toBe(201);
    expect(await offered()).toBe(true);
    expect((await adminDoes('DELETE', `${project}/permission-grants/${userId(9)}/manage_project_records`)).status).toBe(200);
    expect(await post(office, '/documents', document)).toBe(403);
  });

  it('leaving the project, then the company', async () => {
    const leaver = await signIn('leaver@a.test');
    const read = async () => (await leaver.call('GET', `${project}/documents`, { token: leaver.token })).status;
    expect(await read()).toBe(200);
    expect((await adminDoes('DELETE', `${project}/members/${userId(8)}`)).status).toBe(200);
    expect(await read()).toBe(403);

    expect((await leaver.call('GET', '/projects', { token: leaver.token })).status).toBe(200);
    expect((await adminDoes('DELETE', `/users/${userId(8)}`)).status).toBe(200);
    expect((await leaver.call('GET', '/projects', { token: leaver.token })).status).toBe(401);
    expect((await leaver.call('POST', '/auth/refresh', { body: { refreshToken: leaver.refreshToken } })).status).toBe(401);
    await expect(signIn('leaver@a.test')).rejects.toThrow('401');
  });
});
