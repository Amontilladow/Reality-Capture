import { Body, Controller, ForbiddenException, Get, Param, Patch, Post, Put, Res, StreamableFile } from '@nestjs/common';
import type { Response } from 'express';
import { canDownloadDrawingPdfByRole } from '@engineeringos/types';
import { SiteDrawingDownloadsService } from '../site-drawing-downloads.service';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { AuthenticatedUser, PaginationQuery } from '@engineeringos/types';
import { CurrentUser } from '../../../common/decorators/current-user.decorator';
import { RequireCategoryAction } from '../../../common/decorators/require-category-action.decorator';
import { SiteDrawingPackagesService } from './site-drawing-packages.service';
import { CreatePackageCategoryDto, SetDrawingPackageDetailsDto, UpdatePackageCategoryDto } from '../dto/package.dto';
import type { PackageViewFilters } from './package-grouping';
import { ok } from '../../../common/http/ok-response';
import { ListQuery } from '../../../common/decorators/list-query.decorator';

type PackageListQuery = PaginationQuery & {
  discipline?: string; workflowStatus?: string; revision?: string;
  uploadedFrom?: string; uploadedTo?: string; categoryId?: string;
};

// Package view of the Site Drawing Hub. Own path prefix (not nested under site-drawings/:id) so it can never be
// mistaken for a drawing id. Reads are ungated like the register; the two writes (name/category) need the same
// 'edit' right as correcting a drawing's details.
@ApiTags('site-drawings')
@ApiBearerAuth()
@Controller('projects/:projectId/site-drawing-packages')
export class SiteDrawingPackagesController {
  constructor(private readonly svc: SiteDrawingPackagesService, private readonly downloads: SiteDrawingDownloadsService) {}

  private filters(q: PackageListQuery): PackageViewFilters {
    return {
      search: q.search, discipline: q.discipline || undefined, workflowStatus: q.workflowStatus || undefined,
      revision: q.revision || undefined, uploadedFrom: q.uploadedFrom || undefined, uploadedTo: q.uploadedTo || undefined,
      categoryId: q.categoryId || undefined,
    };
  }

  @Get()
  @ApiOperation({ summary: 'Packages (one per upload) with drawing counts and an honest status roll-up' })
  async list(
    @CurrentUser() u: AuthenticatedUser, @Param('projectId') pid: string, @ListQuery() q: PackageListQuery,
  ) {
    const result = await this.svc.listPackages(u.companyId, pid, this.filters(q), q.page, q.perPage);
    return { data: result.packages, meta: { total: result.total, metadataAvailable: result.metadataAvailable }, error: null };
  }

  @Get('categories')
  @ApiOperation({ summary: 'The company\'s package categories' })
  async categories(@CurrentUser() u: AuthenticatedUser, @Param('projectId') _pid: string) {
    return ok(await this.svc.listCategories(u.companyId));
  }

  @Post('categories')
  @RequireCategoryAction('drawings', 'edit', 'manage_project_records')
  @ApiOperation({ summary: 'Add a package category' })
  async createCategory(@CurrentUser() u: AuthenticatedUser, @Param('projectId') _pid: string, @Body() dto: CreatePackageCategoryDto) {
    return ok(await this.svc.createCategory(u.companyId, dto.name, dto.groupName));
  }

  @Patch('categories/:categoryId')
  @RequireCategoryAction('drawings', 'edit', 'manage_project_records')
  @ApiOperation({ summary: 'Rename, regroup or switch off a package category' })
  async updateCategory(
    @CurrentUser() u: AuthenticatedUser, @Param('projectId') _pid: string, @Param('categoryId') categoryId: string, @Body() dto: UpdatePackageCategoryDto,
  ) {
    return ok(await this.svc.updateCategory(u.companyId, categoryId, dto));
  }

  @Put('by-batch/:batchId')
  @RequireCategoryAction('drawings', 'edit', 'manage_project_records')
  @ApiOperation({ summary: 'Set the optional name and category of the package made by one upload' })
  async setDetails(
    @CurrentUser() u: AuthenticatedUser, @Param('projectId') pid: string, @Param('batchId') batchId: string, @Body() dto: SetDrawingPackageDetailsDto,
  ) {
    return ok(await this.svc.setPackageDetails(u.companyId, pid, u.id, batchId, dto));
  }

  @Get(':key/drawings')
  @ApiOperation({ summary: 'The drawings of one package (same rows as the flat register)' })
  async drawings(
    @CurrentUser() u: AuthenticatedUser, @Param('projectId') pid: string, @Param('key') key: string, @ListQuery() q: PackageListQuery,
  ) {
    const r = await this.svc.listPackageDrawings(u.companyId, pid, key, this.filters(q), q.page, q.perPage);
    return { data: r.drawings, meta: { total: r.total, packageName: r.packageName }, error: null };
  }

  // The whole package as one PDF, merged on the server with no further step (same idea as the RFI PDF that appends
  // its attachments). Same people as the drawing "Download PDF" button; each page is that button's stamped copy.
  // Anything left out is listed on the contents page and in X-Export-Warnings.
  @Get(':key/merged-pdf')
  @ApiOperation({ summary: 'Download every drawing of one package as a single merged, stamped PDF' })
  async mergedPdf(
    @CurrentUser() u: AuthenticatedUser, @Param('projectId') pid: string, @Param('key') key: string, @Res({ passthrough: true }) res: Response,
  ) {
    if (!canDownloadDrawingPdfByRole(u.companyRole)) {
      throw new ForbiddenException({ code: 'INSUFFICIENT_CATEGORY_PERMISSION', message: 'Your role cannot download drawing PDFs.' });
    }
    const { ids, packageName } = await this.svc.packageForMergedDownload(u.companyId, pid, key);
    const { buffer, filename, excluded } = await this.downloads.mergedPdfCurrent(u.companyId, pid, u.id, ids, packageName, u.companyRole);
    res.set({
      'Content-Type': 'application/pdf',
      'Content-Disposition': `attachment; filename="${filename}"`,
      'Access-Control-Expose-Headers': 'X-Export-Warnings, Content-Disposition',
      ...(excluded.length ? { 'X-Export-Warnings': encodeURIComponent(JSON.stringify(excluded.map((e) => `${e.label}: ${e.reason}`))) } : {}),
    });
    return new StreamableFile(buffer);
  }
}
