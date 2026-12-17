import { createSign, createPrivateKey } from 'node:crypto';
import * as http2 from 'node:http2';

// Direct FCM (Android) and APNs (iOS) senders. No Expo push service and no
// extra dependency: the two provider JWTs are signed with node:crypto and the
// calls are plain HTTPS (FCM) and HTTP/2 (APNs). Credentials are read from
// the backend environment only and never reach the mobile app.

export type SendResult =
  | { ok: true }
  // invalid: the provider says this token will never work again (delete it).
  // transient: worth retrying (network, 429, 5xx).
  // other: a failure that should be logged but neither retried nor deleted.
  | { ok: false; kind: 'invalid' | 'transient' | 'other'; detail: string };

export interface MobilePushMessage {
  /** Notification id: used as collapse key so a repeat delivery replaces, never stacks. */
  collapseKey: string;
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

export class FcmSender {
  private cached: { token: string; expiresAt: number } | null = null;
  constructor(private readonly creds: FcmCredentials, private readonly fetchFn: typeof fetch = fetch) {}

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
    });
    if (!res.ok) throw new Error(`Google token request failed (${res.status})`);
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
        body: JSON.stringify({
          message: {
            token: deviceToken,
            data: m.data,
            android: {
              priority: m.priority === 'normal' ? 'NORMAL' : 'HIGH',
              collapse_key: m.collapseKey,
              ttl: '86400s',
              notification: { title: m.title, body: m.body, channel_id: `m4os-${m.priority}`, tag: m.collapseKey },
            },
          },
        }),
      });
      if (res.ok) return { ok: true };
      const text = await res.text();
      let code = '';
      try { code = (JSON.parse(text) as { error?: { details?: { errorCode?: string }[]; status?: string } }).error?.details?.find(d => d.errorCode)?.errorCode ?? ''; } catch { /* keep empty */ }
      if (res.status === 404 || code === 'UNREGISTERED') return { ok: false, kind: 'invalid', detail: code || 'UNREGISTERED' };
      if (res.status === 400 && /registration token|INVALID_ARGUMENT/i.test(text)) return { ok: false, kind: 'invalid', detail: 'INVALID_ARGUMENT' };
      if (res.status === 401) this.cached = null;
      if (res.status === 429 || res.status >= 500 || res.status === 401) return { ok: false, kind: 'transient', detail: `HTTP ${res.status}` };
      return { ok: false, kind: 'other', detail: `HTTP ${res.status} ${code}`.trim() };
    } catch (err) {
      return { ok: false, kind: 'transient', detail: err instanceof Error ? err.message.slice(0, 200) : 'network error' };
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
  constructor(private readonly creds: ApnsCredentials) {}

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
      const done = (r: SendResult) => { if (!settled) { settled = true; resolve(r); } };
      try {
        const host = this.creds.production ? 'https://api.push.apple.com' : 'https://api.sandbox.push.apple.com';
        const client = http2.connect(host);
        client.on('error', (e) => { done({ ok: false, kind: 'transient', detail: e.message.slice(0, 200) }); client.close(); });
        const req = client.request({
          ':method': 'POST',
          ':path': `/3/device/${deviceToken}`,
          authorization: `bearer ${this.bearer()}`,
          'apns-topic': this.creds.bundleId,
          'apns-push-type': 'alert',
          'apns-priority': m.priority === 'normal' ? '5' : '10',
          'apns-collapse-id': m.collapseKey.slice(0, 64),
          'apns-expiration': String(Math.floor(Date.now() / 1000) + 86400),
          'content-type': 'application/json',
        });
        let status = 0; let body = '';
        req.setEncoding('utf8');
        req.on('response', (h) => { status = Number(h[':status']); });
        req.on('data', (c) => { body += c; });
        req.on('end', () => {
          client.close();
          if (status === 200) return done({ ok: true });
          let reason = '';
          try { reason = (JSON.parse(body) as { reason?: string }).reason ?? ''; } catch { /* keep empty */ }
          if (status === 410 || reason === 'BadDeviceToken' || reason === 'Unregistered' || reason === 'DeviceTokenNotForTopic') return done({ ok: false, kind: 'invalid', detail: reason || `HTTP ${status}` });
          if (status === 429 || status >= 500 || reason === 'ExpiredProviderToken') { this.jwt = null; return done({ ok: false, kind: 'transient', detail: reason || `HTTP ${status}` }); }
          return done({ ok: false, kind: 'other', detail: reason || `HTTP ${status}` });
        });
        req.on('error', (e) => { done({ ok: false, kind: 'transient', detail: e.message.slice(0, 200) }); client.close(); });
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
