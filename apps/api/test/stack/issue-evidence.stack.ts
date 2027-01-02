import { PROJECT_A, attachToIssue, shareWithClient, signIn, userId, type Session } from './client';

// Owner, 1 Jan 2027: every team member except management raises issues; photos, videos and scanned documents go onto
// them, and they cannot be closed without that proof.
const project = `/projects/${PROJECT_A}`;
const call = (s: Session, method: string, path: string, body?: object) => s.call(method, `${project}${path}`, { token: s.token, body });
const id = (r: { body?: { data?: unknown } }) => (r.body!.data as { id: string }).id;

const attach = (s: Session, issueId: string, filename: string, type: string) => attachToIssue(s, PROJECT_A, issueId, filename, type);

describe('issue evidence', () => {
  beforeAll(() => shareWithClient({ issues: 'write' }));
  afterAll(() => shareWithClient({}));

  it('is required from the person who did the work, and a video or a scan will do', async () => {
    const [client, builder] = [await signIn('client@a.test'), await signIn('builder@a.test')];
    const raised = await call(client, 'POST', '/issues', {
      title: 'Synthetic defect', issueType: 'general', discipline: 'OTHER', deadline: '2030-01-31', assignedTo: userId(6),
    });
    expect(raised.status).toBe(201);
    const issue = id(raised);
    expect(await attach(client, issue, 'defect.jpg', 'image/jpeg')).toBe(201);
    const submit = () => call(builder, 'POST', `/issues/${issue}/submit-corrective-action`, { action: 'Synthetic repair' });
    // The photo of the defect, attached by someone else, is not proof of the repair; nor is an office file.
    expect((await submit()).body?.error?.code).toBe('EVIDENCE_REQUIRED');
    expect(await attach(builder, issue, 'quote.xlsx', 'application/octet-stream')).toBe(201);
    expect((await submit()).status).toBe(400);
    expect(await attach(builder, issue, 'repair.mp4', 'video/mp4')).toBe(201);
    expect((await submit()).status).toBe(201);
    const evidence = (await call(client, 'GET', `/issues/${issue}/evidence`)).body!.data as Array<{ fileName?: string }>;
    expect(evidence.map((e) => e.fileName).sort()).toEqual(['defect.jpg', 'repair.mp4']);
    expect((await call(client, 'POST', `/issues/${issue}/verify`, { decision: 'resolve' })).status).toBe(201);
  });

  it('takes a colleague\'s remedy PDF for a problem nobody can photograph', async () => {
    const [lead, builder, member] = [await signIn('lead@a.test'), await signIn('builder@a.test'), await signIn('member@a.test')];
    const raised = await call(lead, 'POST', '/issues', {
      title: 'Synthetic hot weather: change pour sequence', issueType: 'general', discipline: 'STR', deadline: '2030-01-31', assignedTo: userId(6),
    });
    const issue = id(raised);
    const submit = () => call(builder, 'POST', `/issues/${issue}/submit-corrective-action`, { action: 'New construction joint' });
    // The raiser's own PDF describes the problem.
    expect(await attach(lead, issue, 'forecast.pdf', 'application/pdf')).toBe(201);
    expect((await submit()).status).toBe(400);
    expect(await attach(member, issue, 'construction-joint.pdf', 'application/pdf')).toBe(201);
    expect((await submit()).status).toBe(201);
  });

  it('is required for an operational closure too', async () => {
    const admin = await signIn('admin@a.test');
    const issue = id(await call(admin, 'POST', '/issues', { title: 'Synthetic', issueType: 'general', discipline: 'OTHER', deadline: '2030-01-31' }));
    expect((await call(admin, 'POST', `/issues/${issue}/close`)).status).toBe(400);
    expect(await attach(admin, issue, 'signed-note.pdf', 'application/pdf')).toBe(201);
    expect((await call(admin, 'POST', `/issues/${issue}/close`)).status).toBe(201);
  });
});
