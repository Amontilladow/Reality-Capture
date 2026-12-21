import { requestJson } from '../http/request-json';

// Google OAuth 2.0 authorization-code flow, shared by Gmail sending and the
// Google calendar connection. Each feature keeps its own client settings and
// scopes; this owns the URLs and token requests.

const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const TOKEN_TIMEOUT_MS = 15_000;

export interface GoogleIdentityConfig {
  clientId: string;
  clientSecret: string;
  redirectUri: string;
  scopes: string;
}

export interface GoogleTokenResponse {
  access_token: string;
  refresh_token?: string; // only on the initial grant
  expires_in: number;
  scope: string;
  id_token?: string;
}

export class GoogleIdentity {
  constructor(private readonly cfg: GoogleIdentityConfig) {}

  authorizeUrl(state: string): string {
    const q = new URLSearchParams({
      client_id: this.cfg.clientId, redirect_uri: this.cfg.redirectUri, response_type: 'code', scope: this.cfg.scopes,
      access_type: 'offline', // required to receive a refresh_token
      prompt: 'consent', // a fresh refresh_token on every connect, not only the first grant for that account
      state,
    });
    return `https://accounts.google.com/o/oauth2/v2/auth?${q.toString()}`;
  }

  exchangeCode(code: string): Promise<GoogleTokenResponse> {
    return this.token({ grant_type: 'authorization_code', code, redirect_uri: this.cfg.redirectUri });
  }

  refresh(refreshToken: string): Promise<GoogleTokenResponse> {
    return this.token({ grant_type: 'refresh_token', refresh_token: refreshToken });
  }

  private token(grant: Record<string, string>): Promise<GoogleTokenResponse> {
    return requestJson<GoogleTokenResponse>(TOKEN_URL, {
      form: { client_id: this.cfg.clientId, client_secret: this.cfg.clientSecret, ...grant },
      timeoutMs: TOKEN_TIMEOUT_MS,
    });
  }
}
