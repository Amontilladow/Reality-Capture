import { Body, Controller, Delete, ForbiddenException, Get, Param, Patch, Post, Query, Res, StreamableFile } from '@nestjs/common';
import { ApiTags, ApiBearerAuth, ApiOperation } from '@nestjs/swagger';
import type { Response } from 'express';
import type { AuthenticatedUser, PaginationQuery, SiteDrawingWorkflowStatus, DocumentCategory, DisciplineTab, ContractorPartyType, DocumentHubPermissions } from '@engineeringos/types';
import { canDeleteDrawingByRole, canEditDrawingDetailsByRole, canDownloadDrawingPdfByRole, SITE_RESTRICTED_COMPANY_ROLES } from '@engineeringos/types';
import { OrgCategoryPermissionService } from '../../common/authorization/org-category-permission.service';
import { SiteRoleService } from '../../common/authorization/site-role.service';
import { ProjectAuthorizationService } from '../../common/authorization/project-authorization.service';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { RequireCategoryAction } from '../../common/decorators/require-category-action.decorator';
import { BulkDeleteDto } from '../../common/dto/bulk-delete.dto';
import { ListQuery } from '../../common/decorators/list-query.decorator';
import { SiteDrawingImportService } from './import/site-drawing-import.service';
import { SiteDrawingsService, type SiteDrawingFilters } from './site-drawings.service';
import { SiteDrawingDownloadsService } from './site-drawing-downloads.service';
import { SiteDrawingOfflinePackagesService } from './site-drawing-offline-packages.service';
import { SiteDrawingOrgMappingsService } from './site-drawing-org-mappings.service';
import { SiteDrawingDashboardService } from './site-drawing-dashboard.service';
import { SiteDrawingWatchersService } from './site-drawing-watchers.service';
import { SiteDrawingSyncService } from './sharepoint/site-drawing-sync.service';
import { GetSiteDrawingUploadUrlDto } from './dto/get-upload-url.dto';
import { ExtractSiteDrawingFieldsDto } from './dto/extract-fields.dto';
import { RegisterSiteDrawingDto } from './dto/register-drawing.dto';
import { CreateSiteDrawingOrgMappingDto } from './dto/org-mapping.dto';
import { RegisterSiteDrawingRevisionDto } from './dto/register-revision.dto';
import { SetSiteDrawingWorkflowStatusDto } from './dto/set-workflow-status.dto';
import { BulkSetSiteDrawingWorkflowStatusDto } from './dto/bulk-set-workflow-status.dto';
import { SetSiteDrawingNotifyMeDto } from './dto/set-notify-me.dto';
import { ChangeDocumentContractorDto } from './dto/change-contractor.dto';
import { UpdateSiteDrawingDto } from './dto/update-site-drawing.dto';
import { BulkDownloadSiteDrawingsDto } from './dto/bulk-download.dto';
import { StartOfflinePackageDto, CompleteOfflinePackageDto } from './dto/offline-package.dto';
import { TriggerSiteDrawingSyncDto } from './dto/trigger-sync.dto';
import { ok } from '../../common/http/ok-response';
import { RequiredQueryPipe } from '../../common/http/required-query.pipe';

// Reads are ungated (company-wide read visibility), consistent with every
// other module in this app (risk, RFIs, issues, ...); see
// RiskController's own comment on this convention. Mutations go through
// RequireCategoryAction('drawings', ...), reusing the existing Drawings
// category rather than inventing a new permission module, per the brief's
// "do not create duplicate ... permission systems" instruction. 'drawings'
// already carries 'approve' as a distinct action from 'create'/'edit' in
// the owner's permission matrix (packages/types/org-permission.types.ts),
// which is exactly the create-vs-approve split section 5 needs.
@ApiTags('site-drawings')
@ApiBearerAuth()
@Controller('projects/:projectId/site-drawings')
export class SiteDrawingsController {
  constructor(
    private readonly svc: SiteDrawingsService,
    private readonly sync: SiteDrawingSyncService,
    private readonly projectAuth: ProjectAuthorizationService,
    private readonly orgPerm: OrgCategoryPermissionService,
    private readonly imports: SiteDrawingImportService,
    private readonly downloads: SiteDrawingDownloadsService,
    private readonly offline: SiteDrawingOfflinePackagesService,
    private readonly orgMappings: SiteDrawingOrgMappingsService,
    private readonly dashboard: SiteDrawingDashboardService,
    private readonly watchers: SiteDrawingWatchersService,
    private readonly siteRole: SiteRoleService,
  ) {}

