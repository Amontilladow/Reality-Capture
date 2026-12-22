import { Controller, Get, Patch, Post, Delete, Param, Body, Headers, HttpCode } from '@nestjs/common';
import { ApiTags, ApiBearerAuth, ApiOperation } from '@nestjs/swagger';
import { NotificationsService, type NotificationCategory } from './notifications.service';
import { UpdateNotificationPreferencesDto } from './dto/update-notification-preferences.dto';
import { PushSubscriptionDto, PushUnsubscribeDto } from './dto/push-subscription.dto';
import { WebPushService } from './web-push.service';
import { MobilePushService } from './mobile-push.service';
import { RegisterMobileDeviceDto, UnregisterMobileDeviceDto, SetMobileDeviceEnabledDto } from './dto/mobile-device.dto';
import { WhatsAppConsentService } from './whatsapp-consent.service';
import { SetWhatsAppConsentDto } from './dto/whatsapp-consent.dto';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import type { AuthenticatedUser, PaginationQuery } from '@engineeringos/types';
import { paginatedResponse } from '../../common/http/paginated-response';
import { ok } from '../../common/http/ok-response';
import { ListQuery } from '../../common/decorators/list-query.decorator';

@ApiTags('notifications')
@ApiBearerAuth()
@Controller('notifications')
export class NotificationsController {
  constructor(
    private readonly svc: NotificationsService, private readonly webPush: WebPushService, private readonly mobilePush: MobilePushService,
    private readonly consent: WhatsAppConsentService,
  ) {}

  @Get()
  @ApiOperation({ summary: 'List the current user\u2019s notifications (poll this endpoint)' })
  async findAll(
    @CurrentUser() u: AuthenticatedUser,
    @ListQuery('unreadOnly') query: PaginationQuery & { unreadOnly?: boolean; category?: string; search?: string },
  ) {
    const result = await this.svc.findAll(u.companyId, u.id, query);
    return paginatedResponse(result);
  }

  @Get('unread-count')
  @ApiOperation({ summary: 'Get the count of unread notifications for the current user' })
  async unreadCount(@CurrentUser() u: AuthenticatedUser) {
    return ok(await this.svc.getUnreadCount(u.companyId, u.id));
  }

  @Patch(':id/read')
  @ApiOperation({ summary: 'Mark a single notification as read' })
  async markRead(@CurrentUser() u: AuthenticatedUser, @Param('id') id: string) {
    return ok(await this.svc.markRead(u.companyId, u.id, id));
  }

  @Patch('read-all')
  @ApiOperation({ summary: 'Mark all of the current user\u2019s notifications as read' })
  async markAllRead(@CurrentUser() u: AuthenticatedUser) {
    return ok(await this.svc.markAllRead(u.companyId, u.id));
  }

  // A bulk operation's per-drawing notifications are grouped in the UI; reading the group reads each of them.
  @Patch('group/:groupKey/read')
  @ApiOperation({ summary: 'Mark every notification of one grouped bulk update as read' })
  async markGroupRead(@CurrentUser() u: AuthenticatedUser, @Param('groupKey') groupKey: string) {
    return ok(await this.svc.markGroupRead(u.companyId, u.id, groupKey));
  }

  // WhatsApp is a SEPARATE, explicit opt-in. It never affects the mandatory in-app project notifications.
  @Get('whatsapp-consent')
  @ApiOperation({ summary: 'The current user\u2019s WhatsApp consent and the number they confirmed' })
  async getWhatsAppConsent(@CurrentUser() u: AuthenticatedUser) {
    return ok(await this.consent.get(u.companyId, u.id));
  }

  @Patch('whatsapp-consent')
  @ApiOperation({ summary: 'Opt in to (with a country-coded number) or out of WhatsApp drawing updates; opt-out is immediate' })
  async setWhatsAppConsent(@CurrentUser() u: AuthenticatedUser, @Body() dto: SetWhatsAppConsentDto) {
    return ok(await this.consent.set(u.companyId, u.id, { optIn: dto.optIn, phone: dto.phone, source: 'web_settings' }));
  }

  @Patch(':id/acknowledge')
  @ApiOperation({ summary: 'Acknowledge a notification -- distinct from read: a human confirming they will act on it' })
  async acknowledge(@CurrentUser() u: AuthenticatedUser, @Param('id') id: string) {
    return ok(await this.svc.acknowledge(u.companyId, u.id, id));
  }

  // ── Phone/browser push notifications (Web Push) ──────────────────────
  // The public key is not a secret: browsers need it to subscribe. null
  // means push isn't set up on this deployment, and the app hides the switch.
  @Get('push/config')
  @ApiOperation({ summary: 'Whether phone/browser notifications are available, and the public key browsers subscribe with' })
  pushConfig() {
    return ok({ publicKey: this.webPush.getPublicKey() });
  }

