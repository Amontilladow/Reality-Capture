import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { EmailTokenStore } from '../email-token-store.service';
import { EmailProviderIntegration } from '../email-provider-integration';
import { GmailClient } from './gmail-client';

@Injectable()
export class GmailIntegrationService extends EmailProviderIntegration {
  constructor(tokenStore: EmailTokenStore, config: ConfigService, client: GmailClient) {
    super(tokenStore, config, client, { provider: 'google', product: 'Gmail', vendor: 'Google' });
  }
}
