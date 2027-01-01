import { PROJECT_A, attachToIssue, signIn, userId, type Session } from './client';

const issues = `/projects/${PROJECT_A}/issues`;
let lead: Session;
let member: Session;
beforeAll(async () => { [lead, member] = [await signIn('lead@a.test'), await signIn('member@a.test')]; });
const as = (s: Session, method: string, path: string, body?: object) => s.call(method, path, { token: s.token, body });

describe('the life of an issue', () => {
  const issue = { title: 'Synthetic crack', issueType: 'general', discipline: 'STR', deadline: '2030-01-31' };
  let id: string;
  const step = (s: Session, action: string, body: object = {}) => as(s, 'POST', `${issues}/${id}/${action}`, body);
  const status = async () => (await as(lead, 'GET', `${issues}/${id}`)).body!.data.status;

  it('can only be given to someone who has access to the project', async () => {
    const refused = await as(lead, 'POST', issues, { ...issue, assignedTo: userId(3) });
    expect([refused.status, refused.body!.error!.code]).toEqual([400, 'ASSIGNEE_NOT_PROJECT_MEMBER']);
  });

  it('tells the person it is given to', async () => {
    const created = await as(lead, 'POST', issues, { ...issue, assignedTo: userId(2) });
    expect(created.status).toBe(201);
    id = created.body!.data.id;
    const inbox = await as(member, 'GET', '/notifications');
    expect(JSON.stringify(inbox.body)).toContain(id);
    expect(JSON.stringify((await as(lead, 'GET', '/notifications')).body)).not.toContain(id);
  });

  it('is done by the assignee and accepted only by the person who raised it', async () => {
    expect((await step(lead, 'verify', { decision: 'resolve' })).body!.error!.code).toBe('NOT_PENDING_VERIFICATION');
    expect(await attachToIssue(member, PROJECT_A, id, 'repair.jpg', 'image/jpeg')).toBe(201);
    expect((await step(member, 'submit-corrective-action', { action: 'Crack repaired' })).status).toBe(201);
    expect(await status()).toBe('pending_verification');
    // Neither the assignee nor the highest role may accept it in the creator's place.
    for (const s of [member, await signIn('admin@a.test')]) {
      expect((await step(s, 'verify', { decision: 'resolve' })).body!.error!.code).toBe('ONLY_CREATOR_CAN_RESOLVE');
    }
    expect((await step(lead, 'verify', { decision: 'reopen' })).body!.error!.code).toBe('REJECTION_COMMENT_REQUIRED');
    expect((await step(lead, 'verify', { decision: 'reopen', comment: 'Still visible' })).status).toBe(201);
    expect(await status()).toBe('reopened');
    // Sent back: the earlier photo no longer proves anything.
    expect((await step(member, 'submit-corrective-action', { action: 'Repaired again' })).body!.error!.code).toBe('EVIDENCE_REQUIRED');
    expect(await attachToIssue(member, PROJECT_A, id, 'repair-again.jpg', 'image/jpeg')).toBe(201);
    await step(member, 'submit-corrective-action', { action: 'Repaired again' });
    expect((await step(lead, 'verify', { decision: 'resolve' })).status).toBe(201);
    expect(await status()).toBe('resolved');
  });

  it('keeps a history nobody can write by hand', async () => {
    const forged = await step(member, 'activities', { activityType: 'status_change', content: 'closed' });
    expect([forged.status, forged.body!.error!.code]).toEqual([400, 'ACTIVITY_TYPE_NOT_ALLOWED']);
    const history = (await as(lead, 'GET', `${issues}/${id}/activities`)).body!.data as Array<{ activityType: string }>;
    expect(history.map((a) => a.activityType)).toEqual(expect.arrayContaining(['corrective_action', 'verification_rejected', 'verified_resolved']));
  });

  it('cannot be deleted by the assignee', async () => {
    expect((await as(member, 'DELETE', `${issues}/${id}`)).status).toBe(403);
    expect(await status()).toBe('resolved');
  });
});

it('keeps a personal task private to its owner', async () => {
  const created = await as(member, 'POST', '/me/tasks', { title: 'Synthetic private task' });
  expect(created.status).toBe(201);
  const path = `/me/tasks/${created.body!.data.id}`;
  for (const email of ['lead@a.test', 'admin@b.test']) {
    const other = await signIn(email);
    expect(JSON.stringify((await as(other, 'GET', '/me/tasks')).body)).not.toContain('Synthetic private task');
    expect((await as(other, 'PATCH', path, { title: 'Taken over' })).status).toBe(404);
    expect((await as(other, 'DELETE', path)).status).toBe(404);
  }
  expect(JSON.stringify((await as(member, 'GET', '/me/tasks')).body)).toContain('Synthetic private task');
});
