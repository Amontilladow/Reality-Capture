import { Processor, Process } from '@nestjs/bull';
import type { Job } from 'bull';
import { Logger } from '@nestjs/common';
import { DatabaseService } from '../../../database/database.service';
import { MobilePushService } from '../mobile-push.service';
import { NOTIFICATION_MOBILE_PUSH_QUEUE, NOTIFICATION_MOBILE_PUSH_JOB_NAME, type NotificationMobilePushJobData } from '../notification-mobile-push.constants';
import { PUSH_PREVIEWS, type PushPreview } from '../push-preview';

// Same worker as the email deliveries (a second named job on the same queue). One failing device never blocks the
// others; if any device hit a transient or rate-limit failure the job throws so Bull retries with its exponential
// backoff, and devices already served are skipped by the per-device claim. Invalid tokens are cleaned up, never retried.
@Processor(NOTIFICATION_MOBILE_PUSH_QUEUE)
export class NotificationMobilePushProcessor {
  private readonly logger = new Logger(NotificationMobilePushProcessor.name);

  constructor(private readonly db: DatabaseService, private readonly mobilePush: MobilePushService) {}

  @Process(NOTIFICATION_MOBILE_PUSH_JOB_NAME)
  async handle(job: Job<NotificationMobilePushJobData>): Promise<void> {
    const { companyId, userId, notificationId } = job.data;
    const [n] = await this.db.withTenant(companyId, sql => sql<Record<string, unknown>[]>`
      SELECT id, title, body, resource_type, resource_id, project_id, priority FROM notifications WHERE id = ${notificationId} AND user_id = ${userId}`);
    if (!n) { this.logger.warn(`Notification ${notificationId} not found -- skipping mobile push.`); return; }
    const [u] = await this.db.withTenant(companyId, sql => sql<{ preferences: unknown }[]>`SELECT preferences FROM users WHERE id = ${userId}`);
    const stored = (u?.preferences as { notifications?: { mobilePushPreview?: string } } | null)?.notifications?.mobilePushPreview;
    const preview: PushPreview = PUSH_PREVIEWS.includes(stored as PushPreview) ? stored as PushPreview : 'generic';

    const summary = await this.mobilePush.deliver(companyId, userId, {
      id: String(n.id), title: n.title as string, body: (n.body as string | null) ?? null,
      resourceType: (n.resourceType as string | null) ?? null, resourceId: (n.resourceId as string | null) ?? null,
      projectId: (n.projectId as string | null) ?? null, priority: n.priority as string,
    }, preview, 1);
    if (summary.retryable > 0) throw new Error(`Mobile push: ${summary.retryable} device(s) hit a transient failure; retrying.`);
  }
}
