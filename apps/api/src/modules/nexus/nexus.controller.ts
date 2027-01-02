import { applyDecorators, Body, Controller, Delete, Get, Param, ParseUUIDPipe, Post, Put, Query, StreamableFile, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { QUANTITY_EDITOR_ROLES, type AuthenticatedUser } from '@engineeringos/types';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { AlsoAllowCompanyRoles, RequireProjectPermission } from '../../common/decorators/require-project-permission.decorator';
import { MainContractorOnlyGuard } from '../../common/guards/main-contractor-only.guard';
import { ok } from '../../common/http/ok-response';
import { assertProjectInCompany } from '../../database/assert-project-in-company';
import { DatabaseService } from '../../database/database.service';
import { NexusFilesService } from './nexus-files.service';
import { NexusPlanningService } from './nexus-planning.service';
import { NexusBimService } from './nexus-bim.service';
import { NexusQsService } from './nexus-qs.service';
import { NexusStageService } from './nexus-stage.service';
import { NexusBuildingService } from './nexus-building.service';
import {
  NexusAdjustmentDto, NexusElementQueryDto, NexusExecutedDto, NexusImportBoqDto, NexusImportScheduleDto, NexusLinkActivityDto,
  NexusLinkBoqDto, NexusMarkStageDto, NexusModelRefDto, NexusProgressDto, NexusStageSharesDto, NexusDisciplineDto, NexusBuildingDto, NexusCopyLinksDto, NexusReviewDto, NexusRuleDto, NexusSeriesDto, NexusUploadUrlDto,
} from './dto/nexus.dto';

type U = AuthenticatedUser;
const Uuid = (name: string) => Param(name, ParseUUIDPipe);
// Every change needs this; so does every read that shows rates or values (commercially sensitive).
const Manage = () => RequireProjectPermission('manage_project_records');
// Entering quantities and reading what they need: quantity surveyors too. Approvals stay on Manage.
const Quantities = () => applyDecorators(Manage(), AlsoAllowCompanyRoles(QUANTITY_EDITOR_ROLES));

@ApiTags('nexus')
@ApiBearerAuth()
@UseGuards(MainContractorOnlyGuard)
@Controller('projects/:projectId/nexus')
export class NexusController {
  constructor(
    private readonly db: DatabaseService,
    private readonly files: NexusFilesService,
    private readonly planning: NexusPlanningService,
    private readonly bim: NexusBimService,
    private readonly qs: NexusQsService,
    private readonly stages: NexusStageService,
    private readonly buildings: NexusBuildingService,
  ) {}

  @Post('upload-url') @Quantities()
  async uploadUrl(@CurrentUser() u: U, @Uuid('projectId') pid: string, @Body() dto: NexusUploadUrlDto) {
    await assertProjectInCompany(this.db, u.companyId, pid);
    return ok(await this.files.uploadUrl(u.companyId, pid, dto.fileName));
  }

  @Get('overview')
  async overview(@CurrentUser() u: U, @Uuid('projectId') pid: string) { return ok(await this.planning.overview(u.companyId, pid)); }

  // ── Planning ──
  @Get('schedules')
  async schedules(@CurrentUser() u: U, @Uuid('projectId') pid: string) { return ok(await this.planning.listRevisions(u.companyId, pid)); }

  @Post('schedules') @Manage() @Throttle({ default: { limit: 10, ttl: 60_000 } })
  async importSchedule(@CurrentUser() u: U, @Uuid('projectId') pid: string, @Body() dto: NexusImportScheduleDto) {
    return ok(await this.planning.importSchedule(u.companyId, pid, u.id, dto));
  }

  @Get('schedules/compare')
  async compare(@CurrentUser() u: U, @Uuid('projectId') pid: string, @Query('from', ParseUUIDPipe) from: string, @Query('to', ParseUUIDPipe) to: string) {
    return ok(await this.planning.compare(u.companyId, pid, from, to));
  }

  @Get('schedules/:revisionId')
  async schedule(@CurrentUser() u: U, @Uuid('projectId') pid: string, @Uuid('revisionId') id: string) {
    return ok(await this.planning.getSchedule(u.companyId, pid, id));
  }

  @Post('schedules/:revisionId/baseline') @Manage()
  async baseline(@CurrentUser() u: U, @Uuid('projectId') pid: string, @Uuid('revisionId') id: string) {
    return ok(await this.planning.approveBaseline(u.companyId, pid, id, u.id));
  }

  @Post('progress') @Manage()
  async progress(@CurrentUser() u: U, @Uuid('projectId') pid: string, @Body() dto: NexusProgressDto) {
    return ok(await this.planning.addProgress(u.companyId, pid, u.id, dto));
  }

  // ── BIM and 4D ──
  @Get('models')
  async models(@CurrentUser() u: U, @Uuid('projectId') pid: string) { return ok(await this.bim.listModels(u.companyId, pid)); }

  @Get('models/compare')
  async compareModels(@CurrentUser() u: U, @Uuid('projectId') pid: string, @Query('from', ParseUUIDPipe) from: string, @Query('to', ParseUUIDPipe) to: string) {
    return ok(await this.bim.compareModels(u.companyId, pid, from, to));
  }

  @Put('models/:modelId/series') @Manage()
  async series(@CurrentUser() u: U, @Uuid('projectId') pid: string, @Uuid('modelId') id: string, @Body() dto: NexusSeriesDto) {
    return ok(await this.bim.setSeries(u.companyId, pid, u.id, id, dto.previousModelId));
  }

  @Get('models/:modelId/elements')
  async elements(@CurrentUser() u: U, @Uuid('projectId') pid: string, @Uuid('modelId') id: string, @Query() q: NexusElementQueryDto) {
    return ok(await this.bim.elements(u.companyId, pid, id, q));
  }

  @Get('models/:modelId/guids')
  async guids(@CurrentUser() u: U, @Uuid('projectId') pid: string, @Uuid('modelId') id: string, @Query() q: NexusElementQueryDto) {
    return ok(await this.bim.matchingGuids(u.companyId, pid, id, q));
  }

  @Get('models/:modelId/elements/:guid')
  async element(@CurrentUser() u: U, @Uuid('projectId') pid: string, @Uuid('modelId') id: string, @Param('guid') guid: string) {
    return ok(await this.bim.element(u.companyId, pid, id, guid));
  }

  @Get('simulation/:seriesId')
  async simulation(@CurrentUser() u: U, @Uuid('projectId') pid: string, @Uuid('seriesId') id: string) {
    return ok(await this.planning.simulation(u.companyId, pid, id));
  }

  @Post('links/boq') @Quantities()
  async linkBoq(@CurrentUser() u: U, @Uuid('projectId') pid: string, @Body() dto: NexusLinkBoqDto) {
    return ok(await this.bim.linkBoq(u.companyId, pid, u.id, dto));
  }

  @Delete('links/boq/:linkId') @Quantities()
  async unlinkBoq(@CurrentUser() u: U, @Uuid('projectId') pid: string, @Uuid('linkId') id: string) {
    return ok(await this.bim.unlink(u.companyId, pid, u.id, 'boq', id));
  }

  @Post('links/activity') @Manage()
  async linkActivity(@CurrentUser() u: U, @Uuid('projectId') pid: string, @Body() dto: NexusLinkActivityDto) {
    return ok(await this.bim.linkActivity(u.companyId, pid, u.id, dto));
  }

  @Delete('links/activity/:linkId') @Manage()
  async unlinkActivity(@CurrentUser() u: U, @Uuid('projectId') pid: string, @Uuid('linkId') id: string) {
    return ok(await this.bim.unlink(u.companyId, pid, u.id, 'activity', id));
  }

  // ── Buildings ──
  @Get('buildings/progress')
  async buildingProgress(@CurrentUser() u: U, @Uuid('projectId') pid: string) { return ok(await this.buildings.progress(u.companyId, pid)); }

  @Put('models/:modelId/building') @Manage()
  async setBuilding(@CurrentUser() u: U, @Uuid('projectId') pid: string, @Uuid('modelId') id: string, @Body() dto: NexusBuildingDto) {
    return ok(await this.buildings.setBuilding(u.companyId, pid, id, dto.buildingId ?? null));
  }

  @Post('models/:modelId/copy-links') @Manage()
  async copyLinks(@CurrentUser() u: U, @Uuid('projectId') pid: string, @Uuid('modelId') id: string, @Body() dto: NexusCopyLinksDto) {
    return ok(await this.buildings.copyLinks(u.companyId, pid, u.id, id, dto));
  }

  // ── Stage marks on the model ──
  @Get('models/:modelId/stages')
  async stageMarks(@CurrentUser() u: U, @Uuid('projectId') pid: string, @Uuid('modelId') id: string) { return ok(await this.stages.list(u.companyId, pid, id)); }

  @Get('models/:modelId/stage-groups')
  async elementGroups(@CurrentUser() u: U, @Uuid('projectId') pid: string, @Uuid('modelId') id: string) { return ok(await this.stages.elementGroups(u.companyId, pid, id)); }

  @Put('models/:modelId/discipline') @Manage()
  async setDiscipline(@CurrentUser() u: U, @Uuid('projectId') pid: string, @Uuid('modelId') id: string, @Body() dto: NexusDisciplineDto) {
    return ok(await this.stages.setDiscipline(u.companyId, pid, u.id, id, dto.discipline));
  }

  @Post('stages') @Manage()
  async markStage(@CurrentUser() u: U, @Uuid('projectId') pid: string, @Body() dto: NexusMarkStageDto) {
    return ok(await this.stages.mark(u.companyId, pid, u.id, dto));
  }

  @Post('stages/verify') @Manage()
  async verifyStages(@CurrentUser() u: U, @Uuid('projectId') pid: string, @Body() dto: NexusModelRefDto) {
    return ok(await this.stages.verify(u, pid, dto.modelId));
  }

  @Get('stage-shares')
  async shares(@CurrentUser() u: U, @Uuid('projectId') pid: string) { return ok(await this.stages.getGroups(u.companyId, pid)); }

  @Put('stage-shares') @Manage()
  async setShares(@CurrentUser() u: U, @Uuid('projectId') pid: string, @Body() dto: NexusStageSharesDto) {
    return ok(await this.stages.setGroup(u.companyId, pid, u.id, dto.group, dto.stages));
  }

  // ── BOQ, QS and cost ──
  @Get('boq') @Quantities()
  async boqRevisions(@CurrentUser() u: U, @Uuid('projectId') pid: string) { return ok(await this.qs.listBoqRevisions(u.companyId, pid)); }

  @Post('boq') @Quantities() @Throttle({ default: { limit: 10, ttl: 60_000 } })
  async importBoq(@CurrentUser() u: U, @Uuid('projectId') pid: string, @Body() dto: NexusImportBoqDto) {
    return ok(await this.qs.importBoq(u.companyId, pid, u.id, dto));
  }

  @Post('boq/:revisionId/approve') @Manage()
  async approveBoq(@CurrentUser() u: U, @Uuid('projectId') pid: string, @Uuid('revisionId') id: string) {
    return ok(await this.qs.approveBoq(u.companyId, pid, id, u.id));
  }

  @Get('cost') @Quantities()
  async cost(@CurrentUser() u: U, @Uuid('projectId') pid: string) { return ok(await this.qs.costSummary(u.companyId, pid)); }

  @Get('cost/export') @Quantities()
  async export(@CurrentUser() u: U, @Uuid('projectId') pid: string) {
    return new StreamableFile(await this.qs.exportMeasurement(u.companyId, pid), {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', disposition: 'attachment; filename="nexus-measurement.xlsx"',
    });
  }

  @Get('items/elements') @Quantities()
  async itemElements(@CurrentUser() u: U, @Uuid('projectId') pid: string, @Query('itemNo') itemNo: string) {
    return ok(await this.qs.itemElements(u.companyId, pid, String(itemNo ?? '')));
  }

  @Put('rules') @Quantities()
  async rule(@CurrentUser() u: U, @Uuid('projectId') pid: string, @Body() dto: NexusRuleDto) {
    return ok(await this.qs.setRule(u.companyId, pid, u.id, dto));
  }

  @Get('adjustments') @Quantities()
  async adjustments(@CurrentUser() u: U, @Uuid('projectId') pid: string) { return ok(await this.qs.listAdjustments(u.companyId, pid)); }

  @Post('adjustments') @Quantities()
  async addAdjustment(@CurrentUser() u: U, @Uuid('projectId') pid: string, @Body() dto: NexusAdjustmentDto) {
    return ok(await this.qs.addAdjustment(u.companyId, pid, u.id, dto));
  }

  @Post('adjustments/:id/review') @Manage()
  async reviewAdjustment(@CurrentUser() u: U, @Uuid('projectId') pid: string, @Uuid('id') id: string, @Body() dto: NexusReviewDto) {
    return ok(await this.qs.review(u, pid, 'adjustment', id, dto.approve, dto.note));
  }

  @Get('executed') @Quantities()
  async executed(@CurrentUser() u: U, @Uuid('projectId') pid: string) { return ok(await this.qs.listExecuted(u.companyId, pid)); }

  @Post('executed') @Quantities()
  async addExecuted(@CurrentUser() u: U, @Uuid('projectId') pid: string, @Body() dto: NexusExecutedDto) {
    return ok(await this.qs.addExecuted(u.companyId, pid, u.id, dto));
  }

  @Post('executed/:id/review') @Manage()
  async reviewExecuted(@CurrentUser() u: U, @Uuid('projectId') pid: string, @Uuid('id') id: string, @Body() dto: NexusReviewDto) {
    return ok(await this.qs.review(u, pid, 'executed', id, dto.approve, dto.note));
  }
}