  // Deleting a drawing: the Technical Coordinator (by company role), OR anyone the existing project rule allows
  // (super admin, the project's Project Lead, or a 'manage_project_records' grant). Replaces the route-level
  // @RequireProjectPermission, which could not express the role; every other global guard still runs first.
  private async assertCanDeleteDrawings(u: AuthenticatedUser, projectId: string): Promise<void> {
    if (canDeleteDrawingByRole(u.companyRole)) return;
    if (await this.projectAuth.hasProjectPermission(u, projectId, 'manage_project_records')) return;
    throw new ForbiddenException({ code: 'INSUFFICIENT_PROJECT_PERMISSION', message: "This project requires the 'manage_project_records' permission." });
  }

  // Import activity: delete a queued/finished batch's log entry, or clear the whole log. Same people as deleting a
  // drawing (the Technical Coordinator by company role) plus anyone the project rule already allowed. Only the log is
  // cleared, never the drawings an import created. (The import controller's own routes stay as they were.)
  @Delete('import-activity/:batchId')
  @ApiOperation({ summary: 'Remove one import batch from the import activity log' })
  async deleteImportActivity(@CurrentUser() u: AuthenticatedUser, @Param('projectId') pid: string, @Param('batchId') batchId: string) {
    await this.assertCanDeleteDrawings(u, pid);
    await this.imports.deleteBatch(u.companyId, pid, batchId);
    return ok({ message: 'Import batch deleted.' });
  }

  @Delete('import-activity')
  @ApiOperation({ summary: 'Clear the whole import activity log of a project' })
  async clearImportActivity(@CurrentUser() u: AuthenticatedUser, @Param('projectId') pid: string) {
    await this.assertCanDeleteDrawings(u, pid);
    const batches = await this.imports.listBatches(u.companyId, pid);
    for (const b of batches) await this.imports.deleteBatch(u.companyId, pid, b.id);
    return ok({ message: 'Import activity cleared.', cleared: batches.length });
  }

  // Correcting a drawing's register details: the Construction Team, Technical Coordinator and Technical Manager
  // (and the admins) by company role, OR anyone the Drawings category's 'edit' action or a 'manage_project_records'
  // grant already allowed. Replaces the route-level @RequireCategoryAction so those extra roles can pass; nobody
  // who could edit before loses access. The site-role restriction exempts exactly this route (see that guard).
  private async assertCanEditDrawingDetails(u: AuthenticatedUser, projectId: string): Promise<void> {
    if (canEditDrawingDetailsByRole(u.companyRole)) return;
    if (await this.orgPerm.canPerformAction(u, projectId, 'drawings', 'edit')) return;
    if (await this.projectAuth.hasProjectPermission(u, projectId, 'manage_project_records')) return;
    throw new ForbiddenException({ code: 'INSUFFICIENT_CATEGORY_PERMISSION', message: 'You do not have permission to edit these records. Ask a project administrator if you need it.' });
  }

  @Post('sync')
  @RequireCategoryAction('drawings', 'create', 'manage_project_records')
  @ApiOperation({ summary: 'Trigger an immediate sync against an external source (otherwise runs on its own 15-minute schedule)' })
  async triggerSync(@Param('projectId') pid: string, @CurrentUser() u: AuthenticatedUser, @Body() dto: TriggerSiteDrawingSyncDto) {
    return ok(await this.sync.syncProject(u.companyId, pid, dto.provider ?? 'sharepoint'));
  }

