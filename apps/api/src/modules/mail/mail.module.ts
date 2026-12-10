import { Module } from '@nestjs/common';
import { HttpModule } from '@nestjs/axios';
import { CryptoModule } from '../../common/crypto/crypto.module';
import { MailController, MailEnabledGuard } from './mail.controller';
import { MailAccountsService } from './mail-accounts.service';
import { MailMicrosoftClient } from './mail-microsoft.client';
import { MailService } from './mail.service';

// Mail Centre. Self-contained: shares no tables or services with the
// send-only email-integration module, which stays untouched.
@Module({
  imports: [HttpModule, CryptoModule],
  controllers: [MailController],
  providers: [MailAccountsService, MailMicrosoftClient, MailService, MailEnabledGuard],
})
export class MailModule {}
