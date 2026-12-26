import { NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Reflector } from '@nestjs/core';
import { EXACT_ROLES_KEY } from '../../common/decorators/require-exact-roles.decorator';
import { IS_PUBLIC_KEY } from '../../common/decorators/public.decorator';
import { MailIntakeController, MailIntakeWebhookController, OpenInboxEnabledGuard } from './mail-intake.controller';

describe('mail intake routes', () => {
  it('answer 404 while OPENINBOX_ENABLED is off', () => {
    const off = new OpenInboxEnabledGuard({ get: () => false } as unknown as ConfigService);
    expect(() => off.canActivate()).toThrow(NotFoundException);
    const on = new OpenInboxEnabledGuard({ get: () => true } as unknown as ConfigService);
    expect(on.canActivate()).toBe(true);
  });

  it('are super admin only, except the webhook, which is public and carries no role', () => {
    const r = new Reflector();
    expect(r.get(EXACT_ROLES_KEY, MailIntakeController)).toEqual(['super_admin']);
    expect(r.get(EXACT_ROLES_KEY, MailIntakeWebhookController)).toBeUndefined();
    expect(r.get(IS_PUBLIC_KEY, MailIntakeWebhookController.prototype.webhook)).toBe(true);
    for (const name of Object.getOwnPropertyNames(MailIntakeController.prototype).filter((n) => n !== 'constructor' && n !== 'who')) {
      expect(r.get(IS_PUBLIC_KEY, (MailIntakeController.prototype as unknown as Record<string, () => void>)[name])).toBeUndefined();
    }
  });

  it('webhook answers 404 for a wrong token and 202 for a right one', async () => {
    const intake = { acceptWebhook: jest.fn().mockResolvedValueOnce(false).mockResolvedValueOnce(true) };
    const c = new MailIntakeWebhookController(intake as never);
    await expect(c.webhook('c', 't')).rejects.toBeInstanceOf(NotFoundException);
    await expect(c.webhook('c', 't')).resolves.toMatchObject({ data: { received: true } });
  });
});