  @Post('upload-url')
  @RequireCategoryAction('drawings', 'create', 'manage_project_records')
  @ApiOperation({ summary: 'Get a presigned URL for a document upload: PDF for Site Drawings, plus Word/Excel/PowerPoint for the other categories (Local source only)' })
  async getUploadUrl(@CurrentUser() u: AuthenticatedUser, @Param('projectId') pid: string, @Body() body: GetSiteDrawingUploadUrlDto) {
    return ok(await this.svc.getUploadUrl(u.companyId, pid, body.filename, body.documentCategory));
  }

  @Post()
  @RequireCategoryAction('drawings', 'create', 'manage_project_records')
  @ApiOperation({ summary: 'Register a new drawing with its first revision' })
  async register(@CurrentUser() u: AuthenticatedUser, @Param('projectId') pid: string, @Body() dto: RegisterSiteDrawingDto) {
    return ok(await this.svc.registerDrawing(u.companyId, pid, u.id, dto));
  }

  // Same embedded-text/OCR pipeline the bulk import path uses, run against
  // a single already-uploaded file -- lets "Register a drawing" pre-fill
  // its form instead of asking for everything typed by hand. Returns null
  // (not an error) when nothing could be confidently read; the caller
  // still submits through register() above, so nothing here writes
  // anything.
  @Post('extract-fields')
  @RequireCategoryAction('drawings', 'create', 'manage_project_records')
  @ApiOperation({ summary: 'Extract drawing number/title/revision/date/discipline from an already-uploaded PDF, to pre-fill the registration form' })
  async extractFields(@CurrentUser() u: AuthenticatedUser, @Param('projectId') pid: string, @Body() dto: ExtractSiteDrawingFieldsDto) {
    return ok(await this.svc.extractFields(u.companyId, pid, dto.storageKey));
  }

  @Get()
  @ApiOperation({ summary: 'Search and filter the drawing register' })
  async list(
    @CurrentUser() u: AuthenticatedUser, @Param('projectId') pid: string,
    @ListQuery() q: PaginationQuery & {
      edar?: string;
      discipline?: string; buildingOrZone?: string; floorOrLevel?: string;
      responsibleSubcontractor?: string; workflowStatus?: SiteDrawingWorkflowStatus;
      documentCategory?: DocumentCategory; disciplineTab?: DisciplineTab; contractorId?: string; party?: ContractorPartyType;
    },
  ) {
    // documentCategory omitted = Site Drawings (every existing client); validated by the service.
    const result = await this.svc.listDrawings(u.companyId, pid, {
      search: q.search, discipline: q.discipline, buildingOrZone: q.buildingOrZone, floorOrLevel: q.floorOrLevel,
      responsibleSubcontractor: q.responsibleSubcontractor, workflowStatus: q.workflowStatus,
      documentCategory: q.documentCategory, disciplineTab: q.disciplineTab, contractorId: q.contractorId, party: q.party,
      edar: q.edar as SiteDrawingFilters['edar'],
      page: q.page, perPage: q.perPage,
    });
    return { data: result.data, meta: { total: result.total }, error: null };
  }

  @Get('filter-options')
  @ApiOperation({ summary: 'Distinct discipline/building/floor/subcontractor values present in this project\'s register' })
  async getFilterOptions(@CurrentUser() u: AuthenticatedUser, @Param('projectId') pid: string, @Query('documentCategory') documentCategory?: string) {
    return ok(await this.svc.getFilterOptions(u.companyId, pid, documentCategory));
  }

  // The same answers as the guards and checks on the routes here and in the import, package, bulk status, revision
  // conflict and engineering review controllers, so the web app offers an action only to people it will work for.
  // roles.stack.ts holds the two together.
  @Get('my-permissions')
  @ApiOperation({ summary: 'What the signed-in user may do in this project\'s Documents Hub' })
  async myPermissions(@CurrentUser() u: AuthenticatedUser, @Param('projectId') pid: string) {
    const [siteRestricted, granted, create, edit, approve] = await Promise.all([
      this.siteRole.isRestricted(u, pid),
      this.projectAuth.hasProjectPermission(u, pid, 'manage_project_records'),
      this.orgPerm.canPerformAction(u, pid, 'drawings', 'create'),
      this.orgPerm.canPerformAction(u, pid, 'drawings', 'edit'),
      this.orgPerm.canPerformAction(u, pid, 'drawings', 'approve'),
    ]);
    const may = (byRole: boolean) => !siteRestricted && (granted || byRole);
    const correctDetails = edit || canEditDrawingDetailsByRole(u.companyRole);
    const permissions: DocumentHubPermissions = {
      add: may(create),
      edit: may(edit),
      // The one write here that SiteRoleRestrictionGuard leaves open to the restricted company roles.
      editDetails: may(correctDetails) || (SITE_RESTRICTED_COMPANY_ROLES.includes(u.companyRole) && correctDetails),
      changeContractor: may(correctDetails),
      approve: may(approve),
      delete: may(canDeleteDrawingByRole(u.companyRole)),
    };
    return ok(permissions);
  }

