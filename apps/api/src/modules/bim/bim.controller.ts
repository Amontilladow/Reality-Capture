import { Controller, Get, Post, Patch, Delete, Body, Param, Query, HttpCode, HttpStatus, UseGuards } from '@nestjs/common';
import { ApiTags, ApiBearerAuth, ApiOperation } from '@nestjs/swagger';
import { BimService } from './bim.service';
import { GetModelUploadUrlDto } from './dto/get-model-upload-url.dto';
import { RegisterBimModelDto } from './dto/register-bim-model.dto';
import { UpdateElementStatusDto } from './dto/update-element-status.dto';
import { LinkCaptureToElementDto } from './dto/link-capture-to-element.dto';
import { CreatePinForElementDto } from './dto/create-pin-for-element.dto';
import { SetModelContextDto } from './dto/set-model-context.dto';
import { SaveModelEditsDto } from './dto/save-model-edits.dto';
import { BulkDeleteDto } from '../../common/dto/bulk-delete.dto';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { RequireFeature } from '../../common/decorators/require-feature.decorator';
import { RequireCategoryAction } from '../../common/decorators/require-category-action.decorator';
import { RequireProjectPermission } from '../../common/decorators/require-project-permission.decorator';
import type { AuthenticatedUser, PaginationQuery } from '@engineeringos/types';
import { paginatedResponse } from '../../common/http/paginated-response';
import { ok } from '../../common/http/ok-response';
import { ListQuery } from '../../common/decorators/list-query.decorator';
import { PlatformOwnerGuard, RealityCapture } from '../../common/platform-owner/platform-owner.guard';

@ApiTags('bim')
@ApiBearerAuth()
@RequireFeature('bim')
@Controller('projects/:projectId/bim')
export class BimController {
  constructor(private readonly svc: BimService) {}

  @Get('models')
  @ApiOperation({ summary: 'List BIM models for a project' })
  async getModels(@CurrentUser() u: AuthenticatedUser, @Param('projectId') pid: string) {
    return ok(await this.svc.getModels(u.companyId, pid));
  }

  @Post('models/upload-url')
  @RequireCategoryAction('bim', 'create', 'manage_project_records')
  @ApiOperation({ summary: 'Get presigned URL for IFC model upload' })
  async getModelUploadUrl(@CurrentUser() u: AuthenticatedUser, @Param('projectId') pid: string, @Body() body: GetModelUploadUrlDto) {
    return ok(await this.svc.getModelUploadUrl(u.companyId, pid, body.filename));
  }

  @Post('models')
  @RequireCategoryAction('bim', 'create', 'manage_project_records')
  @ApiOperation({ summary: 'Register a BIM model after upload and queue IFC parsing' })
  async registerModel(@CurrentUser() u: AuthenticatedUser, @Param('projectId') pid: string, @Body() dto: RegisterBimModelDto) {
    return ok(await this.svc.registerModel(u.companyId, pid, u.id, dto));
  }

  @Patch('models/:modelId/context')
  @RealityCapture()
  @UseGuards(PlatformOwnerGuard)
  @RequireCategoryAction('bim', 'edit', 'manage_project_records')
  @ApiOperation({ summary: 'Set the building and floor a model belongs to' })
  async setModelContext(@CurrentUser() u: AuthenticatedUser, @Param('projectId') pid: string, @Param('modelId') modelId: string, @Body() dto: SetModelContextDto) {
    return ok(await this.svc.setModelContext(u.companyId, pid, modelId, dto));
  }

  @Get('models/:modelId/status')
  @ApiOperation({ summary: 'Poll IFC processing status/progress for a model' })
  async getModelStatus(@CurrentUser() u: AuthenticatedUser, @Param('projectId') pid: string, @Param('modelId') modelId: string) {
    return ok(await this.svc.getModelStatus(u.companyId, pid, modelId));
  }

  @Delete('models/:modelId')
  @RequireProjectPermission('manage_project_records')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Delete a BIM model and every element extracted from it' })
  async deleteModel(@CurrentUser() u: AuthenticatedUser, @Param('projectId') pid: string, @Param('modelId') modelId: string) {
    await this.svc.deleteModel(u.companyId, pid, modelId);
    return ok({ message: 'BIM model deleted.' });
  }

