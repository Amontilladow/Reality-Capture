import { Module } from '@nestjs/common';
import { BullModule } from '@nestjs/bull';
import { AuthModule } from '../auth/auth.module';
import { NotificationsService } from './notifications.service';
import { NotificationsController } from './notifications.controller';
import { NotificationsGateway } from './notifications.gateway';
import { WebPushService } from './web-push.service';
import { MobilePushService } from './mobile-push.service';
import { NotificationMobilePushProcessor } from './processors/notification-mobile-push.processor';
import { NotificationEmailProcessor } from './processors/notification-email.processor';
import { NotificationWhatsAppProcessor } from './processors/notification-whatsapp.processor';
import { NotificationEscalationService } from './notification-escalation.service';
import { NOTIFICATION_EMAIL_QUEUE } from './notification-email.constants';
import { NOTIFICATION_WHATSAPP_QUEUE } from './notification-whatsapp.constants';
import { WhatsAppConsentService } from './whatsapp-consent.service';

const DELIVERY_QUEUE_JOB_OPTIONS = {
  attempts: 5,
  backoff: { type: 'exponential' as const, delay: 5000 },
  removeOnComplete: 100,
  removeOnFail: 100,
};

const deliveryQueues = BullModule.registerQueue(
  { name: NOTIFICATION_EMAIL_QUEUE, defaultJobOptions: DELIVERY_QUEUE_JOB_OPTIONS },
  { name: NOTIFICATION_WHATSAPP_QUEUE, defaultJobOptions: DELIVERY_QUEUE_JOB_OPTIONS },
);

@Module({
  imports: [
    // AuthModule already exports a JwtModule.registerAsync()-configured
    // JwtService and SessionRevocationService: reused by NotificationsGateway
    // for its own token verification, same as ChatModule's own gateway.
    AuthModule,
    // Same registerQueue shape as WebhooksModule's own delivery queue --
    // NotificationEmailProcessor/NotificationWhatsAppProcessor run in this
    // worker, retrying a failed send with the same exponential backoff
    // webhook delivery uses. WhatsAppModule is @Global (like EmailModule),
    // so WhatsAppService is available to NotificationWhatsAppProcessor and
    // NotificationsService without importing it here.
    deliveryQueues,
  ],
  controllers: [NotificationsController],
  providers: [
    NotificationsService, NotificationsGateway, WebPushService, MobilePushService, NotificationMobilePushProcessor, NotificationEmailProcessor, NotificationWhatsAppProcessor, NotificationEscalationService,
    WhatsAppConsentService,
  ],
  // Delivery queues re-exported so the drawing-change fan-out in SiteDrawingsModule
  // enqueues WhatsApp deliveries with DELIVERY_QUEUE_JOB_OPTIONS.
  exports: [NotificationsService, deliveryQueues],
})
export class NotificationsModule {}