  @Get('hub-counts')
  @ApiOperation({ summary: 'Projects Documents Hub: document counts per category and discipline tab' })
  async getHubCounts(@CurrentUser() u: AuthenticatedUser, @Param('projectId') pid: string) {
    return ok(await this.svc.getHubCounts(u.companyId, pid));
  }

  @Get('dashboard-stats')
  @ApiOperation({ summary: 'Register summary counts for the Hub landing dashboard' })
  async getDashboardStats(@CurrentUser() u: AuthenticatedUser, @Param('projectId') pid: string, @Query('documentCategory') documentCategory?: string) {
    return ok(await this.dashboard.getDashboardStats(u.companyId, pid, documentCategory));
  }

  @Get('org-mappings')
  @ApiOperation({ summary: 'Project-specific drawing-number-prefix -> organization mappings' })
  async listOrgMappings(@CurrentUser() u: AuthenticatedUser, @Param('projectId') pid: string) {
    return ok(await this.orgMappings.listOrgMappings(u.companyId, pid));
  }

  @Post('org-mappings')
  @RequireCategoryAction('drawings', 'edit', 'manage_project_records')
  @ApiOperation({ summary: 'Create or update an organization mapping (same pattern + role replaces the existing one)' })
  async createOrgMapping(@CurrentUser() u: AuthenticatedUser, @Param('projectId') pid: string, @Body() dto: CreateSiteDrawingOrgMappingDto) {
    return ok(await this.orgMappings.createOrgMapping(u.companyId, pid, u.id, dto.pattern, dto.organizationName, dto.role));
  }

  @Delete('org-mappings/:mappingId')
  @RequireCategoryAction('drawings', 'edit', 'manage_project_records')
  @ApiOperation({ summary: 'Remove an organization mapping' })
  async deleteOrgMapping(@CurrentUser() u: AuthenticatedUser, @Param('projectId') pid: string, @Param('mappingId') mappingId: string) {
    await this.orgMappings.deleteOrgMapping(u.companyId, pid, mappingId);
    return ok({ removed: true });
  }

  // Same filters as list() above, no pagination -- every matching drawing,
  // not just the current page (brief section 3: "Excel export").
  @Get('export')
  @ApiOperation({ summary: 'Download the filtered drawing register as an Excel workbook' })
  async exportRegister(
    @CurrentUser() u: AuthenticatedUser, @Param('projectId') pid: string, @Res({ passthrough: true }) res: Response,
    @Query('search') search?: string, @Query('discipline') discipline?: string,
    @Query('buildingOrZone') buildingOrZone?: string, @Query('floorOrLevel') floorOrLevel?: string,
    @Query('responsibleSubcontractor') responsibleSubcontractor?: string,
    @Query('workflowStatus') workflowStatus?: string,
    @Query('documentCategory') documentCategory?: string, @Query('disciplineTab') disciplineTab?: string, @Query('contractorId') contractorId?: string, @Query('party') party?: string,
  ) {
    const { buffer, filename } = await this.svc.exportRegister(u.companyId, pid, {
      search, discipline, buildingOrZone, floorOrLevel, responsibleSubcontractor,
      workflowStatus: workflowStatus as SiteDrawingWorkflowStatus | undefined,
      documentCategory: documentCategory as DocumentCategory | undefined, disciplineTab: disciplineTab as DisciplineTab | undefined, contractorId, party: party as ContractorPartyType | undefined,
    });
    res.set({
      'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'Content-Disposition': `attachment; filename="${filename}"`,
    });
    return new StreamableFile(buffer);
  }