  @Post('models/bulk-delete')
  @RequireProjectPermission('manage_project_records')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Delete multiple BIM models at once' })
  async bulkDeleteModels(@CurrentUser() u: AuthenticatedUser, @Param('projectId') pid: string, @Body() dto: BulkDeleteDto) {
    return ok(await this.svc.bulkDeleteModels(u.companyId, pid, dto.ids));
  }

  @Post('models/:modelId/reprocess')
  @RequireCategoryAction('bim', 'edit', 'manage_project_records')
  @ApiOperation({ summary: 'Re-queue IFC parsing for a failed or stuck model' })
  async reprocessModel(@CurrentUser() u: AuthenticatedUser, @Param('projectId') pid: string, @Param('modelId') modelId: string) {
    return ok(await this.svc.reprocessModel(u.companyId, pid, modelId));
  }

  @Get('models/:modelId/viewer-data')
  @ApiOperation({ summary: 'Get a presigned Fragments URL + status for opening the model in the viewer' })
  async getModelViewerData(@CurrentUser() u: AuthenticatedUser, @Param('projectId') pid: string, @Param('modelId') modelId: string) {
    return ok(await this.svc.getModelViewerData(u.companyId, pid, modelId));
  }

  @Post('models/:modelId/edits')
  @RequireCategoryAction('bim', 'edit', 'manage_project_records')
  @ApiOperation({ summary: 'Save viewer edits (properties, attributes, delete, move, type) as a NEW model version; the original IFC is never overwritten' })
  async saveEdits(@CurrentUser() u: AuthenticatedUser, @Param('projectId') pid: string, @Param('modelId') modelId: string, @Body() dto: SaveModelEditsDto) {
    return ok(await this.svc.saveEditsAsNewVersion(u.companyId, pid, modelId, u.id, dto.edits, dto.note));
  }

  @Get('models/:modelId/ifc-download-url')
  @ApiOperation({ summary: 'Short-lived download link for the model\'s IFC file' })
  async getIfcDownloadUrl(@CurrentUser() u: AuthenticatedUser, @Param('projectId') pid: string, @Param('modelId') modelId: string) {
    return ok(await this.svc.getIfcDownloadUrl(u.companyId, pid, modelId));
  }

  @Get('models/:modelId/types')
  @ApiOperation({ summary: 'Type objects used in this model (optionally for one IFC class), for the editor\'s change-type list' })
  async getModelTypes(@CurrentUser() u: AuthenticatedUser, @Param('projectId') pid: string, @Param('modelId') modelId: string, @Query('ifcType') ifcType?: string) {
    return ok(await this.svc.getModelTypes(u.companyId, pid, modelId, ifcType));
  }

  @Get('models/:modelId/provenance')
  @ApiOperation({ summary: 'Get provenance metadata (checksums, generation environment) for a model\'s artifacts -- diagnostic use, never returns file bytes or storage URLs' })
  async getModelProvenance(@CurrentUser() u: AuthenticatedUser, @Param('projectId') pid: string, @Param('modelId') modelId: string) {
    return ok(await this.svc.getModelProvenance(u.companyId, pid, modelId));
  }

  @Get('models/:modelId/hierarchy')
  @ApiOperation({ summary: 'Get the IFC-native spatial tree (Site/Building/Storey/Space) for a model' })
  async getHierarchy(@CurrentUser() u: AuthenticatedUser, @Param('projectId') pid: string, @Param('modelId') modelId: string) {
    return ok(await this.svc.getHierarchy(u.companyId, pid, modelId));
  }

  @Get('models/:modelId/elements/status-map')
  @ApiOperation({ summary: 'Get a flat {guid, status, completionPct} list for every element in a model, for the viewer\'s colour-coded overlay' })
  async getElementStatusMap(@CurrentUser() u: AuthenticatedUser, @Param('projectId') pid: string, @Param('modelId') modelId: string) {
    return ok(await this.svc.getElementStatusMap(u.companyId, pid, modelId));
  }

  @Get('models/:modelId/elements/by-guid/:guid')
  @ApiOperation({ summary: 'Look up a BIM element by its IFC GUID (for viewer selection)' })
  async getElementByGuid(@CurrentUser() u: AuthenticatedUser, @Param('projectId') pid: string, @Param('modelId') modelId: string, @Param('guid') guid: string) {
    return ok(await this.svc.getElementByGuid(u.companyId, pid, modelId, guid));
  }

