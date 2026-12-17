import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { EmailTokenStore } from '../email-token-store.service';
import { EmailProviderIntegration } from '../email-provider-integration';
import { MicrosoftGraphClient } from './microsoft-graph-client';

@Injectable()
export class OutlookIntegrationService extends EmailProviderIntegration {
  constructor(tokenStore: EmailTokenStore, config: ConfigService, client: MicrosoftGraphClient) {
    super(tokenStore, config, client, { provider: 'microsoft', product: 'Outlook', vendor: 'Microsoft' });
  }
}