  @Get('source-health')
  @ApiOperation({ summary: 'Reachability and last-sync facts for the Local source' })
  async getSourceHealth(@CurrentUser() u: AuthenticatedUser, @Param('projectId') pid: string) {
    return ok(await this.svc.getSourceHealth(u.companyId, pid));
  }

  @Get('offline-packages')
  @ApiOperation({ summary: "The current user's offline drawing packages for this project" })
  async listOfflinePackages(@CurrentUser() u: AuthenticatedUser, @Param('projectId') pid: string) {
    return ok(await this.offline.listOfflinePackages(u.companyId, u.id, pid));
  }

  @Get('check-drawing-number')
  @ApiOperation({ summary: 'Whether a drawing number is already used in this register -- a drawing number must be unique per project' })
  async checkDrawingNumber(
    @CurrentUser() u: AuthenticatedUser, @Param('projectId') pid: string,
    @Query('drawingNumber', RequiredQueryPipe) drawingNumber: string, @Query('excludeDrawingId') excludeDrawingId?: string,
    @Query('documentCategory') documentCategory?: string, @Query('contractorId') contractorId?: string,
  ) {
    return ok(await this.svc.checkDrawingNumberExists(u.companyId, pid, drawingNumber, excludeDrawingId, documentCategory, contractorId));
  }

  @Get(':id')
  @ApiOperation({ summary: 'Get a drawing with its current revision' })
  async getDrawing(@CurrentUser() u: AuthenticatedUser, @Param('projectId') pid: string, @Param('id') id: string) {
    return ok(await this.svc.getDrawing(u.companyId, pid, id));
  }

  @Get(':id/revisions')
  @ApiOperation({ summary: 'Full revision history for a drawing, most recent first' })
  async listRevisions(@CurrentUser() u: AuthenticatedUser, @Param('projectId') pid: string, @Param('id') id: string) {
    return ok(await this.svc.listRevisions(u.companyId, pid, id));
  }

  // Read-only, same contract as extract-fields above: never writes
  // anything. Lets a drawing that fell back to its filename (an older,
  // now-fixed extraction bug, or a genuinely unreadable file) be fixed in
  // place by re-reading its own already-stored file, instead of
  // requiring a fresh re-upload. The caller applies the result through
  // PATCH :id (updateDrawing) once reviewed.
  @Post(':id/re-extract')
  @RequireCategoryAction('drawings', 'create', 'manage_project_records')
  @ApiOperation({ summary: "Re-run field extraction against a drawing's current revision file, in place" })
  async reExtractFields(@CurrentUser() u: AuthenticatedUser, @Param('projectId') pid: string, @Param('id') id: string) {
    return ok(await this.svc.reExtractFields(u.companyId, pid, id));
  }

  // Correcting a mistake the extractor already made and nobody caught
  // before it left the Review Queue -- same capability resolveReview()
  // gives a reviewer, reachable here for a drawing already sitting
  // plainly in the register. Gated the same as createOrgMapping/
  // deleteOrgMapping above ('edit', not 'create': this isn't adding a new
  // record).
  @Patch(':id')
  @ApiOperation({ summary: 'Correct a drawing\'s number, title, current revision, discipline, originator, zone, level and/or subcontractor' })
  async updateDrawing(@CurrentUser() u: AuthenticatedUser, @Param('projectId') pid: string, @Param('id') id: string, @Body() dto: UpdateSiteDrawingDto) {
    await this.assertCanEditDrawingDetails(u, pid);
    return ok(await this.svc.updateDrawing(u.companyId, pid, id, dto));
  }

