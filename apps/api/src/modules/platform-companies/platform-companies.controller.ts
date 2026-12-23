import { Body, Controller, Get, Param, ParseUUIDPipe, Post, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { AuthenticatedUser } from '@engineeringos/types';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { PlatformOwnerGuard, PlatformOwnerOnly } from '../../common/platform-owner/platform-owner.guard';
import { ok } from '../../common/http/ok-response';
import { PlatformCompaniesService } from './platform-companies.service';
import { CreatePlatformCompanyDto } from './dto/create-platform-company.dto';

// Platform Owner only; everyone else gets a 404 so the area is not revealed.
@ApiTags('platform-companies')
@ApiBearerAuth()
@UseGuards(PlatformOwnerGuard)
@PlatformOwnerOnly('hidden')
@Controller('platform/companies')
export class PlatformCompaniesController {
  constructor(private readonly companies: PlatformCompaniesService) {}

  @Get()
  @ApiOperation({ summary: 'Every company: plan, renewal, people and project counts, switched on or off' })
  async list() { return ok(await this.companies.list()); }

  @Post()
  @ApiOperation({ summary: "Create a company with its unique code and an invitation for its first super admin" })
  async create(@Body() dto: CreatePlatformCompanyDto) { return ok(await this.companies.create(dto)); }

  @Post(':id/suspend')
  @ApiOperation({ summary: 'Switch a company off; its people are signed out of every request at once. Nothing is deleted.' })
  async suspend(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() u: AuthenticatedUser) { return ok(await this.companies.setActive(id, false, u.companyId)); }

  @Post(':id/reactivate')
  @ApiOperation({ summary: 'Switch a company back on' })
  async reactivate(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() u: AuthenticatedUser) { return ok(await this.companies.setActive(id, true, u.companyId)); }

  @Post(':id/signup-code/regenerate')
  @ApiOperation({ summary: "Replace the company's code; the old one stops working" })
  async regenerateCode(@Param('id', ParseUUIDPipe) id: string) { return ok(await this.companies.regenerateCode(id)); }

  @Post(':id/reinvite-super-admin')
  @ApiOperation({ summary: "Send the first super admin a fresh invitation while theirs is still waiting" })
  async reinvite(@Param('id', ParseUUIDPipe) id: string) { return ok(await this.companies.reinviteSuperAdmin(id)); }
}
