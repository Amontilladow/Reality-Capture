import { Body, Controller, Delete, Get, Param, ParseEnumPipe, ParseUUIDPipe, Post, Put, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { AMNEX_ENTITIES, type AmnexEntity, type AuthenticatedUser } from '@engineeringos/types';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { MainContractorOnlyGuard } from '../../common/guards/main-contractor-only.guard';
import { ok } from '../../common/http/ok-response';
import { AmnexCommonService, type Ctx } from './amnex-common.service';
import { AmnexHazardsService } from './amnex-hazards.service';
import { AmnexAssessmentsService } from './amnex-assessments.service';
import { AmnexInspectionsService } from './amnex-inspections.service';
import { AmnexIncidentsService } from './amnex-incidents.service';
import { AmnexActionsService } from './amnex-actions.service';
import { AmnexSetupService } from './amnex-setup.service';
import { AmnexFilesService } from './amnex-files.service';
import {
  ActionDto, ActionQueryDto, AssessmentDto, DashboardQueryDto, FileRegisterDto, FileTargetDto, HazardDto, HazardQueryDto, IncidentDto,
  IncidentQueryDto, ManHoursDto, MatrixDto, NoteDto, SaveInspectionDto, StartInspectionDto, SubmitInspectionDto, TemplateDto,
} from './dto/amnex.dto';

type U = AuthenticatedUser;
const Uuid = (name: string) => Param(name, ParseUUIDPipe);
const Entity = () => Param('entity', new ParseEnumPipe(Object.fromEntries(AMNEX_ENTITIES.map((e) => [e, e]))));

/** Across projects: only counts, and only for projects the caller can open. */
@ApiTags('amnex')
@ApiBearerAuth()
@UseGuards(MainContractorOnlyGuard)
@Controller('amnex')
export class AmnexSummaryController {
  constructor(private readonly setup: AmnexSetupService) {}

  @Get('projects-summary')
  async summaries(@CurrentUser() u: U) { return ok(await this.setup.projectSummaries(u)); }
}

// Who may do what is decided per project in the services (amnexAccess in @engineeringos/types), because it depends on the
// caller's role on that project. ProjectAccessGuard has already refused projects the caller cannot open.
@ApiTags('amnex')
@ApiBearerAuth()
@UseGuards(MainContractorOnlyGuard)
@Controller('projects/:projectId/amnex')
export class AmnexController {
  constructor(
    private readonly common: AmnexCommonService,
    private readonly hazards: AmnexHazardsService,
    private readonly assessments: AmnexAssessmentsService,
    private readonly inspections: AmnexInspectionsService,
    private readonly incidents: AmnexIncidentsService,
    private readonly actions: AmnexActionsService,
    private readonly setup: AmnexSetupService,
    private readonly files: AmnexFilesService,
  ) {}

  private async act<T>(u: U, projectId: string, fn: (ctx: Ctx) => Promise<T>) {
    return ok(await fn(await this.common.context(u, projectId)));
  }

  // ── Command centre and setup ──
  @Get('options') options(@CurrentUser() u: U, @Uuid('projectId') p: string) { return this.act(u, p, (c) => this.setup.options(c)); }
  @Get('dashboard') dashboard(@CurrentUser() u: U, @Uuid('projectId') p: string, @Query() q: DashboardQueryDto) { return this.act(u, p, (c) => this.setup.dashboard(c, q)); }
  @Put('matrix') matrix(@CurrentUser() u: U, @Uuid('projectId') p: string, @Body() dto: MatrixDto) { return this.act(u, p, (c) => this.setup.saveMatrix(c, dto)); }
  @Get('man-hours') hours(@CurrentUser() u: U, @Uuid('projectId') p: string) { return this.act(u, p, (c) => this.setup.manHours(c)); }
  @Put('man-hours') saveHours(@CurrentUser() u: U, @Uuid('projectId') p: string, @Body() dto: ManHoursDto) { return this.act(u, p, (c) => this.setup.saveManHours(c, dto)); }

  // ── Hazards and observations ──
  @Get('hazards') listHazards(@CurrentUser() u: U, @Uuid('projectId') p: string, @Query() q: HazardQueryDto) { return this.act(u, p, (c) => this.hazards.list(c, q)); }
  @Get('hazards/:id') getHazard(@CurrentUser() u: U, @Uuid('projectId') p: string, @Uuid('id') id: string) { return this.act(u, p, (c) => this.hazards.get(c, id)); }
  @Post('hazards') createHazard(@CurrentUser() u: U, @Uuid('projectId') p: string, @Body() dto: HazardDto) { return this.act(u, p, (c) => this.hazards.create(c, dto)); }
  @Put('hazards/:id') updateHazard(@CurrentUser() u: U, @Uuid('projectId') p: string, @Uuid('id') id: string, @Body() dto: HazardDto) { return this.act(u, p, (c) => this.hazards.update(c, id, dto)); }
  @Post('hazards/:id/submit') submitHazard(@CurrentUser() u: U, @Uuid('projectId') p: string, @Uuid('id') id: string, @Body() dto: NoteDto) { return this.act(u, p, (c) => this.hazards.move(c, id, 'submit', dto.note)); }
  @Post('hazards/:id/approve') approveHazard(@CurrentUser() u: U, @Uuid('projectId') p: string, @Uuid('id') id: string, @Body() dto: NoteDto) { return this.act(u, p, (c) => this.hazards.move(c, id, 'approve', dto.note)); }
  @Post('hazards/:id/return') returnHazard(@CurrentUser() u: U, @Uuid('projectId') p: string, @Uuid('id') id: string, @Body() dto: NoteDto) { return this.act(u, p, (c) => this.hazards.move(c, id, 'return', dto.note)); }
  @Post('hazards/:id/close') closeHazard(@CurrentUser() u: U, @Uuid('projectId') p: string, @Uuid('id') id: string, @Body() dto: NoteDto) { return this.act(u, p, (c) => this.hazards.move(c, id, 'close', dto.note)); }
  @Post('hazards/:id/reopen') reopenHazard(@CurrentUser() u: U, @Uuid('projectId') p: string, @Uuid('id') id: string, @Body() dto: NoteDto) { return this.act(u, p, (c) => this.hazards.move(c, id, 'reopen', dto.note)); }

  // ── Risk assessments, JSA and JHA ──
  @Get('assessments') listAssessments(@CurrentUser() u: U, @Uuid('projectId') p: string) { return this.act(u, p, (c) => this.assessments.list(c)); }
  @Get('assessments/:id') getAssessment(@CurrentUser() u: U, @Uuid('projectId') p: string, @Uuid('id') id: string) { return this.act(u, p, (c) => this.assessments.get(c, id)); }
  @Post('assessments') createAssessment(@CurrentUser() u: U, @Uuid('projectId') p: string, @Body() dto: AssessmentDto) { return this.act(u, p, (c) => this.assessments.create(c, dto)); }
  @Put('assessments/:id') updateAssessment(@CurrentUser() u: U, @Uuid('projectId') p: string, @Uuid('id') id: string, @Body() dto: AssessmentDto) { return this.act(u, p, (c) => this.assessments.update(c, id, dto)); }
  @Post('assessments/:id/submit') submitAssessment(@CurrentUser() u: U, @Uuid('projectId') p: string, @Uuid('id') id: string) { return this.act(u, p, (c) => this.assessments.submit(c, id)); }
  @Post('assessments/:id/approve') approveAssessment(@CurrentUser() u: U, @Uuid('projectId') p: string, @Uuid('id') id: string, @Body() dto: NoteDto) { return this.act(u, p, (c) => this.assessments.decide(c, id, true, dto.note)); }
  @Post('assessments/:id/return') returnAssessment(@CurrentUser() u: U, @Uuid('projectId') p: string, @Uuid('id') id: string, @Body() dto: NoteDto) { return this.act(u, p, (c) => this.assessments.decide(c, id, false, dto.note)); }

  // ── Checklists and inspections ──
  @Get('templates') templates(@CurrentUser() u: U, @Uuid('projectId') p: string) { return this.act(u, p, (c) => this.inspections.templates(c)); }
  @Post('templates/standard') standard(@CurrentUser() u: U, @Uuid('projectId') p: string) { return this.act(u, p, (c) => this.inspections.addStandard(c)); }
  @Post('templates') createTemplate(@CurrentUser() u: U, @Uuid('projectId') p: string, @Body() dto: TemplateDto) { return this.act(u, p, (c) => this.inspections.createTemplate(c, dto)); }
  @Put('templates/:id') saveTemplate(@CurrentUser() u: U, @Uuid('projectId') p: string, @Uuid('id') id: string, @Body() dto: TemplateDto) { return this.act(u, p, (c) => this.inspections.saveTemplate(c, id, dto)); }
  @Post('templates/:id/publish') publishTemplate(@CurrentUser() u: U, @Uuid('projectId') p: string, @Uuid('id') id: string) { return this.act(u, p, (c) => this.inspections.publishTemplate(c, id)); }

  @Get('inspections') listInspections(@CurrentUser() u: U, @Uuid('projectId') p: string) { return this.act(u, p, (c) => this.inspections.list(c)); }
  @Get('inspections/:id') getInspection(@CurrentUser() u: U, @Uuid('projectId') p: string, @Uuid('id') id: string) { return this.act(u, p, (c) => this.inspections.get(c, id)); }
  @Post('inspections') startInspection(@CurrentUser() u: U, @Uuid('projectId') p: string, @Body() dto: StartInspectionDto) { return this.act(u, p, (c) => this.inspections.start(c, dto)); }
  @Put('inspections/:id') saveInspection(@CurrentUser() u: U, @Uuid('projectId') p: string, @Uuid('id') id: string, @Body() dto: SaveInspectionDto) { return this.act(u, p, (c) => this.inspections.save(c, id, dto)); }
  @Post('inspections/:id/submit') submitInspection(@CurrentUser() u: U, @Uuid('projectId') p: string, @Uuid('id') id: string, @Body() dto: SubmitInspectionDto) { return this.act(u, p, (c) => this.inspections.submit(c, id, dto.signedName)); }
  @Post('inspections/:id/approve') approveInspection(@CurrentUser() u: U, @Uuid('projectId') p: string, @Uuid('id') id: string, @Body() dto: NoteDto) { return this.act(u, p, (c) => this.inspections.review(c, id, true, dto.note)); }
  @Post('inspections/:id/return') returnInspection(@CurrentUser() u: U, @Uuid('projectId') p: string, @Uuid('id') id: string, @Body() dto: NoteDto) { return this.act(u, p, (c) => this.inspections.review(c, id, false, dto.note)); }

  // ── Incidents ──
  @Get('incidents') listIncidents(@CurrentUser() u: U, @Uuid('projectId') p: string, @Query() q: IncidentQueryDto) { return this.act(u, p, (c) => this.incidents.list(c, q)); }
  @Get('incidents/:id') getIncident(@CurrentUser() u: U, @Uuid('projectId') p: string, @Uuid('id') id: string) { return this.act(u, p, (c) => this.incidents.get(c, id)); }
  @Post('incidents') createIncident(@CurrentUser() u: U, @Uuid('projectId') p: string, @Body() dto: IncidentDto) { return this.act(u, p, (c) => this.incidents.create(c, dto)); }
  @Put('incidents/:id') updateIncident(@CurrentUser() u: U, @Uuid('projectId') p: string, @Uuid('id') id: string, @Body() dto: IncidentDto) { return this.act(u, p, (c) => this.incidents.update(c, id, dto)); }
  @Post('incidents/:id/investigate') investigate(@CurrentUser() u: U, @Uuid('projectId') p: string, @Uuid('id') id: string, @Body() dto: NoteDto) { return this.act(u, p, (c) => this.incidents.move(c, id, 'investigate', dto.note)); }
  @Post('incidents/:id/submit') submitIncident(@CurrentUser() u: U, @Uuid('projectId') p: string, @Uuid('id') id: string, @Body() dto: NoteDto) { return this.act(u, p, (c) => this.incidents.move(c, id, 'submit', dto.note)); }
  @Post('incidents/:id/approve') approveIncident(@CurrentUser() u: U, @Uuid('projectId') p: string, @Uuid('id') id: string, @Body() dto: NoteDto) { return this.act(u, p, (c) => this.incidents.move(c, id, 'approve', dto.note)); }
  @Post('incidents/:id/return') returnIncident(@CurrentUser() u: U, @Uuid('projectId') p: string, @Uuid('id') id: string, @Body() dto: NoteDto) { return this.act(u, p, (c) => this.incidents.move(c, id, 'return', dto.note)); }
  @Post('incidents/:id/close') closeIncident(@CurrentUser() u: U, @Uuid('projectId') p: string, @Uuid('id') id: string, @Body() dto: NoteDto) { return this.act(u, p, (c) => this.incidents.move(c, id, 'close', dto.note)); }
  @Post('incidents/:id/reopen') reopenIncident(@CurrentUser() u: U, @Uuid('projectId') p: string, @Uuid('id') id: string, @Body() dto: NoteDto) { return this.act(u, p, (c) => this.incidents.move(c, id, 'reopen', dto.note)); }

  // ── Corrective actions ──
  @Get('actions') listActions(@CurrentUser() u: U, @Uuid('projectId') p: string, @Query() q: ActionQueryDto) { return this.act(u, p, (c) => this.actions.list(c, q)); }
  @Get('actions/:id') getAction(@CurrentUser() u: U, @Uuid('projectId') p: string, @Uuid('id') id: string) { return this.act(u, p, (c) => this.actions.get(c, id)); }
  @Post('actions') createAction(@CurrentUser() u: U, @Uuid('projectId') p: string, @Body() dto: ActionDto) { return this.act(u, p, (c) => this.actions.create(c, dto)); }
  @Put('actions/:id') updateAction(@CurrentUser() u: U, @Uuid('projectId') p: string, @Uuid('id') id: string, @Body() dto: ActionDto) { return this.act(u, p, (c) => this.actions.update(c, id, dto)); }
  @Post('actions/:id/progress') progress(@CurrentUser() u: U, @Uuid('projectId') p: string, @Uuid('id') id: string, @Body() dto: NoteDto) { return this.act(u, p, (c) => this.actions.move(c, id, 'progress', dto.note)); }
  @Post('actions/:id/complete') complete(@CurrentUser() u: U, @Uuid('projectId') p: string, @Uuid('id') id: string, @Body() dto: NoteDto) { return this.act(u, p, (c) => this.actions.move(c, id, 'complete', dto.note)); }
  @Post('actions/:id/verify') verify(@CurrentUser() u: U, @Uuid('projectId') p: string, @Uuid('id') id: string, @Body() dto: NoteDto) { return this.act(u, p, (c) => this.actions.move(c, id, 'verify', dto.note)); }
  @Post('actions/:id/reject') reject(@CurrentUser() u: U, @Uuid('projectId') p: string, @Uuid('id') id: string, @Body() dto: NoteDto) { return this.act(u, p, (c) => this.actions.move(c, id, 'reject', dto.note)); }
  @Post('actions/:id/reopen') reopenAction(@CurrentUser() u: U, @Uuid('projectId') p: string, @Uuid('id') id: string, @Body() dto: NoteDto) { return this.act(u, p, (c) => this.actions.move(c, id, 'reopen', dto.note)); }

  // ── History and evidence ──
  @Get('records/:entity/:id/history')
  history(@CurrentUser() u: U, @Uuid('projectId') p: string, @Entity() entity: AmnexEntity, @Uuid('id') id: string) {
    return this.act(u, p, (c) => this.common.history(c, entity, id));
  }

  @Get('records/:entity/:id/files')
  listFiles(@CurrentUser() u: U, @Uuid('projectId') p: string, @Entity() entity: AmnexEntity, @Uuid('id') id: string) {
    return this.act(u, p, (c) => this.files.list(c, entity, id));
  }

  @Post('files/upload-url') @Throttle({ default: { limit: 60, ttl: 60_000 } })
  uploadUrl(@CurrentUser() u: U, @Uuid('projectId') p: string, @Body() dto: FileTargetDto) { return this.act(u, p, (c) => this.files.uploadUrl(c, dto)); }

  @Post('files') registerFile(@CurrentUser() u: U, @Uuid('projectId') p: string, @Body() dto: FileRegisterDto) { return this.act(u, p, (c) => this.files.register(c, dto)); }

  @Delete('files/:fileId') removeFile(@CurrentUser() u: U, @Uuid('projectId') p: string, @Uuid('fileId') f: string) { return this.act(u, p, (c) => this.files.remove(c, f)); }
}
