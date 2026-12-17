import { Module } from '@nestjs/common';
import { EmailIntegrationModule } from '../email-integration.module';
import { GmailClient } from './gmail-client';
import { GmailIntegrationService } from './gmail-integration.service';
import { GmailIntegrationController } from './gmail-integration.controller';

@Module({
  imports: [EmailIntegrationModule],
  controllers: [GmailIntegrationController],
  providers: [GmailClient, GmailIntegrationService],
  exports: [GmailIntegrationService],
})
export class GmailModule {}
