import { Body, Controller, Delete, Get, HttpCode, HttpStatus, Param, ParseUUIDPipe, Put, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { AuthenticatedUser } from '@engineeringos/types';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { RequireCategoryAction } from '../../common/decorators/require-category-action.decorator';
import { RequireFeature } from '../../common/decorators/require-feature.decorator';
import { ok } from '../../common/http/ok-response';
import { RealityService } from './reality.service';
import { SavePoseDto, SaveRegistrationDto } from './dto/reality.dto';
import { PlatformOwnerGuard, RealityCapture } from '../../common/platform-owner/platform-owner.guard';

@ApiTags('reality')
@ApiBearerAuth()
@RequireFeature('bim')
@RealityCapture()
@UseGuards(PlatformOwnerGuard)
@Controller('projects/:projectId/reality')
export class RealityController {
  constructor(private readonly svc: RealityService) {}

  @Get('alignment')
  @ApiOperation({ summary: 'Plan registrations and panorama headings of one model' })
  async alignment(@CurrentUser() u: AuthenticatedUser, @Param('projectId') pid: string, @Query('modelId', ParseUUIDPipe) modelId: string) {
    return ok(await this.svc.getAlignment(u.companyId, pid, modelId));
  }

  @Put('registrations')
  @RequireCategoryAction('bim', 'edit', 'manage_project_records')
  @ApiOperation({ summary: 'Register a floor-plan page to a model from matching points' })
  async saveRegistration(@CurrentUser() u: AuthenticatedUser, @Param('projectId') pid: string, @Body() dto: SaveRegistrationDto) {
    return ok(await this.svc.saveRegistration(u.companyId, pid, u.id, dto));
  }

  @Delete('registrations/:id')
  @RequireCategoryAction('bim', 'edit', 'manage_project_records')
  @HttpCode(HttpStatus.OK)
  async deleteRegistration(@CurrentUser() u: AuthenticatedUser, @Param('projectId') pid: string, @Param('id', ParseUUIDPipe) id: string) {
    return ok(await this.svc.deleteRegistration(u.companyId, pid, id));
  }

  @Put('captures/:captureId/pose')
  @RequireCategoryAction('bim', 'edit', 'manage_project_records')
  @ApiOperation({ summary: 'Align a 360° photo\'s direction with the model' })
  async savePose(@CurrentUser() u: AuthenticatedUser, @Param('projectId') pid: string, @Param('captureId', ParseUUIDPipe) captureId: string, @Body() dto: SavePoseDto) {
    return ok(await this.svc.savePose(u.companyId, pid, captureId, dto));
  }

  @Get('issue-links')
  @ApiOperation({ summary: 'Issues that point to an element, a camera location or a capture' })
  async issueLinks(@CurrentUser() u: AuthenticatedUser, @Param('projectId') pid: string) {
    return ok(await this.svc.getIssueLinks(u.companyId, pid));
  }
}
