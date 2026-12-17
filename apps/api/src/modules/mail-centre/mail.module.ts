import { Module } from '@nestjs/common';
import { CryptoModule } from '../../common/crypto/crypto.module';
import { MailController, MailEnabledGuard } from './mail.controller';
import { MailAccountsService } from './mail-accounts.service';
import { MailMicrosoftClient } from './mail-microsoft.client';
import { MailService } from './mail.service';

// Mail Centre. Self-contained: shares no tables or services with the
// send-only email-sending module (routes under /email-integration).
@Module({
  imports: [CryptoModule],
  controllers: [MailController],
  providers: [MailAccountsService, MailMicrosoftClient, MailService, MailEnabledGuard],
})
export class MailModule {}
