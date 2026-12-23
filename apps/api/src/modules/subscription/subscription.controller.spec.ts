import type { RawBodyRequest } from '@nestjs/common';
import type { Request } from 'express';
import type { AuthenticatedUser } from '@engineeringos/types';
import { SubscriptionController } from './subscription.controller';
import type { SubscriptionService } from './subscription.service';
import { IS_PUBLIC_KEY } from '../../common/decorators/public.decorator';
import { GUARDS_METADATA } from '@nestjs/common/constants';
import { PlatformOwnerGuard, PLATFORM_OWNER_ONLY_KEY } from '../../common/platform-owner/platform-owner.guard';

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

  it('only the Stripe webhook is public', () => {
    const p = SubscriptionController.prototype;
    expect(Reflect.getMetadata(IS_PUBLIC_KEY, p.stripeWebhook)).toBe(true);
    expect(Reflect.getMetadata(IS_PUBLIC_KEY, p.getPlans)).toBeUndefined();
    expect(Reflect.getMetadata(IS_PUBLIC_KEY, p.getSubscription)).toBeUndefined();
    expect(Reflect.getMetadata(IS_PUBLIC_KEY, p.checkout)).toBeUndefined();
  });

  it('plan and usage details are Platform Owner only, hidden (404) from everyone else', () => {
    const p = SubscriptionController.prototype;
    for (const m of [p.getPlans, p.getSubscription]) {
      expect(Reflect.getMetadata(PLATFORM_OWNER_ONLY_KEY, m)).toBe('hidden');
      expect(Reflect.getMetadata(GUARDS_METADATA, m)).toContain(PlatformOwnerGuard);
    }
    // The webhook must stay reachable by Stripe.
    expect(Reflect.getMetadata(PLATFORM_OWNER_ONLY_KEY, p.stripeWebhook)).toBeUndefined();
  });
});
