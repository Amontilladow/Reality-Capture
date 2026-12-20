import { NOTIFICATION_EMAIL_QUEUE } from './notification-email.constants';

// Native phone push rides the EXISTING notification delivery queue (a named job beside 'deliver'): no new queue,
// worker or server. Bull supplies the durable retry and exponential backoff configured on that queue.
export const NOTIFICATION_MOBILE_PUSH_QUEUE = NOTIFICATION_EMAIL_QUEUE;
export const NOTIFICATION_MOBILE_PUSH_JOB_NAME = 'mobile-push';

// Ids only: the processor reloads the notification and the person's preview preference when it runs,
// so no notification text is ever stored in Redis.
export interface NotificationMobilePushJobData {
  companyId: string;
  userId: string;
  notificationId: string;
}
