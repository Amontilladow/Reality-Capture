import { ApiKeysController } from '../modules/api-keys/api-keys.controller';
import { WebhooksController } from '../modules/webhooks/webhooks.controller';
import { SharePointIntegrationController } from '../modules/site-drawings/sharepoint/sharepoint-integration.controller';

// Company settings (API keys, webhooks) and the SharePoint integration are managed by a super admin only.
describe('super-admin-only company controllers', () => {
  it.each([ApiKeysController, WebhooksController, SharePointIntegrationController])('%p requires super_admin', (controller) => {
    expect(Reflect.getMetadata('roles', controller)).toEqual(['super_admin']);
  });
});
