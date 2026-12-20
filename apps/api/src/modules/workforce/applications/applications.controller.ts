import { Body, Controller, Delete, Get, Param, Patch, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { ApplicationsService } from './applications.service';
import { CreateApplicationDto } from './dto/create-application.dto';
import { UpdateApplicationDto } from './dto/update-application.dto';
import { CurrentUser } from '../../../common/decorators/current-user.decorator';
import { RequireFeature } from '../../../common/decorators/require-feature.decorator';
import { Roles } from '../../../common/decorators/roles.decorator';
import type { AuthenticatedUser } from '@engineeringos/types';
import { ok } from '../../../common/http/ok-response';
import { WorkforceSuperAdminOnly } from '../workforce-access.decorator';

@ApiTags('workforce')
@ApiBearerAuth()
@RequireFeature('workforce')
@WorkforceSuperAdminOnly()
@Controller('workforce/applications')
export class ApplicationsController {
  constructor(private readonly svc: ApplicationsService) {}

  @Get()
  @ApiOperation({ summary: 'List the company application registry' })
  async list(@CurrentUser() u: AuthenticatedUser) {
    return ok(await this.svc.list(u.companyId));
  }

  @Post()
  @Roles('company_admin')
  @ApiOperation({ summary: 'Create an application registry entry' })
  async create(@CurrentUser() u: AuthenticatedUser, @Body() dto: CreateApplicationDto) {
    return ok(await this.svc.create(u.companyId, u.id, dto));
  }

  @Patch(':id')
  @Roles('company_admin')
  @ApiOperation({ summary: 'Update an application registry entry' })
  async update(@CurrentUser() u: AuthenticatedUser, @Param('id') id: string, @Body() dto: UpdateApplicationDto) {
    return ok(await this.svc.update(u.companyId, id, dto));
  }

  @Delete(':id')
  @Roles('company_admin')
  @ApiOperation({ summary: 'Deactivate an application registry entry' })
  async deactivate(@CurrentUser() u: AuthenticatedUser, @Param('id') id: string) {
    return ok(await this.svc.deactivate(u.companyId, id));
  }
}
