import { Module } from '@nestjs/common';
import { CryptoModule } from '../../common/crypto/crypto.module';
import { EmailTokenStore } from './email-token-store.service';

// Email sending: a user's own Gmail/Outlook connection used to send RFIs and
// other records as that user (routes under /email-integration). The inbox
// reader is the separate Mail Centre module. This module holds only the
// provider-agnostic token store; GmailModule and OutlookModule import it.
@Module({
  imports: [CryptoModule],
  providers: [EmailTokenStore],
  exports: [EmailTokenStore],
})
export class EmailIntegrationModule {}
