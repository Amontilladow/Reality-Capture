import { Controller, Get, Post, Body, Req, Headers, RawBodyRequest, UseGuards } from '@nestjs/common';
import { ApiTags, ApiBearerAuth, ApiOperation } from '@nestjs/swagger';
import type { Request } from 'express';
import { SubscriptionService } from './subscription.service';
import { CheckoutDto } from './dto/checkout.dto';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Public } from '../../common/decorators/public.decorator';
import { PlatformOwnerGuard, PlatformOwnerOnly } from '../../common/platform-owner/platform-owner.guard';
import type { AuthenticatedUser } from '@engineeringos/types';
import { ok } from '../../common/http/ok-response';

@ApiTags('subscription')
@Controller('subscription')
export class SubscriptionController {
  constructor(private readonly sub: SubscriptionService) {}

  // Plan and usage details are for the verified Platform Owner only (owner's decision, 23 Dec 2026). Company
  // admins, super admins and everyone else get a 404, so the plan, its limits and the usage figures are not
  // revealed. The owner sees every company's plan in the platform console as well.
  @Get('plans')
  @ApiBearerAuth()
  @UseGuards(PlatformOwnerGuard)
  @PlatformOwnerOnly('hidden')
  @ApiOperation({ summary: 'List all public subscription plans (Platform Owner only)' })
  async getPlans() {
    return ok(await this.sub.getPlans());
  }

  @Get()
  @ApiBearerAuth()
  @UseGuards(PlatformOwnerGuard)
  @PlatformOwnerOnly('hidden')
  @ApiOperation({ summary: 'Get current subscription and usage (Platform Owner only)' })
  async getSubscription(@CurrentUser() u: AuthenticatedUser) {
    return ok(await this.sub.getSubscription(u.companyId));
  }

  @Post('checkout')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Create a Stripe checkout session for plan upgrade' })
  async checkout(@CurrentUser() u: AuthenticatedUser, @Body() dto: CheckoutDto) {
    return ok(await this.sub.createCheckoutSession(u.companyId, dto.tier, dto.returnUrl));
  }

  @Post('webhooks/stripe')
  @Public()
  @ApiOperation({ summary: 'Stripe webhook receiver' })
  async stripeWebhook(
    @Req() req: RawBodyRequest<Request>,
    @Headers('stripe-signature') sig: string,
  ) {
    await this.sub.handleStripeWebhook(req.rawBody ?? Buffer.alloc(0), sig);
    return { received: true };
  }
}