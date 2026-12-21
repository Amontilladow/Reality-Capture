import { Processor, Process } from '@nestjs/bull';
import type { Job } from 'bull';
import { Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DatabaseService } from '../../../database/database.service';
import { WhatsAppSendError, WhatsAppService } from '../../whatsapp/whatsapp.service';
import type { NotificationWhatsAppJobData } from '../notification-whatsapp.constants';
import { normalizeE164 } from '../whatsapp-phone';

export const MAX_WHATSAPP_ATTEMPTS = 5;

// Runs in a separate Bull worker; never blocks the write that triggered the notification.
//
// Send semantics are deliberately AT-MOST-ONCE per delivery row: the row is claimed by flipping it to
// 'sending' (only from 'pending' or a retryable 'failed') before the API is called, so a duplicate or
// replayed job finds nothing to claim and sends nothing. If a worker dies between the API call and
// recording the outcome, the row stays 'sending' and the sweeper marks it 'unknown' for an administrator
// instead of re-sending: a missed message is recoverable, a duplicate to a person is not.
//
// Failures: a request that can never succeed (bad number, unapproved template, revoked token: HTTP 4xx
// except 429) is recorded as permanent and NOT retried; transient ones (429, 5xx, network) are retried with
// the queue's exponential backoff up to MAX_WHATSAPP_ATTEMPTS, then recorded as permanent.
@Processor('notification-whatsapp')
export class NotificationWhatsAppProcessor {
  private readonly logger = new Logger(NotificationWhatsAppProcessor.name);

  constructor(
    private readonly db: DatabaseService,
    private readonly whatsapp: WhatsAppService,
    private readonly config: ConfigService,
  ) {}

  @Process('deliver')
  async handleDeliver(job: Job<NotificationWhatsAppJobData>): Promise<void> {
    const { companyId, deliveryId } = job.data;

    if (!this.whatsapp.isConfigured()) {
      await this.db.withTenant(companyId, sql => sql`
        UPDATE notification_whatsapp_deliveries SET
          attempts = attempts + 1, last_attempted_at = NOW(), status = 'skipped_not_configured', last_error = 'WhatsApp Business API not configured'
        WHERE id = ${deliveryId} AND company_id = ${companyId} AND status IN ('pending', 'failed')
      `);
      return; // credentials either exist or they don't: not worth retrying
    }

    // Claim. Nothing claimed = already sent, already failed for good, or being handled: do nothing.
    const [row] = await this.db.withTenant(companyId, sql => sql`
      UPDATE notification_whatsapp_deliveries d SET status = 'sending', attempts = d.attempts + 1, last_attempted_at = NOW()
      WHERE d.id = ${deliveryId} AND d.company_id = ${companyId} AND d.status IN ('pending', 'failed') AND d.permanent_failure = false
      RETURNING d.id, d.to_phone, d.user_id, d.kind, d.attempts,
                COALESCE(d.message_title, (SELECT title FROM notifications WHERE id = d.notification_id)) AS title,
                COALESCE(d.message_body, (SELECT body FROM notifications WHERE id = d.notification_id), '') AS body
    `);
    if (!row) {
      this.logger.log(`WhatsApp delivery ${deliveryId} has nothing to send (already handled).`);
      return;
    }

    let toPhone = row.toPhone as string;
    if (row.userId) {
      // Opt-out takes effect immediately, even for a message already queued.
      const [consent] = await this.db.withTenant(companyId, sql => sql`SELECT opted_in, phone_e164 FROM user_whatsapp_consent WHERE user_id = ${row.userId}`);
      const phone = normalizeE164(consent?.phoneE164 ? `+${String(consent.phoneE164).replace(/^\+/, '')}` : null);
      if (!consent?.optedIn || !phone) {
        await this.db.withTenant(companyId, sql => sql`
          UPDATE notification_whatsapp_deliveries SET status = 'skipped_no_consent', permanent_failure = true,
            last_error = 'Consent withdrawn or missing at send time; nothing was sent.' WHERE id = ${deliveryId}
        `);
        return;
      }
      toPhone = phone;
    }

    const template = row.kind === 'notification' ? undefined : (this.config.get<string>('whatsapp.drawingTemplateName') || undefined);
    try {
      const { messageId } = await this.whatsapp.sendTemplateMessage(
        toPhone, row.title as string, row.body as string, JSON.stringify({ companyId, deliveryId }), template,
      );
      await this.db.withTenant(companyId, sql => sql`
        UPDATE notification_whatsapp_deliveries SET status = 'sent', provider_message_id = ${messageId}, last_error = NULL WHERE id = ${deliveryId}
      `);
    } catch (error) {
      const message = (error instanceof Error ? error.message : 'Unknown WhatsApp delivery error').slice(0, 500);
      const permanent = (error instanceof WhatsAppSendError && error.permanent) || (row.attempts as number) >= MAX_WHATSAPP_ATTEMPTS;
      await this.db.withTenant(companyId, sql => sql`
        UPDATE notification_whatsapp_deliveries SET status = 'failed', permanent_failure = ${permanent}, last_error = ${message} WHERE id = ${deliveryId}
      `);
      this.logger.warn(`Notification WhatsApp delivery ${deliveryId} failed (${permanent ? 'permanent' : 'will retry'}): ${message}`);
      if (!permanent) throw error; // Bull retries with backoff
    }
  }
}