  // Projects Documents Hub: move a document to another contractor (same id, history, links and QR codes). Gated
  // the same as correcting a drawing's details.
  @Patch(':id/contractor')
  @ApiOperation({ summary: 'Move a material, calculation or method statement to another contractor on this project' })
  async changeDocumentContractor(
    @CurrentUser() u: AuthenticatedUser, @Param('projectId') pid: string, @Param('id') id: string, @Body() dto: ChangeDocumentContractorDto,
  ) {
    await this.assertCanEditDrawingDetails(u, pid);
    return ok(await this.svc.changeDocumentContractor(u.companyId, pid, id, u.id, dto));
  }

  // Unlike addRevision()'s supersede-don't-delete model, this removes the
  // register entry and its entire revision history outright. Gated by
  // assertCanDeleteDrawings() above, not by a route decorator: the
  // Technical Coordinator may delete by company role (canDeleteDrawingByRole)
  // OR anyone holding manage_project_records may, and an OR across two
  // guards can't be written as decorators (guards AND together). That is
  // wider than @RequireProjectPermission('manage_project_records'), which
  // RFIs, Snagging, Submittals, Transmittals and QA inspections use for
  // their deletes; Issues (creator or engineering_manager weight, in
  // IssuesService.delete) and QAQC (@RequireExactRoles company_admin,
  // super_admin) differ again. See docs/ROLE_PERMISSION_MATRIX.md section 6.
  // (RequireCategoryAction can't be used either: the 'drawings' category has
  // no 'delete' action.)
  @Delete(':id')
  @ApiOperation({ summary: 'Delete a drawing and its entire revision history' })
  async deleteDrawing(@CurrentUser() u: AuthenticatedUser, @Param('projectId') pid: string, @Param('id') id: string) {
    await this.assertCanDeleteDrawings(u, pid);
    await this.svc.delete(u.companyId, pid, id);
    return ok({ message: 'Drawing deleted.' });
  }

  // Several drawings' current-revision PDFs in one ZIP, picked straight from the register. Same people as the
  // single "Download PDF" button; each file is the stamped copy and each access is audited.
  @Post('bulk-download')
  @ApiOperation({ summary: 'Download the current revision of several drawings as one ZIP of stamped PDFs' })
  async bulkDownload(@CurrentUser() u: AuthenticatedUser, @Param('projectId') pid: string, @Body() dto: BulkDownloadSiteDrawingsDto, @Res({ passthrough: true }) res: Response) {
    // Each file is then checked one by one (EDAR release gate, approved copies, superseded) by the service.
    if (!canDownloadDrawingPdfByRole(u.companyRole)) {
      throw new ForbiddenException({ code: 'INSUFFICIENT_CATEGORY_PERMISSION', message: 'Your role cannot download drawing PDFs.' });
    }
    const { buffer, filename } = await this.downloads.bulkDownloadCurrent(u.companyId, pid, u.id, dto.ids, u.companyRole);
    res.set({ 'Content-Type': 'application/zip', 'Content-Disposition': `attachment; filename="${filename}"` });
    return new StreamableFile(buffer);
  }

  @Post('bulk-delete')
  @ApiOperation({ summary: 'Delete multiple drawings (and their revision histories) at once' })
  async bulkDeleteDrawings(@CurrentUser() u: AuthenticatedUser, @Param('projectId') pid: string, @Body() dto: BulkDeleteDto) {
    await this.assertCanDeleteDrawings(u, pid);
    return ok(await this.svc.bulkDelete(u.companyId, pid, dto.ids));
  }

  @Post(':id/revisions')
  @RequireCategoryAction('drawings', 'create', 'manage_project_records')
  @ApiOperation({ summary: 'Add a new revision to an existing drawing (supersedes the current one)' })
  async addRevision(
    @CurrentUser() u: AuthenticatedUser, @Param('projectId') pid: string, @Param('id') id: string,
    @Body() dto: RegisterSiteDrawingRevisionDto,
  ) {
    return ok(await this.svc.addRevision(u.companyId, pid, id, u.id, dto));
  }

  @Patch(':id/revisions/:revisionId/workflow-status')
  @RequireCategoryAction('drawings', 'approve', 'manage_project_records')
  @ApiOperation({ summary: 'Set a revision\'s document-control status (e.g. Approved for Construction)' })
  async setWorkflowStatus(
    @CurrentUser() u: AuthenticatedUser, @Param('projectId') pid: string, @Param('id') id: string, @Param('revisionId') revisionId: string,
    @Body() dto: SetSiteDrawingWorkflowStatusDto,
  ) {
    return ok(await this.svc.setWorkflowStatus(u.companyId, pid, id, revisionId, dto.workflowStatus, u.id));
  }

