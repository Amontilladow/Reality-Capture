import { Controller, Get, Post, Patch, Delete, Body, Param } from '@nestjs/common';
import { ApiTags, ApiBearerAuth, ApiOperation } from '@nestjs/swagger';
import { WebhooksService } from './webhooks.service';
import { CreateWebhookEndpointDto } from './dto/create-webhook-endpoint.dto';
import { SetWebhookActiveDto } from './dto/set-webhook-active.dto';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import type { AuthenticatedUser } from '@engineeringos/types';
import { ok } from '../../common/http/ok-response';

@ApiTags('webhooks')
@ApiBearerAuth()
@Controller('webhooks')
@Roles('super_admin')
export class WebhooksController {
  constructor(private readonly svc: WebhooksService) {}

  @Post()
  @ApiOperation({ summary: 'Register a new outbound webhook endpoint. The signing secret is returned once, never again.' })
  async create(@CurrentUser() u: AuthenticatedUser, @Body() dto: CreateWebhookEndpointDto) {
    return ok(await this.svc.create(u.companyId, u.id, dto));
  }

  @Get()
  @ApiOperation({ summary: 'List this company\'s webhook endpoints (never returns the signing secret)' })
  async list(@CurrentUser() u: AuthenticatedUser) {
    return ok(await this.svc.list(u.companyId));
  }

  @Post(':endpointId/rotate-secret')
  @ApiOperation({ summary: 'Rotate a webhook endpoint\'s signing secret. The new secret is returned once, never again.' })
  async rotate(@CurrentUser() u: AuthenticatedUser, @Param('endpointId') endpointId: string) {
    return ok(await this.svc.rotate(u.companyId, endpointId));
  }

  @Patch(':endpointId')
  @ApiOperation({ summary: 'Enable or disable a webhook endpoint without deleting it' })
  async setActive(@CurrentUser() u: AuthenticatedUser, @Param('endpointId') endpointId: string, @Body() dto: SetWebhookActiveDto) {
    return ok(await this.svc.setActive(u.companyId, endpointId, dto.isActive));
  }

  @Delete(':endpointId')
  @ApiOperation({ summary: 'Delete a webhook endpoint' })
  async delete(@CurrentUser() u: AuthenticatedUser, @Param('endpointId') endpointId: string) {
    return ok(await this.svc.delete(u.companyId, endpointId));
  }

  @Get(':endpointId/deliveries')
  @ApiOperation({ summary: 'List recent delivery attempts for a webhook endpoint' })
  async listDeliveries(@CurrentUser() u: AuthenticatedUser, @Param('endpointId') endpointId: string) {
    return ok(await this.svc.listDeliveries(u.companyId, endpointId));
  }
}
