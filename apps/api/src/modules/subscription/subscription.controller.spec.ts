import type { RawBodyRequest } from '@nestjs/common';
import type { Request } from 'express';
import type { AuthenticatedUser } from '@engineeringos/types';
import { SubscriptionController } from './subscription.controller';
import type { SubscriptionService } from './subscription.service';
import { IS_PUBLIC_KEY } from '../../common/decorators/public.decorator';

const stub = () => new Proxy({} as Record<string, jest.Mock>, {
  get: (t, k: string) => (t[k] ??= jest.fn(async (...args: unknown[]) => ({ from: k, args }))),
});

describe('SubscriptionController', () => {
  const u = { id: 'u1', companyId: 'c1' } as AuthenticatedUser;
  let svc: Record<string, jest.Mock>;
  let ctrl: SubscriptionController;
  beforeEach(() => {
    svc = stub();
    ctrl = new SubscriptionController(svc as unknown as SubscriptionService);
  });

  it('getPlans, getSubscription and checkout delegate with the caller\'s company', async () => {
    expect(await ctrl.getPlans()).toEqual({ data: { from: 'getPlans', args: [] }, error: null });
    expect(await ctrl.getSubscription(u)).toEqual({ data: { from: 'getSubscription', args: ['c1'] }, error: null });
    expect((await ctrl.checkout(u, { tier: 'pro', returnUrl: 'https://app/x' })).data)
      .toEqual({ from: 'createCheckoutSession', args: ['c1', 'pro', 'https://app/x'] });
  });

  it('stripeWebhook verifies the raw body with the signature header and acknowledges', async () => {
    const raw = Buffer.from('{"type":"x"}');
    expect(await ctrl.stripeWebhook({ rawBody: raw } as RawBodyRequest<Request>, 'sig')).toEqual({ received: true });
    expect(svc.handleStripeWebhook).toHaveBeenCalledWith(raw, 'sig');
  });

  it('stripeWebhook passes an empty buffer when the raw body is missing (so signature verification fails closed)', async () => {
    await ctrl.stripeWebhook({} as RawBodyRequest<Request>, 'sig');
    const [body] = svc.handleStripeWebhook.mock.calls[0];
    expect(Buffer.isBuffer(body)).toBe(true);
    expect(body).toHaveLength(0);
  });

  it('only plans and the Stripe webhook are public', () => {
    const p = SubscriptionController.prototype;
    expect(Reflect.getMetadata(IS_PUBLIC_KEY, p.getPlans)).toBe(true);
    expect(Reflect.getMetadata(IS_PUBLIC_KEY, p.stripeWebhook)).toBe(true);
    expect(Reflect.getMetadata(IS_PUBLIC_KEY, p.getSubscription)).toBeUndefined();
    expect(Reflect.getMetadata(IS_PUBLIC_KEY, p.checkout)).toBeUndefined();
  });
});
