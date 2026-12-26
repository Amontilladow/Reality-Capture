import {
  Body, CanActivate, Controller, Delete, ForbiddenException, Get, HttpCode, Injectable, NotFoundException, Param, ParseIntPipe, Patch, Post, Put, Query, UseGuards,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ApiBearerAuth, ApiExcludeEndpoint, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { AuthenticatedUser } from '@engineeringos/types';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Public } from '../../common/decorators/public.decorator';
import { RequireExactRoles } from '../../common/decorators/require-exact-roles.decorator';
import { ok } from '../../common/http/ok-response';
import { MailIntakeService } from './mail-intake.service';
import {
  ConnectOpenInboxDto, CreateIntakeAddressDto, ListIntakeItemsQueryDto, RegisterIntakeFileDto, SetIntakeAddressActiveDto,
} from './dto/mail-intake.dto';

/** Every OpenInbox route (intake and the Mail page account type) is 404 until OPENINBOX_ENABLED=true. */
@Injectable()
export class OpenInboxEnabledGuard implements CanActivate {
  constructor(private readonly config: ConfigService) {}
  canActivate(): boolean {
    if (!this.config.get<boolean>('openinbox.enabled')) throw new NotFoundException();
    return true;
  }
}

// OpenInbox calls this when mail arrives (Admin > Mail flow > Webhooks, type JSON). Its body is ignored: the
// token in the path, compared in constant time with the stored hash, only starts a sync that reads the mail
// through the Inbox API. The answer is the same 202 whether or not new mail is found.
@ApiTags('mail-intake')
@UseGuards(OpenInboxEnabledGuard)
@Controller('mail-intake/openinbox')
export class MailIntakeWebhookController {
  constructor(private readonly intake: MailIntakeService) {}

  @Public()
  @ApiExcludeEndpoint()
  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  @Post(':companyId/:token')
  @HttpCode(202)
  async webhook(@Param('companyId') companyId: string, @Param('token') token: string) {
    if (!(await this.intake.acceptWebhook(companyId, token))) throw new NotFoundException();
    return ok({ received: true });
  }
}

// Super admin only (exact role, no bypass), like Workforce: the connection holds a key that reads the
// company's intake mailboxes, and the addresses decide where outside mail is filed.
@ApiTags('mail-intake')
@ApiBearerAuth()
@UseGuards(OpenInboxEnabledGuard)
@RequireExactRoles('super_admin')
@Controller('mail-intake')
export class MailIntakeController {
  constructor(private readonly intake: MailIntakeService) {}

  private who(user: AuthenticatedUser) {
    if (user.pendingApproval) throw new ForbiddenException('Your account is awaiting approval.');
    return { companyId: user.companyId, userId: user.id };
  }

  @Get('status')
  status() { return ok({ enabled: true }); }

  @Get('connection')
  async connection(@CurrentUser() user: AuthenticatedUser) {
    return ok(await this.intake.getConnection(this.who(user).companyId));
  }

  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Put('connection')
  async connect(@CurrentUser() user: AuthenticatedUser, @Body() dto: ConnectOpenInboxDto) {
    const { companyId, userId } = this.who(user);
    return ok(await this.intake.connect(companyId, userId, dto));
  }

  @Delete('connection')
  async disconnect(@CurrentUser() user: AuthenticatedUser) {
    if (!(await this.intake.disconnect(this.who(user).companyId))) throw new NotFoundException('OpenInbox is not connected.');
    return ok({ disconnected: true });
  }

  @Throttle({ default: { limit: 6, ttl: 60_000 } })
  @Post('sync')
  async sync(@CurrentUser() user: AuthenticatedUser) {
    return ok(await this.intake.sync(this.who(user).companyId));
  }

  @Get('addresses')
  async addresses(@CurrentUser() user: AuthenticatedUser) {
    return ok(await this.intake.listAddresses(this.who(user).companyId));
  }

  @Post('addresses')
  async addAddress(@CurrentUser() user: AuthenticatedUser, @Body() dto: CreateIntakeAddressDto) {
    const { companyId, userId } = this.who(user);
    return ok({ id: await this.intake.addAddress(companyId, userId, dto) });
  }

  @Patch('addresses/:id')
  async setActive(@CurrentUser() user: AuthenticatedUser, @Param('id') id: string, @Body() dto: SetIntakeAddressActiveDto) {
    if (!(await this.intake.setAddressActive(this.who(user).companyId, id, dto.isActive))) throw new NotFoundException('Address not found.');
    return ok({ updated: true });
  }

  @Delete('addresses/:id')
  async removeAddress(@CurrentUser() user: AuthenticatedUser, @Param('id') id: string) {
    if (!(await this.intake.deleteAddress(this.who(user).companyId, id))) throw new NotFoundException('Address not found.');
    return ok({ deleted: true });
  }

  @Get('items')
  async items(@CurrentUser() user: AuthenticatedUser, @Query() q: ListIntakeItemsQueryDto) {
    const items = await this.intake.listItems(this.who(user).companyId, q.status);
    // The register form's starting values, from each pending file's name.
    return ok(items.map((i) => ({ ...i, suggestions: i.status === 'pending_review' ? this.intake.suggestions(i) : undefined })));
  }

  @Post('items/:id/files/:index/register')
  async register(@CurrentUser() user: AuthenticatedUser, @Param('id') id: string, @Param('index', ParseIntPipe) index: number, @Body() dto: RegisterIntakeFileDto) {
    const { companyId, userId } = this.who(user);
    return ok(await this.intake.registerFile(companyId, userId, id, index, dto));
  }

  @Post('items/:id/files/:index/dismiss')
  async dismiss(@CurrentUser() user: AuthenticatedUser, @Param('id') id: string, @Param('index', ParseIntPipe) index: number) {
    return ok(await this.intake.dismissFile(this.who(user).companyId, id, index));
  }
}
