import { randomInt } from 'crypto';

export const PASSWORD = 'Synthetic-Pass-1';
export const PROJECT_A = 'c0000000-0000-4000-8000-000000000001';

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
