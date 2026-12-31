import { PROJECT_A, signIn } from './client';

const documents = `/projects/${PROJECT_A}/documents`;

describe('project access with real sign-ins', () => {
  it('lets a project member read the project', async () => {
    const { call, token } = await signIn('member@a.test');
    expect((await call('GET', documents, { token })).status).toBe(200);
  });

  it('refuses a colleague who is not on the project', async () => {
    const { call, token } = await signIn('outsider@a.test');
    const res = await call('GET', documents, { token });
    expect(res.status).toBe(403);
    expect(res.body!.error!.code).toBe('PROJECT_ACCESS_DENIED');
  });

  it('hides the project from the highest role of another company', async () => {
    const { call, token } = await signIn('admin@b.test');
    expect((await call('GET', `/projects/${PROJECT_A}`, { token })).status).toBe(404);
    const list = await call('GET', '/projects', { token });
    expect(list.status).toBe(200);
    expect(JSON.stringify(list.body)).not.toContain(PROJECT_A);
  });
});
