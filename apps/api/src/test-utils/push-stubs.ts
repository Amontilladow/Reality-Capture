import type { WebPushService } from '../modules/notifications/web-push.service';
import type { MobilePushService } from '../modules/notifications/mobile-push.service';

/**
 * Browser and phone push with nothing configured, the same as a deployment
 * without VAPID/FCM/APNs keys: NotificationsService skips both channels.
 */
export const webPushOff = { isConfigured: () => false } as unknown as WebPushService;
export const mobilePushOff = { isConfigured: () => false } as unknown as MobilePushService;
