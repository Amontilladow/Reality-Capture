import { Module } from '@nestjs/common';
import { BullModule } from '@nestjs/bull';
import { NotificationsModule } from '../notifications/notifications.module';
import { StatusProbeService } from './status-probe.service';
import { StatusService } from './status.service';
import { DemoRequestsService } from './demo-requests.service';
import { DemoRequestsController, StatusController, WebsiteAdminController } from './website.controllers';

// Public website features: the status page (/status) and the demo request form (/demo), plus the Platform Owner's
// screens for both. StorageService and PlatformOwnerService come from global modules.
@Module({
  // Its own handle on the image-processing queue, only to ping Redis (as HealthModule does).
  imports: [BullModule.registerQueue({ name: 'image-processing' }), NotificationsModule],
  controllers: [StatusController, DemoRequestsController, WebsiteAdminController],
  providers: [StatusProbeService, StatusService, DemoRequestsService],
})
export class WebsiteModule {}
