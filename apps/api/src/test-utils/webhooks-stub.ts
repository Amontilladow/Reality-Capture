import type { WebhooksService } from '../modules/webhooks/webhooks.service';

/** A WebhooksService that records emitEvent calls and delivers nothing. */
export function webhooksStub(): WebhooksService {
  return { emitEvent: jest.fn().mockResolvedValue(undefined) } as unknown as WebhooksService;
}
