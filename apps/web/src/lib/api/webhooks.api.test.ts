import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('./client', () => ({ apiGet: vi.fn(), apiPost: vi.fn(), apiPatch: vi.fn(), apiDelete: vi.fn() }));

import { apiDelete, apiGet, apiPatch, apiPost } from './client';
import * as wh from './webhooks.api';

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(apiGet).mockResolvedValue([]);
  vi.mocked(apiPost).mockResolvedValue({ id: 'w1', secret: 's' });
});

describe('webhooks.api', () => {
  it('exposes the supported event types', () => {
    expect(wh.WEBHOOK_EVENT_TYPES).toEqual(['issue.created', 'issue.status_changed', 'capture.uploaded']);
  });

  it('calls the webhook endpoints with the right paths and bodies', async () => {
    await wh.listWebhookEndpoints();
    expect(apiGet).toHaveBeenLastCalledWith('/webhooks');
    await expect(wh.createWebhookEndpoint('https://hooks.test/x', ['issue.created'])).resolves.toEqual({ id: 'w1', secret: 's' });
    expect(apiPost).toHaveBeenLastCalledWith('/webhooks', { url: 'https://hooks.test/x', eventTypes: ['issue.created'] });
    await wh.rotateWebhookSecret('w1');
    expect(apiPost).toHaveBeenLastCalledWith('/webhooks/w1/rotate-secret');
    await wh.setWebhookActive('w1', false);
    expect(apiPatch).toHaveBeenLastCalledWith('/webhooks/w1', { isActive: false });
    await wh.deleteWebhookEndpoint('w1');
    expect(apiDelete).toHaveBeenLastCalledWith('/webhooks/w1');
    await wh.listWebhookDeliveries('w1');
    expect(apiGet).toHaveBeenLastCalledWith('/webhooks/w1/deliveries');
  });
});