  @Get(':id/notify-me')
  @ApiOperation({ summary: 'Whether the current user is watching this drawing (gets notified of its revisions/status changes)' })
  async getNotifyMe(@CurrentUser() u: AuthenticatedUser, @Param('projectId') pid: string, @Param('id') id: string) {
    return ok({ notifying: await this.watchers.isWatchingDrawing(u.companyId, pid, id, u.id) });
  }

  @Patch(':id/notify-me')
  @ApiOperation({ summary: 'Toggle whether the current user is watching this drawing -- a personal preference, not a document-control decision' })
  async setNotifyMe(
    @CurrentUser() u: AuthenticatedUser, @Param('projectId') pid: string, @Param('id') id: string, @Body() dto: SetSiteDrawingNotifyMeDto,
  ) {
    return ok(await this.watchers.setWatchingDrawing(u.companyId, pid, id, u.id, dto.notify));
  }

  @Post('bulk-workflow-status')
  @RequireCategoryAction('drawings', 'approve', 'manage_project_records')
  @ApiOperation({ summary: 'Set the document-control status on every current revision of a batch of drawings at once' })
  async bulkSetWorkflowStatus(@CurrentUser() u: AuthenticatedUser, @Param('projectId') pid: string, @Body() dto: BulkSetSiteDrawingWorkflowStatusDto) {
    return ok(await this.svc.bulkSetWorkflowStatus(u.companyId, pid, dto.ids, dto.workflowStatus, u.id));
  }

  @Get('revisions/:revisionId/download')
  @ApiOperation({ summary: "A short-lived, authorized URL for a revision's stored file ('view' for the in-browser viewer, always allowed; 'download' for an explicit save, blocked once the revision is superseded)" })
  async getDownloadUrl(
    @CurrentUser() u: AuthenticatedUser, @Param('projectId') pid: string, @Param('revisionId') revisionId: string,
    @Query('purpose') purpose?: 'view' | 'download',
  ) {
    return ok(await this.downloads.getAuthorizedDownloadUrl(u.companyId, pid, u.id, revisionId, purpose === 'download' ? 'download' : 'view', u.companyRole));
  }

  @Post('offline-packages')
  @ApiOperation({ summary: 'Start tracking an explicit offline download — opt-in, per user' })
  async startOfflinePackage(@CurrentUser() u: AuthenticatedUser, @Param('projectId') pid: string, @Body() dto: StartOfflinePackageDto) {
    return ok(await this.offline.startOfflinePackage(u.companyId, u.id, pid, dto.revisionId, u.companyRole));
  }

  @Patch('offline-packages/:packageId/complete')
  @ApiOperation({ summary: 'Report the outcome of a client-side download (never silently assumed complete)' })
  async completeOfflinePackage(
    @CurrentUser() u: AuthenticatedUser, @Param('packageId') packageId: string, @Body() dto: CompleteOfflinePackageDto,
  ) {
    return ok(await this.offline.completeOfflinePackage(u.companyId, u.id, packageId, dto));
  }

  @Post('offline-packages/:packageId/revalidate')
  @ApiOperation({ summary: 'Revalidate an offline package against the current register on reconnect' })
  async revalidateOfflinePackage(@CurrentUser() u: AuthenticatedUser, @Param('packageId') packageId: string) {
    return ok(await this.offline.revalidateOfflinePackage(u.companyId, u.id, packageId));
  }

  @Patch('offline-packages/:packageId/remove')
  @ApiOperation({ summary: 'Remove an offline package record (the client deletes the local IndexedDB bytes)' })
  async removeOfflinePackage(@CurrentUser() u: AuthenticatedUser, @Param('packageId') packageId: string) {
    await this.offline.removeOfflinePackage(u.companyId, u.id, packageId);
    return ok({ removed: true });
  }
}
