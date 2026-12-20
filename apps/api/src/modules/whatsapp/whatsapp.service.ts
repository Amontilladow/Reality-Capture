import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { errorMessage } from '../../common/exceptions/error-message';

export interface WhatsAppSendResult {
  messageId: string;
}

// `permanent` separates a request that can never succeed as sent (bad number, unapproved template,
// revoked token: HTTP 4xx other than 429) from one worth retrying (429, 5xx, network failure).
export class WhatsAppSendError extends Error {
  constructor(message: string, readonly permanent: boolean, readonly status?: number) { super(message); }
}

// WhatsApp Business Cloud API client (Meta Graph API). Scaffolding only
// until real Meta Business credentials are configured -- see
// whatsapp.config.ts's own comment and the master spec's section 10
// zero-unapproved-cost requirement. isConfigured() is the single gate
// every caller (NotificationsService, this module's own controller) must
// check before attempting to use this service for anything that would
// incur cost or require live credentials.
@Injectable()
export class WhatsAppService {
  private readonly logger = new Logger(WhatsAppService.name);

  constructor(private readonly config: ConfigService) {}

  isConfigured(): boolean {
    return Boolean(
      this.config.get<string>('whatsapp.businessAccountId')
      && this.config.get<string>('whatsapp.phoneNumberId')
      && this.config.get<string>('whatsapp.accessToken')
      && this.config.get<string>('whatsapp.templateName'),
    );
  }

  // Sends the pre-approved notification template (two body placeholders:
  // title, then body) to `to` (E.164 digits, no leading '+'). Meta requires
  // a template -- not a free-form text message -- for any business-
  // initiated message outside a 24h customer-service window, which is
  // every notification this app sends. `opaqueCallbackData` is echoed back
  // verbatim on every delivery-status webhook for this message
  // (WhatsAppWebhookController reads it to find the right delivery row
  // without needing any other correlation).
  async sendTemplateMessage(to: string, titleText: string, bodyText: string, opaqueCallbackData: string, templateOverride?: string): Promise<WhatsAppSendResult> {
    if (!this.isConfigured()) {
      throw new Error('WhatsApp Business API is not configured (WHATSAPP_BUSINESS_ACCOUNT_ID/WHATSAPP_PHONE_NUMBER_ID/WHATSAPP_ACCESS_TOKEN/WHATSAPP_TEMPLATE_NAME) -- cannot send WhatsApp message.');
    }

    const phoneNumberId = this.config.get<string>('whatsapp.phoneNumberId');
    const apiVersion = this.config.get<string>('whatsapp.apiVersion');
    const accessToken = this.config.get<string>('whatsapp.accessToken');
    const templateName = templateOverride || this.config.get<string>('whatsapp.templateName');
    const templateLanguage = this.config.get<string>('whatsapp.templateLanguage');

    let response: Response;
    try {
      response = await fetch(`https://graph.facebook.com/${apiVersion}/${phoneNumberId}/messages`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${accessToken}`,
      },
      body: JSON.stringify({
        messaging_product: 'whatsapp',
        to,
        type: 'template',
        template: {
          name: templateName,
          language: { code: templateLanguage },
          components: [{
            type: 'body',
            parameters: [
              { type: 'text', text: titleText },
              { type: 'text', text: bodyText },
            ],
          }],
        },
        biz_opaque_callback_data: opaqueCallbackData,
      }),
      });
    } catch (err) {
      // Network failure: nothing reached Meta, safe and sensible to retry.
      throw new WhatsAppSendError(`WhatsApp API unreachable: ${errorMessage(err)}`, false);
    }

    if (!response.ok) {
      const errorBody = (await response.text()).slice(0, 500); // the access token is never part of a response body
      throw new WhatsAppSendError(`WhatsApp API responded ${response.status}: ${errorBody}`,
        response.status >= 400 && response.status < 500 && response.status !== 429, response.status);
    }

    const data = await response.json() as { messages?: Array<{ id: string }> };
    const messageId = data.messages?.[0]?.id;
    if (!messageId) throw new Error('WhatsApp API response did not include a message id.');

    this.logger.log(`WhatsApp template message sent to ***${to.slice(-4)} (id ${messageId})`);
    return { messageId };
  }
}
