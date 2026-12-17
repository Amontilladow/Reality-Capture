import { Injectable, BadRequestException, ServiceUnavailableException } from '@nestjs/common';
import { isOAuthAuthRejection } from '../../../common/net/oauth-auth-rejection';
import { ConfigService } from '@nestjs/config';
import type { EmailIntegrationStatus } from '@engineeringos/types';
import { EmailTokenStore } from '../email-token-store.service';
import { MicrosoftGraphClient } from './microsoft-graph-client';
import { signEmailOAuthState, verifyEmailOAuthState } from '../oauth-state.util';
import type { OutgoingMessage, SendResult } from '../email-integration.types';

const PROVIDER = 'microsoft' as const;
const PROVIDER_UNAVAILABLE = 'Microsoft could not be reached. Try again in a few minutes.';

@Injectable()
export class OutlookIntegrationService {
  constructor(
    private readonly tokenStore: EmailTokenStore,
    private readonly config: ConfigService,
    private readonly client: MicrosoftGraphClient,
  ) {}

  private get stateSecret(): string {
    return this.config.get<string>('jwt.accessSecret')!;
  }

  getAuthorizeUrl(companyId: string, userId: string): string {
    const state = signEmailOAuthState(this.stateSecret, companyId, userId, PROVIDER);
    return this.client.buildAuthorizeUrl(state);
  }

  async handleCallback(code: string, state: string): Promise<{ companyId: string }> {
    const { companyId, userId } = verifyEmailOAuthState(this.stateSecret, state, PROVIDER);
    const tokens = await this.client.exchangeCodeForTokens(code);
    await this.tokenStore.upsert(companyId, userId, PROVIDER, tokens.connectedEmail, tokens);
    return { companyId };
  }

  async getStatus(companyId: string, userId: string): Promise<EmailIntegrationStatus> {
    return this.tokenStore.getStatus(companyId, userId, PROVIDER);
  }

  async disconnect(companyId: string, userId: string): Promise<void> {
    await this.tokenStore.disconnect(companyId, userId, PROVIDER);
  }

  // Re-verifies the connection right now rather than trusting the last
  // stored status; refreshes the access token (the same operation sending
  // mail will need in a later stage) and reports whether that succeeded.
  // Never sends a real email: Section 13's "never send test messages to
  // real external recipients without explicit approval" rules that out for
  // an automatic "Test connection" action.
  async testConnection(companyId: string, userId: string): Promise<{ ok: boolean; error?: string }> {
    const connection = await this.tokenStore.getDecrypted(companyId, userId, PROVIDER);
    if (!connection) return { ok: false, error: 'Not connected.' };

    try {
      const refreshed = await this.client.refreshAccessToken(connection.refreshToken);
      await this.tokenStore.updateAfterRefresh(companyId, userId, PROVIDER, refreshed);
      await this.tokenStore.touchLastUsed(companyId, userId, PROVIDER);
      return { ok: true };
    } catch (e) {
      // Only a real grant rejection (400 invalid_grant, 401) means "reconnect";
      // a timeout or Microsoft outage is recorded as a provider error instead.
      if (isOAuthAuthRejection(e)) {
        await this.tokenStore.recordError(companyId, userId, PROVIDER, 'invalid_grant');
        return { ok: false, error: 'This connection is no longer valid. Please reconnect.' };
      }
      await this.tokenStore.recordError(companyId, userId, PROVIDER, 'provider_error');
      return { ok: false, error: PROVIDER_UNAVAILABLE };
    }
  }

  // Used by a later stage (the composer / send-mail path): refreshes only
  // when the stored token is actually near expiry, same pattern Calendar's
  // ensureFreshAccessToken already uses (60s safety margin).
  async ensureFreshAccessToken(companyId: string, userId: string): Promise<string | null> {
    const connection = await this.tokenStore.getDecrypted(companyId, userId, PROVIDER);
    if (!connection) return null;

    if (new Date(connection.tokenExpiresAt).getTime() > Date.now() + 60_000) {
      return connection.accessToken;
    }

    try {
      const refreshed = await this.client.refreshAccessToken(connection.refreshToken);
      await this.tokenStore.updateAfterRefresh(companyId, userId, PROVIDER, refreshed);
      return refreshed.accessToken;
    } catch (e) {
      // null means "reconnect needed"; a transient failure throws instead so
      // the caller reports a retryable error, not a dead connection.
      if (isOAuthAuthRejection(e)) {
        await this.tokenStore.recordError(companyId, userId, PROVIDER, 'invalid_grant');
        return null;
      }
      await this.tokenStore.recordError(companyId, userId, PROVIDER, 'provider_error');
      throw new ServiceUnavailableException(PROVIDER_UNAVAILABLE);
    }
  }

  // Phase 3E: the one real send path. Returns the connected sender address
  // alongside the provider's result so EmailComposerService doesn't need a
  // second lookup to record who it was actually sent from. Throws (rather
  // than returning a failure value) on any problem (not connected, token
  // refresh failed, or the provider itself rejected the send) so the
  // caller's single try/catch around every provider's sendMail() handles
  // all of them identically.
  async sendMail(companyId: string, userId: string, message: OutgoingMessage): Promise<SendResult & { senderEmail: string }> {
    const connection = await this.tokenStore.getDecrypted(companyId, userId, PROVIDER);
    if (!connection) throw new BadRequestException('Outlook is not connected for this user.');

    const accessToken = await this.ensureFreshAccessToken(companyId, userId);
    if (!accessToken) throw new BadRequestException('The Outlook connection is no longer valid. Please reconnect.');

    const result = await this.client.sendMail(accessToken, message);
    await this.tokenStore.touchLastUsed(companyId, userId, PROVIDER);
    return { ...result, senderEmail: connection.connectedEmail };
  }
}
