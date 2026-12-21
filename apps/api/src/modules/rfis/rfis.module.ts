import { Module } from '@nestjs/common';
import { RfisService } from './rfis.service';
import { RfiExportService } from './rfi-export.service';
import { RfisController } from './rfis.controller';
import { RfiExternalAccessService } from './rfi-external-access.service';
import { RfiExternalAccessController, RfiExternalAccessPublicController } from './rfi-external-access.controller';
import { NotificationsModule } from '../notifications/notifications.module';
import { StorageModule } from '../storage/storage.module';
import { MessagingModule } from '../messaging/messaging.module';
import { RiskModule } from '../risk/risk.module';

@Module({
  imports: [NotificationsModule, StorageModule, MessagingModule, RiskModule],
  controllers: [RfisController, RfiExternalAccessController, RfiExternalAccessPublicController],
  providers: [RfisService, RfiExportService, RfiExternalAccessService],
  exports: [RfisService],
})
export class RfisModule {}
