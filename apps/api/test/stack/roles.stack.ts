import { PROJECT_A, signIn, userId, type Session } from './client';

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
    ['client@a.test', 403, 403, 403, 403],
    ['member@a.test', 201, 403, 403, 403],
  ])('%s', async (email, raiseIssue, addDocument, uploadDrawing, uploadModel) => {
    const s = await signIn(email);
    expect({
      raiseIssue: await post(s, '/issues', issue),
      addDocument: await post(s, '/documents', document),
      uploadDrawing: await post(s, '/site-drawings/upload-url', { filename: 'a.pdf' }),
      uploadModel: await post(s, '/bim/models/upload-url', { filename: 'a.ifc' }),
      offeredDrawingUpload: (await s.call('GET', `${project}/site-drawings/can-add`, { token: s.token })).body!.data.canAdd,
      read: (await s.call('GET', `${project}/issues`, { token: s.token })).status,
    }).toEqual({ raiseIssue, addDocument, uploadDrawing, offeredDrawingUpload: uploadDrawing === 201, uploadModel, read: 200 });
    // What screens are told to offer is what the server then does.
    expect((await s.call('GET', `${project}/my-access`, { token: s.token })).body!.data)
      .toMatchObject({ issuesCreate: raiseIssue === 201, bimCreate: uploadModel === 201 });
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
    const offered = async () => (await office.call('GET', `${project}/site-drawings/can-add`, { token: office.token })).body!.data.canAdd;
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
