import { createSign, createPrivateKey } from 'node:crypto';
import * as http2 from 'node:http2';

// Direct FCM (Android) and APNs (iOS) senders. No Expo push service and no
// extra dependency: the two provider JWTs are signed with node:crypto and the
// calls are plain HTTPS (FCM) and HTTP/2 (APNs). Credentials are read from
// the backend environment only and never reach the mobile app.

// How a failed send is handled (only 'transient' and 'rate_limited' are ever retried):
//   invalid      the provider says this token will never work again: delete it, never retry.
//   auth         our credentials are rejected (401/403): a configuration problem, retrying cannot fix it. Logged loudly.
//   rate_limited the provider asked us to slow down (429): retry later.
//   transient    network failure, timeout or provider 5xx: retry.
//   other        anything else (malformed request...): logged, not retried, token kept.
export type SendFailureKind = 'invalid' | 'auth' | 'rate_limited' | 'transient' | 'other';
export type SendResult = { ok: true } | { ok: false; kind: SendFailureKind; detail: string };
export const isRetryable = (r: SendResult): boolean => !r.ok && (r.kind === 'transient' || r.kind === 'rate_limited');

// Every outbound provider request is bounded: a stalled connection can never hold a delivery job open.
export const PROVIDER_TIMEOUT_MS = 10_000;

export interface MobilePushMessage {
  /**
   * The notification id. It is NOT an FCM collapse key: collapse keys make the provider discard older
   * pending messages and are not a way to guarantee delivery. It is used as the on-device display tag
   * (a repeat of the same notification replaces itself instead of stacking); server-side duplicate
   * prevention is the per-device last_notification_id claim in MobilePushService.
   */
  dedupeTag: string;
  title: string;
  body: string;
  priority: 'normal' | 'high' | 'critical';
  /** Only opaque references. Never storage links or private content. */
  data: Record<string, string>;
}

const b64url = (input: Buffer | string) => Buffer.from(input).toString('base64url');

export function signJwt(header: Record<string, unknown>, claims: Record<string, unknown>, privateKeyPem: string, alg: 'RS256' | 'ES256'): string {
  const unsigned = `${b64url(JSON.stringify(header))}.${b64url(JSON.stringify(claims))}`;
  const signer = createSign(alg === 'RS256' ? 'RSA-SHA256' : 'SHA256');
  signer.update(unsigned);
  // ES256 JWTs carry the raw r||s signature, not DER.
  const sig = signer.sign(alg === 'ES256'
    ? { key: createPrivateKey(privateKeyPem), dsaEncoding: 'ieee-p1363' }
    : createPrivateKey(privateKeyPem));
  return `${unsigned}.${b64url(sig)}`;
}

// ── FCM HTTP v1 ──────────────────────────────────────────────────────────
export interface FcmCredentials { projectId: string; clientEmail: string; privateKey: string }

export function parseFcmCredentials(raw: string | undefined): FcmCredentials | null {
  if (!raw) return null;
  try {
    const text = raw.trim().startsWith('{') ? raw : Buffer.from(raw, 'base64').toString('utf8');
    const j = JSON.parse(text) as { project_id?: string; client_email?: string; private_key?: string };
    if (!j.project_id || !j.client_email || !j.private_key) return null;
    return { projectId: j.project_id, clientEmail: j.client_email, privateKey: j.private_key.replace(/\\n/g, '\n') };
  } catch { return null; }
}

class FcmAuthError extends Error {
  constructor(readonly status: number) { super(`Google token request failed (${status})`); }
}

export class FcmSender {
  private cached: { token: string; expiresAt: number } | null = null;
  constructor(private readonly creds: FcmCredentials, private readonly fetchFn: typeof fetch = fetch, private readonly timeoutMs: number = PROVIDER_TIMEOUT_MS) {}

