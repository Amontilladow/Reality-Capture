import { requestJson } from '../http/request-json';

// Microsoft identity platform v2.0 authorization-code flow, shared by the
// Mail Centre, the Outlook email integration and the Outlook calendar. Each
// feature keeps its own app settings, scopes and prompt; this owns the URLs,
// the token requests and the ID-token email claim. No MSAL dependency.

const TOKEN_TIMEOUT_MS = 15_000;

export interface MicrosoftIdentityConfig {
  tenant: string;
  clientId: string;
  clientSecret: string;
  redirectUri: string;
  scopes: string;
  /** 'consent' forces a fresh grant on every connect; 'select_account' only asks which account. */
  prompt: 'consent' | 'select_account';
}

export interface MicrosoftTokenResponse {
  access_token: string;
  refresh_token?: string;
  expires_in: number;
  scope: string;
  id_token?: string;
}

export class MicrosoftIdentity {
  constructor(private readonly cfg: MicrosoftIdentityConfig) {}

  private get base(): string {
    return `https://login.microsoftonline.com/${encodeURIComponent(this.cfg.tenant)}/oauth2/v2.0`;
  }

  authorizeUrl(state: string): string {
    const q = new URLSearchParams({
      client_id: this.cfg.clientId, redirect_uri: this.cfg.redirectUri,
      response_type: 'code', response_mode: 'query', scope: this.cfg.scopes, prompt: this.cfg.prompt, state,
    });
    return `${this.base}/authorize?${q.toString()}`;
  }

  exchangeCode(code: string): Promise<MicrosoftTokenResponse> {
    return this.token({ grant_type: 'authorization_code', code, redirect_uri: this.cfg.redirectUri });
  }

  /** Microsoft rotates refresh tokens on use: callers store `refresh_token` when present, else keep the old one. */
  refresh(refreshToken: string): Promise<MicrosoftTokenResponse> {
    return this.token({ grant_type: 'refresh_token', refresh_token: refreshToken });
  }

  private token(grant: Record<string, string>): Promise<MicrosoftTokenResponse> {
    return requestJson<MicrosoftTokenResponse>(`${this.base}/token`, {
      form: { client_id: this.cfg.clientId, client_secret: this.cfg.clientSecret, scope: this.cfg.scopes, ...grant },
      timeoutMs: TOKEN_TIMEOUT_MS,
    });
  }
}

export function expiresAtFrom(res: MicrosoftTokenResponse): string {
  return new Date(Date.now() + Number(res.expires_in) * 1000).toISOString();
}

// The ID token comes straight from Microsoft's token endpoint over TLS in the
// same response as the access token, so its payload is read without
// re-verifying the signature. Only the email claim is used.
export function emailFromIdToken(idToken: string): string {
  const parts = idToken.split('.');
  if (parts.length !== 3) throw new Error('Malformed ID token from Microsoft.');
  const p = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8')) as { email?: string; preferred_username?: string };
  const email = p.email ?? p.preferred_username;
  if (!email) throw new Error('Microsoft ID token did not include an email claim.');
  return email;
}
