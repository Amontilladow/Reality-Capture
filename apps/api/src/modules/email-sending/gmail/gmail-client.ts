import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { requestJson } from '../../../common/http/request-json';
import { GoogleIdentity } from '../../../common/oauth/google-identity';
import { randomUUID } from 'crypto';
import type { EmailProviderClient, InitialProviderTokens, OutgoingMessage, ProviderTokens, SendResult } from '../email-integration.types';

// Thin wrapper over Google's OAuth token endpoint, same "raw HTTP client,
// no vendor SDK" convention as GoogleCalendarClient (workforce/
// calendar-integration) and MicrosoftGraphClient (Phase 3C): no
// googleapis dependency. Not unit-tested for the same reason those
// aren't: live third-party network glue this sandbox has no real
// credentials for. See gmail-integration.service.spec.ts for what's
// actually covered.
//
// Scope requested: `openid email
// https://www.googleapis.com/auth/gmail.send`; the brief's own
// "prefer sending-only authorization if a user only needs to send
// email" and "request minimum scopes necessary" directly. `openid
// email` gets the connected mailbox address from the ID token with no
// extra People API call; `gmail.send` only; not gmail.readonly,
// gmail.modify, or the full https://mail.google.com/ scope. No read
// access is requested because nothing in this codebase reads mail yet
// (Phase 3H, not built): requesting it now would be exactly the
// "broader permissions... only if the relevant feature genuinely
// requires them" violation the brief warns against.
const SCOPES = 'openid email https://www.googleapis.com/auth/gmail.send';

@Injectable()
export class GmailClient implements EmailProviderClient {
  constructor(private readonly config: ConfigService) {}

  private get identity(): GoogleIdentity {
    return new GoogleIdentity({
      clientId: this.config.get<string>('gmail.clientId') ?? '',
      clientSecret: this.config.get<string>('gmail.clientSecret') ?? '',
      redirectUri: this.config.get<string>('gmail.redirectUri') ?? '',
      scopes: SCOPES,
    });
  }

  buildAuthorizeUrl(state: string): string {
    return this.identity.authorizeUrl(state);
  }

  async exchangeCodeForTokens(code: string): Promise<InitialProviderTokens> {
    const res = await this.identity.exchangeCode(code);
    if (!res.refresh_token) {
      throw new Error('Google did not return a refresh token for this connection.');
    }
    if (!res.id_token) {
      throw new Error('Google did not return an ID token -- cannot confirm the connected mailbox address.');
    }
    return {
      accessToken: res.access_token,
      refreshToken: res.refresh_token,
      expiresAt: new Date(Date.now() + res.expires_in * 1000).toISOString(),
      grantedScopes: res.scope,
      connectedEmail: this.extractEmailFromIdToken(res.id_token),
    };
  }

  async refreshAccessToken(refreshToken: string): Promise<ProviderTokens> {
    const res = await this.identity.refresh(refreshToken);
    return {
      accessToken: res.access_token,
      expiresAt: new Date(Date.now() + res.expires_in * 1000).toISOString(),
      grantedScopes: res.scope,
    };
  }

  async sendMail(accessToken: string, message: OutgoingMessage): Promise<SendResult> {
    const raw = this.buildMimeMessage(message);
    const res = await requestJson<{ id: string; threadId: string }>('https://gmail.googleapis.com/gmail/v1/users/me/messages/send', {
      body: { raw }, headers: { Authorization: `Bearer ${accessToken}` }, timeoutMs: 60_000,
    });
    return { providerMessageId: res.id, threadId: res.threadId };
  }

  // Every header value below comes from EmailComposerService's own DTO
  // validation (SendEmailDto.subject, SendEmailAttachmentDto.filename/
  // contentType all reject CR/LF; to/cc/bcc are validated email
  // addresses). stripCrlf() is a backstop, not the primary control;
  // raw headers built by string interpolation are inherently one
  // embedded line break away from smuggling in an extra header (a
  // hidden Bcc, a second To, a Content-Type override), and this method
  // has no way to know whether every future caller went through that
  // validation.
  private buildMimeMessage(message: OutgoingMessage): string {
    const stripCrlf = (s: string) => s.replace(/[\r\n]/g, '');
    const boundary = `----=_Part_${randomUUID()}`;
    const headers = [
      `To: ${message.to.map(stripCrlf).join(', ')}`,
      message.cc.length > 0 ? `Cc: ${message.cc.map(stripCrlf).join(', ')}` : null,
      message.bcc.length > 0 ? `Bcc: ${message.bcc.map(stripCrlf).join(', ')}` : null,
      `Subject: ${stripCrlf(message.subject)}`,
      'MIME-Version: 1.0',
      message.attachments.length > 0 ? `Content-Type: multipart/mixed; boundary="${boundary}"` : 'Content-Type: text/plain; charset="UTF-8"',
    ].filter((line): line is string => line !== null);

    let body: string;
    if (message.attachments.length === 0) {
      body = message.bodyText;
    } else {
      const parts = [
        `--${boundary}`,
        'Content-Type: text/plain; charset="UTF-8"',
        '',
        message.bodyText,
        ...message.attachments.flatMap((a) => [
          `--${boundary}`,
          `Content-Type: ${stripCrlf(a.contentType)}; name="${stripCrlf(a.filename)}"`,
          'Content-Transfer-Encoding: base64',
          `Content-Disposition: attachment; filename="${stripCrlf(a.filename)}"`,
          '',
          a.contentBase64,
        ]),
        `--${boundary}--`,
      ];
      body = parts.join('\r\n');
    }

    const raw = `${headers.join('\r\n')}\r\n\r\n${body}`;
    return Buffer.from(raw, 'utf8').toString('base64url');
  }

  // The ID token came directly from Google's own token endpoint over TLS in this
  // same request/response, not via any less-trusted path, so decoding its
  // payload without re-verifying the signature is standard practice here.
  private extractEmailFromIdToken(idToken: string): string {
    const parts = idToken.split('.');
    if (parts.length !== 3) throw new Error('Malformed ID token from Google.');
    const payload = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8')) as { email?: string };
    if (!payload.email) throw new Error('Google ID token did not include an email claim.');
    return payload.email;
  }
}
