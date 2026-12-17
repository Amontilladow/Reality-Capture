import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as webpush from 'web-push';
import { notificationRoute } from '@engineeringos/types';
import { DatabaseService } from '../../database/database.service';
import { previewBody, PUSH_TITLE, type PushPreview } from './push-preview';

// Phone/browser push notifications (Web Push, the W3C standard every major
// browser implements). The in-platform notification is always written
// first; this only mirrors it to the person's devices, best-effort.
//
// Inert until VAPID_PUBLIC_KEY / VAPID_PRIVATE_KEY are set (Render
// dashboard): isConfigured() gates everything, and the web app hides the
// "Enable notifications" switch while getPublicKey() returns null.
// VAPID_SUBJECT identifies the sender to the push services (a mailto: or
// https: URL); defaults to the site's address.

export interface PushSubscriptionInput {
  endpoint: string;
  keys: { p256dh: string; auth: string };
}

export interface PushNotificationInput {
  id: string;
  title: string;
  body?: string | null;
  resourceType?: string | null;
  resourceId?: string | null;
  projectId?: string | null;
  priority?: string | null;
}

// What the service worker (apps/web/public/sw.js) receives.
export interface PushPayload {
  title: string;
  body: string;
  url: string;
  tag: string;
  priority: string;
}

// `preview` is the person's lock-screen choice; the default shows nothing about the notification. The url is
// only an in-app path of opaque ids, never shown on the lock screen, and the full text stays in the Notification Center.
export function buildPushPayload(n: PushNotificationInput, preview: PushPreview = 'generic'): PushPayload {
  const route = n.resourceType && n.resourceId && n.projectId
    ? notificationRoute(n.resourceType, n.projectId, n.resourceId)
    : null;
  return {
    title: PUSH_TITLE,
    body: previewBody(n, preview),
    url: route ?? '/notifications',
    // One notification per in-platform notification; a repeat delivery of
    // the same one replaces rather than stacks.
    tag: n.id,
    // The service worker makes 'critical' vibrate longer and stay on screen.
    priority: n.priority ?? 'normal',
  };
}

@Injectable()
export class WebPushService {
  private readonly logger = new Logger(WebPushService.name);
  private configured = false;

  constructor(private readonly config: ConfigService, private readonly db: DatabaseService) {
    const publicKey = this.config.get<string>('VAPID_PUBLIC_KEY');
    const privateKey = this.config.get<string>('VAPID_PRIVATE_KEY');
    if (publicKey && privateKey) {
      try {
        webpush.setVapidDetails(this.config.get<string>('VAPID_SUBJECT') || 'https://m4os.com', publicKey, privateKey);
        this.configured = true;
      } catch (err) {
        this.logger.warn(`Web push disabled: VAPID keys rejected (${err instanceof Error ? err.message : String(err)})`);
      }
    }
  }

  isConfigured(): boolean {
    return this.configured;
  }

  getPublicKey(): string | null {
    return this.configured ? this.config.get<string>('VAPID_PUBLIC_KEY') ?? null : null;
  }

  // One device can only belong to the person currently signed in on it: a
  // shared phone that switches accounts must stop receiving the previous
  // person's notifications, so any other row for this endpoint in the
  // company goes first.
  async subscribe(companyId: string, userId: string, sub: PushSubscriptionInput, userAgent?: string): Promise<void> {
    await this.db.withTenant(companyId, async (sql) => {
      await sql`DELETE FROM push_subscriptions WHERE endpoint = ${sub.endpoint} AND user_id <> ${userId}`;
      await sql`
        INSERT INTO push_subscriptions (company_id, user_id, endpoint, p256dh, auth, user_agent)
        VALUES (${companyId}, ${userId}, ${sub.endpoint}, ${sub.keys.p256dh}, ${sub.keys.auth}, ${userAgent?.slice(0, 500) ?? null})
        ON CONFLICT (user_id, endpoint) DO UPDATE SET p256dh = EXCLUDED.p256dh, auth = EXCLUDED.auth, user_agent = EXCLUDED.user_agent
      `;
    });
  }

  async unsubscribe(companyId: string, userId: string, endpoint: string): Promise<void> {
    await this.db.withTenant(companyId, sql => sql`
      DELETE FROM push_subscriptions WHERE user_id = ${userId} AND endpoint = ${endpoint}
    `);
  }

  // Sends to every device the person has switched on. Never throws: a
  // failure here must not affect the in-platform notification. Devices the
  // push service reports as gone (404/410: uninstalled, permission revoked,
  // expired) are removed so they aren't retried forever.
  async sendToUser(companyId: string, userId: string, notification: PushNotificationInput, preview: PushPreview = 'generic'): Promise<number> {
    if (!this.configured) return 0;
    try {
      const subs = await this.db.withTenant(companyId, sql => sql<{ id: string; endpoint: string; p256dh: string; auth: string }[]>`
        SELECT id, endpoint, p256dh, auth FROM push_subscriptions WHERE user_id = ${userId}
      `);
      if (subs.length === 0) return 0;
      const payload = JSON.stringify(buildPushPayload(notification, preview));
      let sent = 0;
      await Promise.all(subs.map(async (s) => {
        try {
          await webpush.sendNotification(
            { endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } },
            payload,
            { TTL: 24 * 60 * 60, timeout: 10_000, urgency: notification.priority === 'critical' ? 'high' : 'normal' },
          );
          sent += 1;
          await this.db.withTenant(companyId, sql => sql`UPDATE push_subscriptions SET last_used_at = NOW() WHERE id = ${s.id}`);
        } catch (err) {
          const status = (err as { statusCode?: number }).statusCode;
          if (status === 404 || status === 410) {
            await this.db.withTenant(companyId, sql => sql`DELETE FROM push_subscriptions WHERE id = ${s.id}`);
          } else {
            this.logger.warn(`Push to one device failed (status ${status ?? 'n/a'}): ${err instanceof Error ? err.message : String(err)}`);
          }
        }
      }));
      return sent;
    } catch (err) {
      this.logger.warn(`Push notifications for user ${userId} failed: ${err instanceof Error ? err.message : String(err)}`);
      return 0;
    }
  }
}
