import { execFile } from 'child_process';
import { promisify } from 'util';
import { client, userId, PROJECT_A, PROJECT_B, signIn, type Session } from './client';

// Sweeps over EVERY route the running API documents (/api/docs-json), so a new module is covered the day it is added.
type Route = { method: string; path: string };
let routes: Route[];
const NO_SUCH_ID = 'd0000000-0000-4000-8000-000000000001';
const SECRET = 'TOWER-B-ONLY';

const isProjectRoute = (r: Route) => /^\/projects\/\{(projectId|id)\}/.test(r.path);
const fill = (path: string, project: string, id: string) => path.replace(/^\/projects\/\{\w+\}/, `/projects/${project}`).replace('{projectId}', project).replace(/\{\w+\}/g, id);
const ask = (r: Route, project: string, id: string, token?: string) =>
  raw(r.method, fill(r.path, project, id), token);

// Every request comes from its own address, so a sweep does not run into the rate limits. Answers may be files or pages.
async function raw(method: string, path: string, token?: string) {
  const n = Math.floor(Math.random() * 0xffffff);
  const res = await fetch(`${process.env.STACK_API_URL}${path}`, {
    method, redirect: 'manual',
    headers: { 'x-forwarded-for': `10.${n >> 16}.${(n >> 8) & 255}.${n & 255}`, 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: method === 'GET' || method === 'DELETE' ? undefined : '{}',
  });
  return { status: res.status, text: await res.text() };
}

async function sweep<T>(list: T[], check: (item: T) => Promise<string | null>): Promise<string[]> {
  const problems: string[] = [];
  const queue = [...list];
  await Promise.all(Array.from({ length: 8 }, async () => {
    for (let item = queue.shift(); item !== undefined; item = queue.shift()) {
      const problem = await check(item);
      if (problem) problems.push(problem);
    }
  }));
  return problems.sort();
}

beforeAll(async () => {
  const doc = await (await fetch(`${new URL(process.env.STACK_API_URL!).origin}/api/docs-json`)).json() as { paths: Record<string, object> };
  routes = Object.entries(doc.paths).flatMap(([path, methods]) => Object.keys(methods).map((m) => ({ method: m.toUpperCase(), path: path.replace('/api/v1', '') })));
  expect(routes.length).toBeGreaterThan(700); // an empty list would make every sweep below pass
  expect(routes.filter(isProjectRoute).length).toBeGreaterThan(380);
});

// Open without a sign-in on purpose. Adding a line here is a security decision: say why in the pull request.
const PUBLIC = [
  'GET /health', 'GET /health/ready', 'GET /status', 'POST /telemetry/web-vitals', 'POST /contact', 'POST /demo-requests',
  // Signing in, joining and recovering an account
  'POST /auth/login', 'GET /auth/invitation', 'POST /auth/accept-invitation', 'POST /auth/self-signup', 'GET /auth/signup-info',
  'POST /auth/forgot-password', 'POST /auth/reset-password', 'POST /company/register',
  // The secret link is the credential
  'GET /public/rfis/external/{token}', 'POST /public/rfis/external/{token}/respond', 'POST /public/rfis/external/{token}/review',
  'POST /public/rfis/external/{token}/comments', 'GET /public/progress-reports/{token}', 'GET /public/documents/{token}',
  'GET /public/qr/{token}', 'GET /public/qr/{token}/file', 'GET /public/meetings/{token}', 'POST /public/meetings/{token}/join',
  // File sharing rooms
  'GET /share/config', 'GET /share/rooms/{room}/events', 'POST /share/rooms/{room}/signal', 'GET /share/stored/{id}',
  // Public profile page
  'GET /public/owner-profile', 'GET /public/owner-profile/photo', 'GET /public/owner-profile/{kind}', 'GET /public/owner-profile/image/{id}', 'POST /public/owner-profile/message',
  // Return addresses of other services: each checks a signature or a one-time state
  'POST /subscription/webhooks/stripe', 'GET /mail/microsoft/callback', 'GET /email-integration/outlook/callback', 'GET /email-integration/gmail/callback',
  'GET /me/calendar-connections/outlook/callback', 'GET /workforce/calendar-integration/google-calendar/callback',
];

it('needs a sign-in on every route that is not on the public list', async () => {
  const open: string[] = [];
  await sweep(routes, async (r) => {
    if ((await ask(r, PROJECT_A, NO_SUCH_ID)).status !== 401) open.push(`${r.method} ${r.path}`);
    return null;
  });
  expect(open.sort()).toEqual([...PUBLIC].sort());
});

it('refuses a colleague who is not on the project on every project route', async () => {
  const { token } = await signIn('outsider@a.test');
  expect(await sweep(routes.filter(isProjectRoute), async (r) => {
    const res = await ask(r, PROJECT_A, NO_SUCH_ID, token);
    return res.status === 403 && res.text.includes('PROJECT_ACCESS_DENIED') ? null : `${r.method} ${r.path} -> ${res.status}`;
  })).toEqual([]);
});

describe('records of another project', () => {
  let admin: Session;
  const ids: Record<string, string> = {};

  beforeAll(async () => {
    admin = await signIn('admin@a.test');
    const day = '2030-01-31';
    const text = { title: SECRET, subject: SECRET, name: SECRET };
    const create = async (what: string, body: object) => {
      const res = await admin.call('POST', `/projects/${PROJECT_B}/${what}`, { token: admin.token, body });
      if (res.status !== 201) throw new Error(`${what}: ${res.status} ${JSON.stringify(res.body)}`);
      ids[what] = res.body!.data.id;
    };
    await create('issues', { title: text.title, issueType: 'general', discipline: 'OTHER', deadline: day });
    await create('rfis', { subject: text.subject, question: SECRET, discipline: 'architectural' });
    await create('snag-items', { title: text.title });
    await create('submittals', { title: text.title });
    await create('transmittals', { subject: text.subject, recipientName: SECRET, items: SECRET });
    await create('qa-inspections', { title: text.title, checklist: SECRET });
    await create('qaqc', { recordType: 'ncr', subject: text.subject, description: SECRET, discipline: 'architectural' });
    await create('documents', { docType: 'other', title: text.title, source: 'manual_link', externalUrl: 'https://example.test/x' });
    await create('buildings', { name: text.name });
  });

  const readable = () => routes.filter((r) => r.method === 'GET');

  // The project lead of Tower A may do almost anything there. Tower B's ids must still get them nothing.
  it('cannot be read through a project the caller does belong to, on any route', async () => {
    const { token } = await signIn('lead@a.test');
    const withId = readable().filter((r) => /\{/.test(r.path.replace(/\{projectId\}/, '').replace(/^\/projects\/\{id\}/, '')));
    expect(withId.length).toBeGreaterThan(100);
    const pairs = withId.flatMap((r) => Object.entries(ids).map(([kind, id]) => ({ r, kind, id })));
    expect(await sweep(pairs, async ({ r, kind, id }) => {
      const res = await ask(r, PROJECT_A, id, token);
      return res.text.includes(SECRET) ? `${r.method} ${r.path} shows a record from ${kind}` : null;
    })).toEqual([]);
  });

  it('stay hidden from the highest role of another company, on every route', async () => {
    const { token } = await signIn('admin@b.test');
    const pairs = readable().flatMap((r) => Object.values(ids).map((id) => ({ r, id })));
    expect(await sweep(pairs, async ({ r, id }) => {
      const res = await ask(r, PROJECT_B, id, token);
      return res.text.includes(SECRET) ? `${r.method} ${r.path}` : null;
    })).toEqual([]);
  });

  it('cannot be deleted from another project or by another company', async () => {
    for (const [email, project] of [['lead@a.test', PROJECT_A], ['admin@b.test', PROJECT_B]]) {
      const { call, token } = await signIn(email);
      for (const [kind, id] of Object.entries(ids).filter(([k]) => k !== 'documents')) {
        const { status } = await call('DELETE', `/projects/${project}/${kind}/${id}`, { token });
        expect({ kind, refused: status === 403 || status === 404 }).toEqual({ kind, refused: true });
      }
    }
    // The control: they all still exist, and the marker the sweeps look for really is in the answers.
    for (const [kind, id] of Object.entries(ids).filter(([k]) => k !== 'buildings')) {
      const res = await raw('GET', `/projects/${PROJECT_B}/${kind}/${id}`, admin.token);
      expect({ kind, status: res.status, marked: res.text.includes(SECRET) }).toEqual({ kind, status: 200, marked: true });
    }
  });

  // Every route and every method, with ids that belong to Company A. Whatever the answer, nothing of A's may move.
  it('leave another company unable to change or read anything of theirs, on any route and method', async () => {
    const url = new URL(process.env.STACK_PG_ADMIN_URL!);
    url.pathname = '/m4os_stack_test';
    // Asynchronous on purpose: blocking here lets the API close idle connections under the next request.
    const query = async (q: string) => (await promisify(execFile)('psql', [url.toString(), '-At', '-c', q])).stdout.trim();
    const tables = (await query("SELECT table_name FROM information_schema.columns WHERE table_schema = 'public' AND column_name = 'company_id' ORDER BY 1")).split('\n');
    // Email to this stack always fails and the queue retries it for over a minute, rewriting these four columns while the
    // sweep runs. Every other column, and the number of rows, must still not move.
    const row = (t: string) => (t === 'notification_email_deliveries' ? "(to_jsonb(x) - ARRAY['status','attempts','last_error','last_attempted_at'])::text" : 'x::text');
    const everything = tables.map((t) => `SELECT '${t}' || ' ' || count(*) || ' ' || coalesce(md5(string_agg(${row(t)}, '' ORDER BY ${row(t)})), '') AS line FROM "${t}" x WHERE company_id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'`).join(' UNION ALL ');
    const snapshot = async () => (await query(`${everything} ORDER BY line`)).split('\n');
    const before = await snapshot();
    expect(tables.length).toBeGreaterThan(100);

    const { token } = await signIn('admin@b.test');
    const theirs = [...Object.values(ids), PROJECT_A, PROJECT_B, userId(1), userId(2), 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'];
    // Signing out everywhere and the like act on the caller's own account, and would end the sweep's own sign-in.
    const pairs = routes.filter((r) => !r.path.startsWith('/auth/')).flatMap((r) => theirs.map((id) => ({ r, id })));
    expect(await sweep(pairs, async ({ r, id }) => {
      const res = await ask(r, PROJECT_A, id, token);
      return res.text.includes(SECRET) || res.text.includes('@a.test') ? `${r.method} ${r.path} -> ${res.status} shows Company A` : null;
    })).toEqual([]);
    expect(await snapshot()).toEqual(before);
  }, 600_000);
});

// A 500 means the server broke, and it alerts whoever watches the logs. Wrong input must be answered as wrong input.
it.each([['unknown', NO_SUCH_ID], ['malformed', 'not-an-id']])('answers an %s id without a server error, on every route', async (_kind, id) => {
  const { token } = await signIn('admin@a.test');
  const unavailable = [
    /^GET \/tools\/(convert\/formats|pdf\/status)$/, // the services behind these are not part of this stack
    /\/site-drawing-packages\/(categories|by-batch)\/\{\w+\}$/, // waits for a database change that is on hold
    /^(GET|PATCH|POST|DELETE) \/notifications\/mobile-devices/, // same
  ];
  const list = routes.filter((r) => (r.method === 'GET' || isProjectRoute(r)) && !unavailable.some((u) => u.test(`${r.method} ${r.path}`)));
  expect(await sweep(list, async (r) => {
    const res = await ask(r, PROJECT_A, id, token);
    return res.status >= 500 ? `${r.method} ${r.path} -> ${res.status}` : null;
  })).toEqual([]);
});

it('answers an unknown route with 404', async () => {
  expect((await client()('GET', '/no-such-route')).status).toBe(404);
});
