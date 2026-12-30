import { Module } from '@nestjs/common';
import { RfisService } from './rfis.service';
import { RfiExportService } from './rfi-export.service';
import { RfiAttachmentsService } from './rfi-attachments.service';
import { RfiCommentsService } from './rfi-comments.service';
import { RfiNoticeLettersService } from './rfi-notice-letters.service';
import { RfisController } from './rfis.controller';
import { RfiExternalAccessService } from './rfi-external-access.service';
import { RfiExternalAccessController, RfiExternalAccessPublicController } from './rfi-external-access.controller';
import { NotificationsModule } from '../notifications/notifications.module';
import { StorageModule } from '../storage/storage.module';
import { MessagingModule } from '../messaging/messaging.module';
import { RiskModule } from '../risk/risk.module';

import { RfiPrefillService } from './rfi-prefill.service';
import { AiClientModule } from '../ai-platform/ai-service-client/ai-client.module';

@Module({
  imports: [NotificationsModule, StorageModule, MessagingModule, RiskModule, AiClientModule],
  controllers: [RfisController, RfiExternalAccessController, RfiExternalAccessPublicController],
  providers: [RfisService, RfiAttachmentsService, RfiCommentsService, RfiNoticeLettersService, RfiExportService, RfiExternalAccessService, RfiPrefillService],
  exports: [RfisService, RfiAttachmentsService, RfiCommentsService],
})
export class RfisModule {}
