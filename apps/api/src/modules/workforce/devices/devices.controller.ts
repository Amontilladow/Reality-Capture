import { Body, Controller, Delete, Get, Param, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { DevicesService } from './devices.service';
import { WorkforceAgentService } from '../agent/workforce-agent.service';
import { CreateWorkforceEnrollmentCodeDto } from '../agent/dto/agent.dto';
import { EnrollDeviceDto } from './dto/enroll-device.dto';
import { HeartbeatDeviceDto } from './dto/heartbeat-device.dto';
import { CurrentUser } from '../../../common/decorators/current-user.decorator';
import { RequireFeature } from '../../../common/decorators/require-feature.decorator';
import type { AuthenticatedUser } from '@engineeringos/types';
import { ok } from '../../../common/http/ok-response';
import { WorkforceSuperAdminOnly } from '../workforce-access.decorator';

@ApiTags('workforce')
@ApiBearerAuth()
@RequireFeature('workforce')
@WorkforceSuperAdminOnly()
@Controller('workforce/devices')
export class DevicesController {
  constructor(private readonly svc: DevicesService, private readonly agents: WorkforceAgentService) {}

  @Post('enrollment-codes')
  @ApiOperation({ summary: 'Create a single-use code that enrolls one Windows PC for one employee (Workforce Agent installer)' })
  async createEnrollmentCode(@CurrentUser() u: AuthenticatedUser, @Body() dto: CreateWorkforceEnrollmentCodeDto) {
    return ok(await this.agents.createEnrollmentCode(u.companyId, u.id, dto.userId));
  }

  @Post()
  @ApiOperation({ summary: 'Self-enroll a device for the current user' })
  async enroll(@CurrentUser() u: AuthenticatedUser, @Body() dto: EnrollDeviceDto) {
    return ok(await this.svc.enroll(u.companyId, u.id, dto));
  }

  @Get()
  @ApiOperation({ summary: 'List devices (own devices, or all company devices for company_admin+)' })
  async list(@CurrentUser() u: AuthenticatedUser) {
    return ok(await this.svc.list(u.companyId, u.id, u.companyRole));
  }

  @Post(':deviceId/heartbeat')
  @ApiOperation({ summary: 'Record a device heartbeat' })
  async heartbeat(@CurrentUser() u: AuthenticatedUser, @Param('deviceId') deviceId: string, @Body() dto: HeartbeatDeviceDto) {
    return ok(await this.svc.heartbeat(u.companyId, u.id, u.companyRole, deviceId, dto));
  }

  @Delete(':deviceId')
  @ApiOperation({ summary: 'Revoke a device' })
  async revoke(@CurrentUser() u: AuthenticatedUser, @Param('deviceId') deviceId: string) {
    return ok(await this.svc.revoke(u.companyId, u.id, u.companyRole, deviceId));
  }
}