  @Get('elements')
  @ApiOperation({ summary: 'List BIM elements with construction status and issue counts' })
  async getElements(
    @CurrentUser() u: AuthenticatedUser,
    @Param('projectId') pid: string,
    @ListQuery() query: PaginationQuery & { modelId?: string; ifcType?: string; levelId?: string },
  ) {
    const result = await this.svc.getElements(u.companyId, pid, query);
    return paginatedResponse(result);
  }

  @Get('elements/:eid')
  async getElement(@CurrentUser() u: AuthenticatedUser, @Param('projectId') pid: string, @Param('eid') eid: string) {
    return ok(await this.svc.getElement(u.companyId, pid, eid));
  }

  @Patch('elements/:eid/status')
  @RequireCategoryAction('bim', 'edit', 'manage_project_records')
  @ApiOperation({ summary: 'Update construction status (and optional completion %) for a BIM element, with an optional evidence capture' })
  async updateStatus(@CurrentUser() u: AuthenticatedUser, @Param('projectId') pid: string, @Param('eid') eid: string, @Body() body: UpdateElementStatusDto) {
    return ok(await this.svc.updateElementStatus(u.companyId, pid, eid, u.id, body));
  }

  @Get('elements/:eid/status-history')
  @ApiOperation({ summary: 'Get the full status-change audit trail for a BIM element' })
  async getElementStatusHistory(@CurrentUser() u: AuthenticatedUser, @Param('projectId') pid: string, @Param('eid') eid: string) {
    return ok(await this.svc.getElementStatusHistory(u.companyId, pid, eid));
  }

  @Post('elements/:eid/captures')
  @RequireCategoryAction('bim', 'edit', 'manage_project_records')
  @ApiOperation({ summary: 'Link a capture to a BIM element' })
  async linkCapture(@CurrentUser() u: AuthenticatedUser, @Param('projectId') pid: string, @Param('eid') eid: string, @Body() body: LinkCaptureToElementDto) {
    return ok(await this.svc.linkCaptureToElement(u.companyId, pid, body.captureId, eid, u.id, body.linkType));
  }

  @Get('elements/:eid/captures')
  async getCapturesForElement(@CurrentUser() u: AuthenticatedUser, @Param('projectId') pid: string, @Param('eid') eid: string) {
    return ok(await this.svc.getCapturesForElement(u.companyId, pid, eid));
  }

  @Post('elements/:eid/pins')
  @RequireCategoryAction('bim', 'edit', 'manage_project_records')
  @ApiOperation({ summary: 'Create a new pin attached to this element, with no floor-plan position yet' })
  async createPinForElement(@CurrentUser() u: AuthenticatedUser, @Param('projectId') pid: string, @Param('eid') eid: string, @Body() body: CreatePinForElementDto) {
    return ok(await this.svc.createPinForElement(u.companyId, pid, eid, u.id, body.name || 'Untitled pin', body.assignedTo));
  }

  @Get('progress')
  @ApiOperation({ summary: 'Get construction progress summary by element type' })
  async getProgressSummary(@CurrentUser() u: AuthenticatedUser, @Param('projectId') pid: string) {
    return ok(await this.svc.getProgressSummary(u.companyId, pid));
  }

  @Get('progress/levels')
  @ApiOperation({ summary: 'Get element-completion and zone status rolled up per level (and, by extension, per building)' })
  async getLevelProgressSummary(@CurrentUser() u: AuthenticatedUser, @Param('projectId') pid: string) {
    return ok(await this.svc.getLevelProgressSummary(u.companyId, pid));
  }

  @Patch('zones/:levelId/progress')
  @RequireCategoryAction('bim', 'edit', 'manage_project_records')
  @ApiOperation({ summary: 'Set the overall progress status (and optional completion %) for a level/zone, with an optional evidence capture' })
  async upsertZoneProgress(@CurrentUser() u: AuthenticatedUser, @Param('projectId') pid: string, @Param('levelId') levelId: string, @Body() body: UpdateElementStatusDto) {
    return ok(await this.svc.upsertZoneProgress(u.companyId, pid, levelId, u.id, body));
  }

  @Get('zones/:levelId/progress-history')
  @ApiOperation({ summary: 'Get the full status-change audit trail for a level/zone' })
  async getZoneProgressHistory(@CurrentUser() u: AuthenticatedUser, @Param('projectId') pid: string, @Param('levelId') levelId: string) {
    return ok(await this.svc.getZoneProgressHistory(u.companyId, pid, levelId));
  }
}