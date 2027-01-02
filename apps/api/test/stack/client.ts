import { randomInt } from 'crypto';

export const PASSWORD = 'Synthetic-Pass-1';
export const PROJECT_A = 'c0000000-0000-4000-8000-000000000001';
/** Same company, but only admin@a.test can open it. */
export const PROJECT_B = 'c0000000-0000-4000-8000-000000000002';
export const userId = (n: number) => `a0000000-0000-4000-8000-00000000000${n}`;

export interface ApiResponse { status: number; body: { data?: any; error?: { code: string; message: string } } | null; headers: Headers }

/**
 * One simulated client machine. The API trusts one proxy hop and rate-limits per IP, so each client sends its own
 * address: suites do not use up each other's allowance, and the limits themselves stay on and testable.
 */
export function client() {
  const ip = `10.${randomInt(256)}.${randomInt(256)}.${randomInt(1, 255)}`;
  return async function call(method: string, path: string, opts: { token?: string; body?: unknown; headers?: Record<string, string> } = {}): Promise<ApiResponse> {
    const res = await fetch(`${process.env.STACK_API_URL}${path}`, {
      method,
      headers: {
        'x-forwarded-for': ip,
        ...(opts.body === undefined ? {} : { 'content-type': 'application/json' }),
        ...(opts.token ? { authorization: `Bearer ${opts.token}` } : {}),
        ...opts.headers,
      },
      body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
    });
    const text = await res.text();
    return { status: res.status, body: text ? JSON.parse(text) : null, headers: res.headers };
  };
}

export async function signIn(email: string) {
  const call = client();
  const res = await call('POST', '/auth/login', { body: { email, password: PASSWORD } });
  if (res.status !== 200) throw new Error(`Sign-in failed for ${email}: ${res.status} ${JSON.stringify(res.body)}`);
  const { accessToken, refreshToken } = res.body!.data.tokens as { accessToken: string; refreshToken: string };
  return { call, token: accessToken, refreshToken };
}

export type Session = Awaited<ReturnType<typeof signIn>>;

/** Asks for an upload link, sends the file to storage as the browser does, and returns its storage key. */
export async function upload({ call, token }: Session, path: string, request: object, file: Buffer | string): Promise<string> {
  const link = await call('POST', path, { token, body: request });
  if (link.status !== 201) throw new Error(`No upload link from ${path}: ${link.status} ${JSON.stringify(link.body)}`);
  const put = await fetch(link.body!.data.uploadUrl, { method: 'PUT', body: typeof file === 'string' ? file : new Uint8Array(file) });
  if (put.status !== 200) throw new Error(`Storage refused the file: ${put.status}`);
  return link.body!.data.storageKey;
}

/** Uploads a small file onto an issue the way the app does; returns the last status. */
export async function attachToIssue(s: Session, projectId: string, issueId: string, filename: string, type: string): Promise<number> {
  const base = `/projects/${projectId}/issues/${issueId}/attachments`;
  const asked = await s.call('POST', `${base}/upload-url`, { token: s.token, body: { filename, sizeBytes: 10 } });
  if (asked.status !== 201) return asked.status;
  const { uploadUrl, storageKey } = asked.body!.data as { uploadUrl: string; storageKey: string };
  await fetch(uploadUrl, { method: 'PUT', body: Buffer.alloc(10, 1), headers: { 'Content-Type': type } });
  return (await s.call('POST', base, { token: s.token, body: { storageKey, filename, sizeBytes: 10 } })).status;
}

/** The super admin chooses what the client company may reach on project A; {} puts it back to nothing. */
export async function shareWithClient(modules: Record<string, string>): Promise<void> {
  const admin = await signIn('admin@a.test');
  const res = await admin.call('PUT', `/projects/${PROJECT_A}/organizations/client/access`, { token: admin.token, body: { modules } });
  if (res.status !== 200) throw new Error(`Access was not saved: ${res.status} ${JSON.stringify(res.body)}`);
}
