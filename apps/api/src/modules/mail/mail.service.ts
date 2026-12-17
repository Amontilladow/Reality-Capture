import { HttpException, Injectable, Logger } from '@nestjs/common';
import { HttpService } from '@nestjs/axios';
import { MailAccountsService, type OwnedAccount } from './mail-accounts.service';
import { MailMicrosoftClient } from './mail-microsoft.client';
import { GraphMailProvider } from './providers/graph-mail.provider';
import { ImapMailProvider } from './providers/imap-mail.provider';
import type { ImapAccountConfig, MailProvider } from './mail.types';
import { isOAuthAuthRejection } from '../../common/net/oauth-auth-rejection';

@Injectable()
export class MailService {
  private readonly log = new Logger(MailService.name);

  constructor(
    private readonly accounts: MailAccountsService,
    private readonly ms: MailMicrosoftClient,
    private readonly http: HttpService,
  ) {}

  private async accessToken(companyId: string, userId: string, a: OwnedAccount): Promise<string> {
    if (a.tokenExpiresAt && new Date(a.tokenExpiresAt).getTime() > Date.now() + 60_000) return a.secret;
    if (!a.refreshToken) throw new Error('invalid_grant');
    const t = await this.ms.refresh(a.refreshToken);
    await this.accounts.updateTokens(companyId, userId, a.id, t.accessToken, t.refreshToken, t.expiresAt);
    return t.accessToken;
  }

  /**
   * Runs an operation against ONE account that belongs to the caller. The
   * account is looked up by (id, caller's user id): another user's id is a 404.
   * Provider failures are mapped to a stable code with no provider body, and
   * never to 401 (the web client treats 401 as "log in again").
   */
  async withAccount<T>(companyId: string, userId: string, accountId: string, fn: (provider: MailProvider) => Promise<T>): Promise<T> {
    const account = await this.accounts.getOwned(companyId, userId, accountId);
    try {
      const provider: MailProvider = account.provider === 'microsoft'
        ? new GraphMailProvider(this.http, await this.accessToken(companyId, userId, account))
        : new ImapMailProvider(account.config as ImapAccountConfig, account.email, account.secret);
      const result = await fn(provider);
      await this.accounts.touch(companyId, userId, accountId).catch(() => undefined);
      return result;
    } catch (e) {
      if (e instanceof HttpException) throw e;
      if (isOAuthAuthRejection(e)) {
        await this.accounts.recordError(companyId, userId, accountId, account.provider === 'microsoft' ? 'invalid_grant' : 'auth_failed').catch(() => undefined);
        throw new HttpException({ code: 'MAIL_AUTHORIZATION_REQUIRED', message: 'This mail account needs to be reconnected.' }, 409);
      }
      const status = (e as { response?: { status?: number } })?.response?.status;
      // Codes and server status only: never the message text (it can echo mailbox names) or any secret.
      const failure = e as { code?: string; command?: string; responseStatus?: string; name?: string };
      this.log.warn(`mail provider error account=${accountId} provider=${account.provider} status=${status ?? 'n/a'} name=${failure.name ?? 'n/a'} code=${failure.code ?? 'n/a'} command=${failure.command ?? 'n/a'} imapStatus=${failure.responseStatus ?? 'n/a'}`);
      await this.accounts.recordError(companyId, userId, accountId, 'provider_error').catch(() => undefined);
      throw new HttpException({ code: 'MAIL_PROVIDER_ERROR', message: 'The mail provider could not complete this request.' }, 502);
    }
  }
}
