import {
  Body, Controller, Delete, Get, Header, HttpCode, HttpStatus, Logger, Param, ParseUUIDPipe, Patch, Post, UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { AuthenticatedUser } from '@engineeringos/types';
import { Public } from '../../common/decorators/public.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { PlatformOwnerGuard, PlatformOwnerOnly } from '../../common/platform-owner/platform-owner.guard';
import { ok } from '../../common/http/ok-response';
import { StatusService } from './status.service';
import { DemoRequestsService } from './demo-requests.service';
import { AddIncidentUpdateDto, CreateIncidentDto, EditIncidentDto } from './dto/incident.dto';
import { DemoRequestDto, UpdateDemoRequestDto } from './dto/demo-request.dto';

/** Same as the contact form: a person needs at least this long to fill the form in. */
export const MIN_DEMO_FILL_MS = 3000;

// Public status page data (www.m4os.com/status). Nothing private: component states, daily uptime and the incident
// notices the Platform Owner publishes. Cached for 30 seconds in the service and by browsers.
@ApiTags('status')
@Controller('status')
export class StatusController {
  constructor(private readonly status: StatusService) {}

  @Public()
  @Get()
  @Header('Cache-Control', 'public, max-age=30')
  @ApiOperation({ summary: 'Live status of every M4OS component, 90-day daily uptime and incidents' })
  async summary() {
    return ok(await this.status.summary());
  }
}

// The public "Book a demo" form (www.m4os.com/demo). Stored in M4OS and announced to the Platform Owner in the app.
// No email is sent. Same spam controls as the contact form: a hidden trap field, a minimum fill time and a tight
// per-IP limit; a bot gets the same 204 as a person, and nothing is stored for it.
@ApiTags('demo-requests')
@Controller('demo-requests')
export class DemoRequestsController {
  private readonly logger = new Logger(DemoRequestsController.name);

  constructor(private readonly demos: DemoRequestsService) {}

  @Public()
  @Post()
  @HttpCode(HttpStatus.NO_CONTENT)
  @Throttle({ default: { limit: 5, ttl: 600_000 } })
  @ApiOperation({ summary: 'Request a demo of M4OS' })
  async submit(@Body() dto: DemoRequestDto): Promise<void> {
    if (dto.website || dto.elapsedMs < MIN_DEMO_FILL_MS) {
      this.logger.warn(JSON.stringify({ type: 'demo_request_dropped', reason: dto.website ? 'trap' : 'too_fast' }));
      return;
    }
    await this.demos.create(dto);
  }
}

// Platform Owner only; everyone else gets a 404 so the area is not revealed.
@ApiTags('platform-website')
@ApiBearerAuth()
@UseGuards(PlatformOwnerGuard)
@PlatformOwnerOnly('hidden')
@Controller('platform/website')
export class WebsiteAdminController {
  constructor(private readonly status: StatusService, private readonly demos: DemoRequestsService) {}

  @Get('demo-requests')
  @ApiOperation({ summary: 'Demo requests sent from the website, newest first' })
  async listDemoRequests() {
    return ok(await this.demos.list());
  }

  @Patch('demo-requests/:id')
  @ApiOperation({ summary: 'Set a demo request\'s status or notes' })
  async updateDemoRequest(@Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateDemoRequestDto, @CurrentUser() u: AuthenticatedUser) {
    return ok(await this.demos.update(id, dto, u.id));
  }

  @Get('incidents')
  @ApiOperation({ summary: 'Every status-page incident and maintenance notice, newest first' })
  async listIncidents() {
    return ok(await this.status.listIncidents());
  }

  @Post('incidents')
  @ApiOperation({ summary: 'Publish an incident or a maintenance notice on the status page' })
  async createIncident(@Body() dto: CreateIncidentDto, @CurrentUser() u: AuthenticatedUser) {
    return ok(await this.status.createIncident(dto, u.id));
  }

  @Post('incidents/:id/updates')
  @ApiOperation({ summary: 'Post an update on an incident (resolved or completed closes it)' })
  async addUpdate(@Param('id', ParseUUIDPipe) id: string, @Body() dto: AddIncidentUpdateDto, @CurrentUser() u: AuthenticatedUser) {
    return ok(await this.status.addUpdate(id, dto, u.id));
  }

  @Patch('incidents/:id')
  @ApiOperation({ summary: 'Correct an incident\'s title, impact or components' })
  async editIncident(@Param('id', ParseUUIDPipe) id: string, @Body() dto: EditIncidentDto) {
    return ok(await this.status.editIncident(id, dto));
  }

  @Delete('incidents/:id')
  @ApiOperation({ summary: 'Delete an incident posted by mistake' })
  async deleteIncident(@Param('id', ParseUUIDPipe) id: string) {
    await this.status.deleteIncident(id);
    return ok({ message: 'Incident deleted.' });
  }
}
