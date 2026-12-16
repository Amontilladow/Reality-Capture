import { Module } from '@nestjs/common';
import { LivekitService } from './livekit.service';
import { LivekitWebhookController, MeetingsController, MeetingsPublicController } from './meetings.controller';
import { MeetingsService } from './meetings.service';

@Module({
  controllers: [MeetingsController, MeetingsPublicController, LivekitWebhookController],
  providers: [MeetingsService, LivekitService],
})
export class MeetingsModule {}