  private async accessToken(): Promise<string> {
    if (this.cached && this.cached.expiresAt > Date.now() + 60_000) return this.cached.token;
    const now = Math.floor(Date.now() / 1000);
    const assertion = signJwt(
      { alg: 'RS256', typ: 'JWT' },
      { iss: this.creds.clientEmail, scope: 'https://www.googleapis.com/auth/firebase.messaging', aud: 'https://oauth2.googleapis.com/token', iat: now, exp: now + 3600 },
      this.creds.privateKey, 'RS256',
    );
    const res = await this.fetchFn('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion }).toString(),
      signal: AbortSignal.timeout(this.timeoutMs),
    });
    if (!res.ok) throw new FcmAuthError(res.status);
    const j = await res.json() as { access_token: string; expires_in: number };
    this.cached = { token: j.access_token, expiresAt: Date.now() + j.expires_in * 1000 };
    return j.access_token;
  }

  async send(deviceToken: string, m: MobilePushMessage): Promise<SendResult> {
    try {
      const access = await this.accessToken();
      const res = await this.fetchFn(`https://fcm.googleapis.com/v1/projects/${this.creds.projectId}/messages:send`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${access}` },
        signal: AbortSignal.timeout(this.timeoutMs),
        body: JSON.stringify({
          message: {
            token: deviceToken,
            data: m.data,
            android: {
              priority: m.priority === 'normal' ? 'NORMAL' : 'HIGH',
              ttl: '86400s',
              notification: { title: m.title, body: m.body, channel_id: `m4os-${m.priority}`, tag: m.dedupeTag },
            },
          },
        }),
      });
      if (res.ok) return { ok: true };
      const text = await res.text();
      let code = '';
      try { code = (JSON.parse(text) as { error?: { details?: { errorCode?: string }[] } }).error?.details?.find(d => d.errorCode)?.errorCode ?? ''; } catch { /* keep empty */ }
      // Permanently dead tokens: uninstalled app, expired token, or a token issued for another Firebase project.
      if (res.status === 404 || code === 'UNREGISTERED' || code === 'SENDER_ID_MISMATCH') return { ok: false, kind: 'invalid', detail: code || 'UNREGISTERED' };
      if (res.status === 400 && /registration token|INVALID_ARGUMENT/i.test(text)) return { ok: false, kind: 'invalid', detail: 'INVALID_ARGUMENT' };
      if (res.status === 401) { this.cached = null; return { ok: false, kind: 'auth', detail: 'HTTP 401 (access token rejected)' }; }
      if (res.status === 403) return { ok: false, kind: 'auth', detail: `HTTP 403 ${code}`.trim() };
      if (res.status === 429) return { ok: false, kind: 'rate_limited', detail: 'HTTP 429' };
      if (res.status >= 500) return { ok: false, kind: 'transient', detail: `HTTP ${res.status}` };
      return { ok: false, kind: 'other', detail: `HTTP ${res.status} ${code}`.trim() };
    } catch (err) {
      if (err instanceof FcmAuthError) {
        // Google's token endpoint refusing our service account is a configuration fault; its own 5xx/429 is not.
        if (err.status === 429) return { ok: false, kind: 'rate_limited', detail: 'token endpoint HTTP 429' };
        if (err.status >= 500) return { ok: false, kind: 'transient', detail: `token endpoint HTTP ${err.status}` };
        return { ok: false, kind: 'auth', detail: `token endpoint HTTP ${err.status}` };
      }
      const timedOut = err instanceof Error && (err.name === 'TimeoutError' || err.name === 'AbortError');
      return { ok: false, kind: 'transient', detail: timedOut ? `timed out after ${this.timeoutMs} ms` : (err instanceof Error ? err.message.slice(0, 200) : 'network error') };
    }
  }
}

// ── APNs (token-based auth, HTTP/2) ──────────────────────────────────────
export interface ApnsCredentials { keyPem: string; keyId: string; teamId: string; bundleId: string; production: boolean }

export function apnsCredentialsFromEnv(get: (k: string) => string | undefined): ApnsCredentials | null {
  const keyPem = get('APNS_KEY_P8')?.replace(/\\n/g, '\n');
  const keyId = get('APNS_KEY_ID'); const teamId = get('APNS_TEAM_ID'); const bundleId = get('APNS_BUNDLE_ID');
  if (!keyPem || !keyId || !teamId || !bundleId) return null;
  return { keyPem, keyId, teamId, bundleId, production: get('APNS_PRODUCTION') !== 'false' };
}

export class ApnsSender {
  private jwt: { value: string; issuedAt: number } | null = null;
  // `baseUrl` is only overridden by tests (a local HTTP/2 server).
  constructor(private readonly creds: ApnsCredentials, private readonly baseUrl?: string, private readonly timeoutMs: number = PROVIDER_TIMEOUT_MS) {}

  private bearer(): string {
    // Apple wants a fresh token between 20 and 60 minutes old.
    if (this.jwt && Date.now() - this.jwt.issuedAt < 40 * 60_000) return this.jwt.value;
    const iat = Math.floor(Date.now() / 1000);
    const value = signJwt({ alg: 'ES256', kid: this.creds.keyId }, { iss: this.creds.teamId, iat }, this.creds.keyPem, 'ES256');
    this.jwt = { value, issuedAt: Date.now() };
    return value;
  }

  send(deviceToken: string, m: MobilePushMessage): Promise<SendResult> {
    return new Promise((resolve) => {
      let settled = false;
      let client: http2.ClientHttp2Session | null = null;
      let timer: NodeJS.Timeout | null = null;
      // One exit for every outcome: the timer is cleared and the connection is always torn down.
      const done = (r: SendResult) => {
        if (settled) return;
        settled = true;
        if (timer) clearTimeout(timer);
        try { client?.destroy(); } catch { /* already closed */ }
        resolve(r);
      };
      try {
        const host = this.baseUrl ?? (this.creds.production ? 'https://api.push.apple.com' : 'https://api.sandbox.push.apple.com');
        // Covers connecting, the request and the response: a stalled provider cannot hold the job open.
        timer = setTimeout(() => done({ ok: false, kind: 'transient', detail: `timed out after ${this.timeoutMs} ms` }), this.timeoutMs);
        client = http2.connect(host);
        client.on('error', (e) => done({ ok: false, kind: 'transient', detail: e.message.slice(0, 200) }));
        const req = client.request({
          ':method': 'POST',
          ':path': `/3/device/${deviceToken}`,
          authorization: `bearer ${this.bearer()}`,
          'apns-topic': this.creds.bundleId,
          'apns-push-type': 'alert',
          'apns-priority': m.priority === 'normal' ? '5' : '10',
          'apns-expiration': String(Math.floor(Date.now() / 1000) + 86400),
          'content-type': 'application/json',
        });
        let status = 0; let body = '';
        req.setEncoding('utf8');
        req.on('response', (h) => { status = Number(h[':status']); });
        req.on('data', (c) => { body += c; });
        req.on('end', () => {
          if (status === 200) return done({ ok: true });
          let reason = '';
          try { reason = (JSON.parse(body) as { reason?: string }).reason ?? ''; } catch { /* keep empty */ }
          const detail = reason || `HTTP ${status}`;
          if (status === 410 || reason === 'BadDeviceToken' || reason === 'Unregistered' || reason === 'DeviceTokenNotForTopic') return done({ ok: false, kind: 'invalid', detail });
          if (reason === 'ExpiredProviderToken') { this.jwt = null; return done({ ok: false, kind: 'transient', detail }); }
          if (status === 403 || status === 401) { this.jwt = null; return done({ ok: false, kind: 'auth', detail }); }
          if (status === 429) return done({ ok: false, kind: 'rate_limited', detail });
          if (status >= 500) return done({ ok: false, kind: 'transient', detail });
          return done({ ok: false, kind: 'other', detail });
        });
        req.on('error', (e) => done({ ok: false, kind: 'transient', detail: e.message.slice(0, 200) }));
        req.end(JSON.stringify({
          aps: { alert: { title: m.title, body: m.body }, sound: 'default', 'thread-id': 'm4os', 'interruption-level': m.priority === 'critical' ? 'time-sensitive' : 'active' },
          ...m.data,
        }));
      } catch (err) {
        done({ ok: false, kind: 'transient', detail: err instanceof Error ? err.message.slice(0, 200) : 'apns error' });
      }
    });
  }
}
