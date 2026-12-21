import { MiddlewareConsumer, Module, NestModule, RequestMethod } from '@nestjs/common';
import { NotificationsModule } from '../notifications/notifications.module';
import { LivekitService } from './livekit.service';
import { LivekitWebhookController, MeetingsController, MeetingsPublicController } from './meetings.controller';
import { MeetingsService } from './meetings.service';
import { LivekitRawBodyMiddleware } from './raw-body.middleware';

@Module({
  imports: [NotificationsModule],
  controllers: [MeetingsController, MeetingsPublicController, LivekitWebhookController],
  providers: [MeetingsService, LivekitService],
})
export class MeetingsModule implements NestModule {
  configure(consumer: MiddlewareConsumer): void {
    consumer.apply(LivekitRawBodyMiddleware).forRoutes({ path: 'webhooks/livekit', method: RequestMethod.POST });
  }
}
