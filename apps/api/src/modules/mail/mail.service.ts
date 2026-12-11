import { HttpException, Injectable, Logger } from '@nestjs/common';
import { HttpService } from '@nestjs/axios';
import { MailAccountsService, type OwnedAccount } from './mail-accounts.service';
import { MailMicrosoftClient } from './mail-microsoft.client';
import { GraphMailProvider } from './providers/graph-mail.provider';
import { ImapMailProvider } from './providers/imap-mail.provider';
import type { ImapAccountConfig, MailProvider } from './mail.types';

const isAuthError = (e: unknown): boolean => {
  const err = e as { response?: { status?: number }; responseStatus?: string; authenticationFailed?: boolean; code?: string };
  return err?.response?.status === 401 || err?.authenticationFailed === true || err?.code === 'EAUTH' || /invalid_grant/.test(String((e as Error)?.message));
};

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
  async run<T>(companyId: string, userId: string, accountId: string, fn: (p: MailProvider) => Promise<T>): Promise<T> {
    const a = await this.accounts.getOwned(companyId, userId, accountId);
    try {
      const provider: MailProvider = a.provider === 'microsoft'
        ? new GraphMailProvider(this.http, await this.accessToken(companyId, userId, a))
        : new ImapMailProvider(a.config as ImapAccountConfig, a.email, a.secret);
      const result = await fn(provider);
      await this.accounts.touch(companyId, userId, accountId).catch(() => undefined);
      return result;
    } catch (e) {
      if (e instanceof HttpException) throw e;
      if (isAuthError(e)) {
        await this.accounts.recordError(companyId, userId, accountId, a.provider === 'microsoft' ? 'invalid_grant' : 'auth_failed').catch(() => undefined);
        throw new HttpException({ code: 'MAIL_AUTHORIZATION_REQUIRED', message: 'This mail account needs to be reconnected.' }, 409);
      }
      const status = (e as { response?: { status?: number } })?.response?.status;
      // Codes and server status only: never the message text (it can echo mailbox names) or any secret.
      const x = e as { code?: string; command?: string; responseStatus?: string; name?: string };
      this.log.warn(`mail provider error account=${accountId} provider=${a.provider} status=${status ?? 'n/a'} name=${x.name ?? 'n/a'} code=${x.code ?? 'n/a'} command=${x.command ?? 'n/a'} imapStatus=${x.responseStatus ?? 'n/a'}`);
      await this.accounts.recordError(companyId, userId, accountId, 'provider_error').catch(() => undefined);
      throw new HttpException({ code: 'MAIL_PROVIDER_ERROR', message: 'The mail provider could not complete this request.' }, 502);
    }
  }
}
