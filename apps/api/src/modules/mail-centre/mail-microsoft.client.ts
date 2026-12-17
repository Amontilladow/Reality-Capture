import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { MicrosoftIdentity, emailFromIdToken, expiresAtFrom } from '../../common/oauth/microsoft-identity';

export const MAIL_MS_SCOPES = 'openid email profile offline_access https://graph.microsoft.com/Mail.ReadWrite https://graph.microsoft.com/Mail.Send';

export interface MsTokens { accessToken: string; refreshToken: string; expiresAt: string; scopes: string; email?: string }

@Injectable()
export class MailMicrosoftClient {
  constructor(private readonly config: ConfigService) {}

  private get identity(): MicrosoftIdentity {
    return new MicrosoftIdentity({
      tenant: this.config.get<string>('mail.microsoft.tenant') ?? 'organizations',
      clientId: this.config.get<string>('mail.microsoft.clientId') ?? '',
      clientSecret: this.config.get<string>('mail.microsoft.clientSecret') ?? '',
      redirectUri: this.config.get<string>('mail.microsoft.redirectUri') ?? '',
      scopes: MAIL_MS_SCOPES,
      prompt: 'select_account',
    });
  }

  buildAuthorizeUrl(state: string): string {
    return this.identity.authorizeUrl(state);
  }

  async exchangeCode(code: string): Promise<MsTokens> {
    const res = await this.identity.exchangeCode(code);
    if (!res.refresh_token || !res.id_token) throw new Error('Microsoft did not return the expected tokens.');
    // Mail.ReadWrite must really have been granted; a narrowed grant would connect an account that cannot read.
    if (!/Mail\.ReadWrite/i.test(res.scope)) throw new Error('Mail.ReadWrite was not granted.');
    return {
      accessToken: res.access_token, refreshToken: res.refresh_token, expiresAt: expiresAtFrom(res), scopes: res.scope,
      email: emailFromIdToken(res.id_token).toLowerCase(),
    };
  }

  async refresh(refreshToken: string): Promise<MsTokens> {
    const res = await this.identity.refresh(refreshToken);
    return { accessToken: res.access_token, refreshToken: res.refresh_token ?? refreshToken, expiresAt: expiresAtFrom(res), scopes: res.scope };
  }
}
