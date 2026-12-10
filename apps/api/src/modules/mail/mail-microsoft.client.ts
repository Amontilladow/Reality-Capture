import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { HttpService } from '@nestjs/axios';
import { firstValueFrom } from 'rxjs';

export const MAIL_MS_SCOPES = 'openid email profile offline_access https://graph.microsoft.com/Mail.ReadWrite https://graph.microsoft.com/Mail.Send';

interface TokenResponse { access_token: string; refresh_token?: string; expires_in: number; scope: string; id_token?: string }

export interface MsTokens { accessToken: string; refreshToken: string; expiresAt: string; scopes: string; email?: string }

@Injectable()
export class MailMicrosoftClient {
  constructor(private readonly http: HttpService, private readonly config: ConfigService) {}

  private get base(): string {
    return `https://login.microsoftonline.com/${this.config.get<string>('mail.microsoft.tenant')}/oauth2/v2.0`;
  }

  buildAuthorizeUrl(state: string): string {
    const q = new URLSearchParams({
      client_id: this.config.get<string>('mail.microsoft.clientId') ?? '',
      redirect_uri: this.config.get<string>('mail.microsoft.redirectUri') ?? '',
      response_type: 'code', response_mode: 'query', scope: MAIL_MS_SCOPES, prompt: 'select_account', state,
    });
    return `${this.base}/authorize?${q.toString()}`;
  }

  async exchangeCode(code: string): Promise<MsTokens> {
    const res = await firstValueFrom(this.http.post<TokenResponse>(`${this.base}/token`, new URLSearchParams({
      code, grant_type: 'authorization_code', scope: MAIL_MS_SCOPES,
      client_id: this.config.get<string>('mail.microsoft.clientId') ?? '',
      client_secret: this.config.get<string>('mail.microsoft.clientSecret') ?? '',
      redirect_uri: this.config.get<string>('mail.microsoft.redirectUri') ?? '',
    }).toString(), { headers: { 'Content-Type': 'application/x-www-form-urlencoded' } }));
    if (!res.data.refresh_token || !res.data.id_token) throw new Error('Microsoft did not return the expected tokens.');
    const scopes = res.data.scope;
    // Mail.ReadWrite must really have been granted; a narrowed grant would connect an account that cannot read.
    if (!/Mail\.ReadWrite/i.test(scopes)) throw new Error('Mail.ReadWrite was not granted.');
    return {
      accessToken: res.data.access_token, refreshToken: res.data.refresh_token,
      expiresAt: new Date(Date.now() + res.data.expires_in * 1000).toISOString(), scopes,
      email: this.emailFromIdToken(res.data.id_token),
    };
  }

  async refresh(refreshToken: string): Promise<MsTokens> {
    const res = await firstValueFrom(this.http.post<TokenResponse>(`${this.base}/token`, new URLSearchParams({
      refresh_token: refreshToken, grant_type: 'refresh_token', scope: MAIL_MS_SCOPES,
      client_id: this.config.get<string>('mail.microsoft.clientId') ?? '',
      client_secret: this.config.get<string>('mail.microsoft.clientSecret') ?? '',
    }).toString(), { headers: { 'Content-Type': 'application/x-www-form-urlencoded' } }));
    return {
      accessToken: res.data.access_token,
      // Microsoft rotates refresh tokens on use; the new one must be stored.
      refreshToken: res.data.refresh_token ?? refreshToken,
      expiresAt: new Date(Date.now() + res.data.expires_in * 1000).toISOString(), scopes: res.data.scope,
    };
  }

  // The ID token comes straight from Microsoft's token endpoint over TLS in this response; only the email claim is read.
  private emailFromIdToken(idToken: string): string {
    const parts = idToken.split('.');
    if (parts.length !== 3) throw new Error('Malformed ID token.');
    const p = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8')) as { email?: string; preferred_username?: string };
    const email = p.email ?? p.preferred_username;
    if (!email) throw new Error('ID token has no email claim.');
    return email.toLowerCase();
  }
}
