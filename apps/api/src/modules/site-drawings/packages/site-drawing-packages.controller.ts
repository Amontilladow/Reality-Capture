import { Body, Controller, Get, Param, Patch, Post, Put } from '@nestjs/common';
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
  constructor(private readonly svc: SiteDrawingPackagesService) {}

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
}
