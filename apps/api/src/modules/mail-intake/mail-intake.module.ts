import { Module } from '@nestjs/common';
import { CryptoModule } from '../../common/crypto/crypto.module';
import { StorageModule } from '../storage/storage.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { RfisModule } from '../rfis/rfis.module';
import { SnaggingModule } from '../snagging/snagging.module';
import { SiteDrawingsModule } from '../site-drawings/site-drawings.module';
import { MailIntakeController, MailIntakeWebhookController, OpenInboxEnabledGuard } from './mail-intake.controller';
import { MailIntakeRepository } from './mail-intake.repository';
import { MailIntakeService } from './mail-intake.service';

// OpenInbox mail intake: files mail sent to configured project addresses into RFIs, the Documents Hub review
// queue and snags. Behind OPENINBOX_ENABLED (off by default). Uses the existing RFI, snag and Documents Hub
// services, so every rule those modules enforce still applies to mail-filed items.
@Module({
  imports: [CryptoModule, StorageModule, NotificationsModule, RfisModule, SnaggingModule, SiteDrawingsModule],
  controllers: [MailIntakeWebhookController, MailIntakeController],
  providers: [MailIntakeRepository, MailIntakeService, OpenInboxEnabledGuard],
  exports: [OpenInboxEnabledGuard],
})
export class MailIntakeModule {}
