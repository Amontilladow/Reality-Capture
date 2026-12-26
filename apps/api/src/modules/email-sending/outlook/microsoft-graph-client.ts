import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { requestJson, requestNoContent } from '../../../common/http/request-json';
import { MicrosoftIdentity, emailFromIdToken, expiresAtFrom } from '../../../common/oauth/microsoft-identity';
import type { EmailProviderClient, InitialProviderTokens, OutgoingMessage, ProviderTokens, SendResult } from '../email-integration.types';

// Thin wrapper over the Microsoft identity platform v2.0 OAuth endpoints and
// (once sending lands in a later stage) Microsoft Graph's /sendMail;
// deliberately no MSAL dependency, matching this codebase's existing
// preference for a raw HTTP client over a vendor SDK (see
// workforce/calendar-integration/google-calendar-client.ts's own comment on
// why). Not unit-tested for the same reason that file isn't: this is network
// glue to a live third-party API this sandbox has no real credentials for;
// see outlook-integration.service.spec.ts for what's actually covered (the
// DB-facing logic, with this client mocked).
//
// Scopes requested: `openid email offline_access
// https://graph.microsoft.com/Mail.Send`; a *delegated* permission (acts
// as the signed-in user, never application-wide mailbox access; see this
// phase's own report for why that distinction matters), and the minimum
// needed for this stage: `openid email` to get the connected mailbox address
// from the ID token with no extra Graph call, `offline_access` for a refresh
// token, `Mail.Send` to send as the user in a later stage. No Mail.Read,
// Mail.ReadWrite, or User.Read requested; reading messages/replies is a
// separate, not-yet-implemented stage that will request its own
// additional scope only when it actually exists.
const SCOPES = 'openid email offline_access https://graph.microsoft.com/Mail.Send';
// Attachments ride in the draft body, so allow well beyond a token call.
const SEND_TIMEOUT_MS = 60_000;

@Injectable()
export class MicrosoftGraphClient implements EmailProviderClient {
  constructor(private readonly config: ConfigService) {}

  private get identity(): MicrosoftIdentity {
    return new MicrosoftIdentity({
      tenant: this.config.get<string>('microsoftGraph.tenant') ?? 'organizations',
      clientId: this.config.get<string>('microsoftGraph.clientId') ?? '',
      clientSecret: this.config.get<string>('microsoftGraph.clientSecret') ?? '',
      redirectUri: this.config.get<string>('microsoftGraph.redirectUri') ?? '',
      scopes: SCOPES,
      // A fresh consent screen (and refresh token) on every connect, so a
      // reconnect after disconnect never silently reuses an old grant.
      prompt: 'consent',
    });
  }

  buildAuthorizeUrl(state: string): string {
    return this.identity.authorizeUrl(state);
  }

  async exchangeCodeForTokens(code: string): Promise<InitialProviderTokens> {
    const res = await this.identity.exchangeCode(code);
    if (!res.refresh_token) {
      throw new Error('Microsoft did not return a refresh token for this connection.');
    }
    if (!res.id_token) {
      throw new Error('Microsoft did not return an ID token -- cannot confirm the connected mailbox address.');
    }
    return {
      accessToken: res.access_token,
      refreshToken: res.refresh_token,
      expiresAt: expiresAtFrom(res),
      grantedScopes: res.scope,
      connectedEmail: emailFromIdToken(res.id_token),
    };
  }

  async refreshAccessToken(refreshToken: string): Promise<ProviderTokens> {
    const res = await this.identity.refresh(refreshToken);
    return {
      accessToken: res.access_token,
      // Microsoft rotates refresh tokens on use; keep the old one only if no new one came back.
      refreshToken: res.refresh_token ?? refreshToken,
      expiresAt: expiresAtFrom(res),
      grantedScopes: res.scope,
    };
  }

  // Create-draft-then-send, not the simpler single-call /me/sendMail;
  // sendMail returns no body at all (202 Accepted, nothing else), so there
  // would be no message/conversation ID to record for Section 8's audit
  // trail or Phase 3H's future reply-threading. Creating the message as a
  // draft first returns its id and conversationId; sending that specific
  // draft by id is then a second call.
  async sendMail(accessToken: string, message: OutgoingMessage): Promise<SendResult> {
    const headers = { Authorization: `Bearer ${accessToken}` };

    const draft = await requestJson<{ id: string; conversationId: string }>(
      'https://graph.microsoft.com/v1.0/me/messages',
      { headers, timeoutMs: SEND_TIMEOUT_MS, body: {
        subject: message.subject,
        body: { contentType: 'Text', content: message.bodyText },
        toRecipients: message.to.map((address) => ({ emailAddress: { address } })),
        ccRecipients: message.cc.map((address) => ({ emailAddress: { address } })),
        bccRecipients: message.bcc.map((address) => ({ emailAddress: { address } })),
        attachments: message.attachments.map((a) => ({
          '@odata.type': '#microsoft.graph.fileAttachment',
          name: a.filename,
          contentType: a.contentType,
          contentBytes: a.contentBase64,
        })),
      } },
    );

    // If this second call fails after the draft above was created, the
    // draft is left behind in the user's own Drafts folder rather than
    // sent; a minor, self-correcting edge case (visible and deletable by
    // the user in their own mailbox, not a data-safety issue) rather than
    // something worth a compensating-transaction cleanup call here.
    await requestNoContent(`https://graph.microsoft.com/v1.0/me/messages/${draft.id}/send`, { headers, body: {}, timeoutMs: SEND_TIMEOUT_MS });

    return { providerMessageId: draft.id, threadId: draft.conversationId };
  }
}