  @Post('push/subscriptions')
  @HttpCode(204)
  @ApiOperation({ summary: 'Turn on phone/browser notifications for this device' })
  async subscribePush(@CurrentUser() u: AuthenticatedUser, @Body() dto: PushSubscriptionDto, @Headers('user-agent') userAgent?: string) {
    await this.webPush.subscribe(u.companyId, u.id, dto, userAgent);
  }

  @Delete('push/subscriptions')
  @HttpCode(204)
  @ApiOperation({ summary: 'Turn off phone/browser notifications for this device' })
  async unsubscribePush(@CurrentUser() u: AuthenticatedUser, @Body() dto: PushUnsubscribeDto) {
    await this.webPush.unsubscribe(u.companyId, u.id, dto.endpoint);
  }

  // ── Native phone push (Android FCM / iOS APNs) ───────────────────────
  @Get('mobile-devices/config')
  @ApiOperation({ summary: 'Which phone platforms can receive native push on this deployment' })
  mobileConfig() {
    return ok(this.mobilePush.config());
  }

  @Post('mobile-devices')
  @ApiOperation({ summary: 'Register (or refresh the token of) this phone for native push' })
  async registerMobileDevice(@CurrentUser() u: AuthenticatedUser, @Body() dto: RegisterMobileDeviceDto) {
    return ok(await this.mobilePush.register(u.companyId, u.id, dto));
  }

  @Delete('mobile-devices/installation')
  @HttpCode(204)
  @ApiOperation({ summary: 'Stop native push to this phone for this account (logout / account switch)' })
  async unregisterMobileDevice(@CurrentUser() u: AuthenticatedUser, @Body() dto: UnregisterMobileDeviceDto) {
    await this.mobilePush.unregister(u.companyId, u.id, dto.installationId);
  }

  @Get('mobile-devices')
  @ApiOperation({ summary: 'List your registered phones (company admins see every phone in the company)' })
  async listMobileDevices(@CurrentUser() u: AuthenticatedUser) {
    return ok(await this.mobilePush.list(u.companyId, u.id, u.companyRole));
  }

  @Patch('mobile-devices/:id/enabled')
  @HttpCode(204)
  @ApiOperation({ summary: 'Switch native push on or off for one phone' })
  async setMobileDeviceEnabled(@CurrentUser() u: AuthenticatedUser, @Param('id') id: string, @Body() dto: SetMobileDeviceEnabledDto) {
    await this.mobilePush.setEnabled(u.companyId, u.id, u.companyRole, id, dto.enabled);
  }

  @Post('mobile-devices/:id/allow')
  @HttpCode(204)
  @ApiOperation({ summary: 'Company admin: allow a phone that an administrator removed to enrol again' })
  async allowMobileDevice(@CurrentUser() u: AuthenticatedUser, @Param('id') id: string) {
    await this.mobilePush.allowAgain(u.companyId, u.companyRole, id);
  }

  @Delete('mobile-devices/:id')
  @HttpCode(204)
  @ApiOperation({ summary: 'Remove a phone: it stops receiving push immediately' })
  async revokeMobileDevice(@CurrentUser() u: AuthenticatedUser, @Param('id') id: string) {
    await this.mobilePush.revoke(u.companyId, u.id, u.companyRole, id);
  }

  @Get('preferences')
  @ApiOperation({ summary: 'Get the current user’s own email/WhatsApp notification preferences' })
  async getPreferences(@CurrentUser() u: AuthenticatedUser) {
    return ok({ ...(await this.svc.getPreferences(u.companyId, u.id)), whatsappAvailable: this.svc.isWhatsAppAvailable() });
  }

  @Patch('preferences')
  @ApiOperation({ summary: 'Update the current user’s own email/WhatsApp notification preferences' })
  async updatePreferences(@CurrentUser() u: AuthenticatedUser, @Body() dto: UpdateNotificationPreferencesDto) {
    return {
      data: await this.svc.updatePreferences(u.companyId, u.id, { ...dto, mutedCategories: dto.mutedCategories as NotificationCategory[] | undefined }),
      error: null,
    };
  }

  // Admin console (master spec section 8): company_admin-gated, same
  // pattern as ReportingLinesController's own method-level @Roles().
  @Get('admin/email-deliveries')
  @Roles('company_admin')
  @ApiOperation({ summary: 'Admin: list this company’s email notification delivery log' })
  async listEmailDeliveries(@CurrentUser() u: AuthenticatedUser, @ListQuery() query: PaginationQuery) {
    const result = await this.svc.listEmailDeliveries(u.companyId, query);
    return paginatedResponse(result);
  }

  @Get('admin/whatsapp-deliveries')
  @Roles('company_admin')
  @ApiOperation({ summary: 'Admin: list this company’s WhatsApp notification delivery log' })
  async listWhatsAppDeliveries(@CurrentUser() u: AuthenticatedUser, @ListQuery() query: PaginationQuery) {
    const result = await this.svc.listWhatsAppDeliveries(u.companyId, query);
    return paginatedResponse(result);
  }
}
