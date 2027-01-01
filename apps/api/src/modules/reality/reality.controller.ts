import { Body, Controller, Delete, Get, HttpCode, HttpStatus, Param, ParseUUIDPipe, Post, Put, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { AuthenticatedUser } from '@engineeringos/types';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { RequireCategoryAction } from '../../common/decorators/require-category-action.decorator';
import { RequireFeature } from '../../common/decorators/require-feature.decorator';
import { ok } from '../../common/http/ok-response';
import { RealityService } from './reality.service';
import { CreateCameraPointDto, SavePlacementDto, SavePlanHeadingDto, SavePoseDto, SaveRegistrationDto, SaveSurveyControlDto } from './dto/reality.dto';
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

  @Put('locations/:locationId/placement')
  @RequireCategoryAction('bim', 'edit', 'manage_project_records')
  @ApiOperation({ summary: 'Camera height, model position and survey coordinates of a camera point' })
  async savePlacement(@CurrentUser() u: AuthenticatedUser, @Param('projectId') pid: string, @Param('locationId', ParseUUIDPipe) locationId: string, @Body() dto: SavePlacementDto) {
    return ok(await this.svc.savePlacement(u.companyId, pid, locationId, dto));
  }

  @Post('locations')
  @RequireCategoryAction('bim', 'edit', 'manage_project_records')
  @ApiOperation({ summary: 'Create a camera point directly in the model' })
  async createCameraPoint(@CurrentUser() u: AuthenticatedUser, @Param('projectId') pid: string, @Body() dto: CreateCameraPointDto) {
    return ok(await this.svc.createCameraPoint(u.companyId, pid, dto));
  }

  @Put('captures/:captureId/plan-heading')
  @RequireCategoryAction('bim', 'edit', 'manage_project_records')
  @ApiOperation({ summary: 'Viewing direction of a 360° photo on the floor plan' })
  async savePlanHeading(@CurrentUser() u: AuthenticatedUser, @Param('projectId') pid: string, @Param('captureId', ParseUUIDPipe) captureId: string, @Body() dto: SavePlanHeadingDto) {
    return ok(await this.svc.savePlanHeading(u.companyId, pid, captureId, dto.headingDeg));
  }

  @Put('survey-control')
  @RequireCategoryAction('bim', 'edit', 'manage_project_records')
  @ApiOperation({ summary: 'Tie survey coordinates to a model' })
  async saveSurveyControl(@CurrentUser() u: AuthenticatedUser, @Param('projectId') pid: string, @Body() dto: SaveSurveyControlDto) {
    return ok(await this.svc.saveSurveyControl(u.companyId, pid, u.id, dto));
  }

  @Delete('survey-control')
  @RequireCategoryAction('bim', 'edit', 'manage_project_records')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Remove the survey control of a model' })
  async deleteSurveyControl(@CurrentUser() u: AuthenticatedUser, @Param('projectId') pid: string, @Query('modelId', ParseUUIDPipe) modelId: string) {
    return ok(await this.svc.deleteSurveyControl(u.companyId, pid, modelId));
  }

  @Get('issue-links')
  @ApiOperation({ summary: 'Issues that point to an element, a camera location or a capture' })
  async issueLinks(@CurrentUser() u: AuthenticatedUser, @Param('projectId') pid: string) {
    return ok(await this.svc.getIssueLinks(u.companyId, pid));
  }
}
