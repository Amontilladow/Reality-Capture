import { BadRequestException, ServiceUnavailableException } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import type { EmailIntegrationStatus, EmailProvider } from '@engineeringos/types';
import { isOAuthAuthRejection } from '../../common/net/oauth-auth-rejection';
import type { EmailTokenStore } from './email-token-store.service';
import { signEmailOAuthState, verifyEmailOAuthState } from './oauth-state.util';
import type { EmailProviderClient, OutgoingMessage, SendResult } from './email-integration.types';

export interface EmailProviderDescriptor {
  provider: EmailProvider;
  /** Product name shown to the user, e.g. 'Gmail'. */
  product: string;
  /** Vendor name used in outage messages, e.g. 'Google'. */
  vendor: string;
}

/**
 * One user's send-as connection to a mail provider: OAuth connect, status,
 * test, token refresh and send, over EmailTokenStore and the provider's
 * EmailProviderClient. Gmail and Outlook are the two subclasses; they only
 * choose the client and the descriptor.
 */
export abstract class EmailProviderIntegration {
  protected constructor(
    private readonly tokenStore: EmailTokenStore,
    private readonly config: ConfigService,
    private readonly client: EmailProviderClient,
    private readonly descriptor: EmailProviderDescriptor,
  ) {}

  private get provider(): EmailProvider { return this.descriptor.provider; }
  private get unavailable(): string { return `${this.descriptor.vendor} could not be reached. Try again in a few minutes.`; }

  private get stateSecret(): string {
    return this.config.get<string>('jwt.accessSecret')!;
  }

  getAuthorizeUrl(companyId: string, userId: string): string {
    return this.client.buildAuthorizeUrl(signEmailOAuthState(this.stateSecret, companyId, userId, this.provider));
  }

  async handleCallback(code: string, state: string): Promise<{ companyId: string }> {
    const { companyId, userId } = verifyEmailOAuthState(this.stateSecret, state, this.provider);
    const tokens = await this.client.exchangeCodeForTokens(code);
    await this.tokenStore.upsert(companyId, userId, this.provider, tokens.connectedEmail, tokens);
    return { companyId };
  }

  getStatus(companyId: string, userId: string): Promise<EmailIntegrationStatus> {
    return this.tokenStore.getStatus(companyId, userId, this.provider);
  }

  async disconnect(companyId: string, userId: string): Promise<void> {
    await this.tokenStore.disconnect(companyId, userId, this.provider);
  }

  // Re-verifies the connection now by refreshing the access token. Never
  // sends a real email: an automatic test must not reach real recipients.
  async testConnection(companyId: string, userId: string): Promise<{ ok: boolean; error?: string }> {
    const connection = await this.tokenStore.getDecrypted(companyId, userId, this.provider);
    if (!connection) return { ok: false, error: 'Not connected.' };

    try {
      const refreshed = await this.client.refreshAccessToken(connection.refreshToken);
      await this.tokenStore.updateAfterRefresh(companyId, userId, this.provider, refreshed);
      await this.tokenStore.touchLastUsed(companyId, userId, this.provider);
      return { ok: true };
    } catch (e) {
      // Only a real grant rejection (400 invalid_grant, 401) means "reconnect";
      // a timeout or provider outage is recorded as a provider error instead.
      if (isOAuthAuthRejection(e)) {
        await this.tokenStore.recordError(companyId, userId, this.provider, 'invalid_grant');
        return { ok: false, error: 'This connection is no longer valid. Please reconnect.' };
      }
      await this.tokenStore.recordError(companyId, userId, this.provider, 'provider_error');
      return { ok: false, error: this.unavailable };
    }
  }

  // Refreshes only when the stored token is within 60s of expiry.
  async ensureFreshAccessToken(companyId: string, userId: string): Promise<string | null> {
    const connection = await this.tokenStore.getDecrypted(companyId, userId, this.provider);
    if (!connection) return null;

    if (new Date(connection.tokenExpiresAt).getTime() > Date.now() + 60_000) {
      return connection.accessToken;
    }

    try {
      const refreshed = await this.client.refreshAccessToken(connection.refreshToken);
      await this.tokenStore.updateAfterRefresh(companyId, userId, this.provider, refreshed);
      return refreshed.accessToken;
    } catch (e) {
      // null means "reconnect needed"; a transient failure throws instead so
      // the caller reports a retryable error, not a dead connection.
      if (isOAuthAuthRejection(e)) {
        await this.tokenStore.recordError(companyId, userId, this.provider, 'invalid_grant');
        return null;
      }
      await this.tokenStore.recordError(companyId, userId, this.provider, 'provider_error');
      throw new ServiceUnavailableException(this.unavailable);
    }
  }

  // Returns the connected sender address with the provider's result, and
  // throws on any problem so the composer's single try/catch covers all cases.
  async sendMail(companyId: string, userId: string, message: OutgoingMessage): Promise<SendResult & { senderEmail: string }> {
    const connection = await this.tokenStore.getDecrypted(companyId, userId, this.provider);
    if (!connection) throw new BadRequestException(`${this.descriptor.product} is not connected for this user.`);

    const accessToken = await this.ensureFreshAccessToken(companyId, userId);
    if (!accessToken) throw new BadRequestException(`The ${this.descriptor.product} connection is no longer valid. Please reconnect.`);

    const result = await this.client.sendMail(accessToken, message);
    await this.tokenStore.touchLastUsed(companyId, userId, this.provider);
    return { ...result, senderEmail: connection.connectedEmail };
  }
}
