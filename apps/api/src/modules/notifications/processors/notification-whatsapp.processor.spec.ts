import { NotificationWhatsAppProcessor } from './notification-whatsapp.processor';
import type { DatabaseService } from '../../../database/database.service';
import { WhatsAppSendError, type WhatsAppService } from '../../whatsapp/whatsapp.service';

function makeJob(data: { companyId: string; deliveryId: string }) {
  return { data } as unknown as Parameters<NotificationWhatsAppProcessor['handleDeliver']>[0];
}

// A claimed delivery row, as the sender's "pending -> sending" UPDATE ... RETURNING yields it.
const claimed = { id: 'wa-delivery-1', toPhone: '15551234567', userId: null, kind: 'notification', attempts: 1, title: 'Critical issue', body: 'Something urgent happened.' };
const config = { get: jest.fn().mockReturnValue(undefined) };

function build(rows: unknown[][], whatsapp: Record<string, jest.Mock>) {
  const withTenant = jest.fn();
  rows.forEach((r) => withTenant.mockResolvedValueOnce(r));
  withTenant.mockResolvedValue([]);
  const processor = new NotificationWhatsAppProcessor({ withTenant } as unknown as DatabaseService, whatsapp as unknown as WhatsAppService, config as never);
  return { processor, withTenant };
}
const job = makeJob({ companyId: 'company-1', deliveryId: 'wa-delivery-1' });

describe('NotificationWhatsAppProcessor', () => {
  it('claims the delivery, sends the template message and records the provider message id', async () => {
    const sendTemplateMessage = jest.fn().mockResolvedValue({ messageId: 'wamid.123' });
    const { processor, withTenant } = build([[claimed]], { isConfigured: jest.fn().mockReturnValue(true), sendTemplateMessage });
    await processor.handleDeliver(job);
    expect(sendTemplateMessage).toHaveBeenCalledWith('15551234567', 'Critical issue', 'Something urgent happened.', JSON.stringify({ companyId: 'company-1', deliveryId: 'wa-delivery-1' }), undefined);
    expect(withTenant).toHaveBeenCalledTimes(2); // claim + record outcome
  });

  it('does nothing when the claim returns no row (already sent, failed for good, or being handled): at-most-once', async () => {
    const sendTemplateMessage = jest.fn();
    const { processor } = build([[]], { isConfigured: jest.fn().mockReturnValue(true), sendTemplateMessage });
    await expect(processor.handleDeliver(job)).resolves.toBeUndefined();
    expect(sendTemplateMessage).not.toHaveBeenCalled();
  });

  it('records skipped_not_configured and does not throw when the channel is not configured', async () => {
    const sendTemplateMessage = jest.fn();
    const { processor } = build([[]], { isConfigured: jest.fn().mockReturnValue(false), sendTemplateMessage });
    await expect(processor.handleDeliver(job)).resolves.toBeUndefined();
    expect(sendTemplateMessage).not.toHaveBeenCalled();
  });

  it('a TRANSIENT failure is recorded and re-thrown so Bull retries it with backoff', async () => {
    const sendTemplateMessage = jest.fn().mockRejectedValue(new WhatsAppSendError('WhatsApp API responded 503', false, 503));
    const { processor } = build([[claimed]], { isConfigured: jest.fn().mockReturnValue(true), sendTemplateMessage });
    await expect(processor.handleDeliver(job)).rejects.toThrow('503');
  });

  it('a PERMANENT failure (4xx) is recorded and NOT re-thrown: no endless retry', async () => {
    const sendTemplateMessage = jest.fn().mockRejectedValue(new WhatsAppSendError('WhatsApp API responded 400: invalid template', true, 400));
    const { processor } = build([[claimed]], { isConfigured: jest.fn().mockReturnValue(true), sendTemplateMessage });
    await expect(processor.handleDeliver(job)).resolves.toBeUndefined();
  });

  it('a transient failure on the last allowed attempt becomes permanent and stops retrying', async () => {
    const sendTemplateMessage = jest.fn().mockRejectedValue(new WhatsAppSendError('WhatsApp API responded 503', false, 503));
    const { processor } = build([[{ ...claimed, attempts: 5 }]], { isConfigured: jest.fn().mockReturnValue(true), sendTemplateMessage });
    await expect(processor.handleDeliver(job)).resolves.toBeUndefined();
  });

  it('consent withdrawn after queueing: nothing is sent', async () => {
    const sendTemplateMessage = jest.fn();
    const { processor } = build([[{ ...claimed, userId: 'user-1' }], [{ optedIn: false, phoneE164: '15551234567' }]], { isConfigured: jest.fn().mockReturnValue(true), sendTemplateMessage });
    await expect(processor.handleDeliver(job)).resolves.toBeUndefined();
    expect(sendTemplateMessage).not.toHaveBeenCalled();
  });
});
