import {
  Controller, Get, Post, Patch, Delete, Body, Param, Query,
  HttpCode, HttpStatus, BadRequestException, UseGuards,
} from '@nestjs/common';
import { ApiTags, ApiBearerAuth, ApiOperation } from '@nestjs/swagger';
import { CapturesService } from './captures.service';
import { UploadUrlDto } from './dto/upload-url.dto';
import { RegisterCaptureDto } from './dto/register-capture.dto';
import { UpdateCaptureDto } from './dto/update-capture.dto';
import { CreateHotspotDto } from './dto/create-hotspot.dto';
import { SyncCapturesDto } from './dto/sync-captures.dto';
import { BulkDeleteDto } from '../../common/dto/bulk-delete.dto';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { assertRoleNotRefused } from '../../common/authorization/refused-roles';
import { RequireCategoryAction } from '../../common/decorators/require-category-action.decorator';
import { RequireProjectPermission } from '../../common/decorators/require-project-permission.decorator';
import { ListQuery } from '../../common/decorators/list-query.decorator';
import type { AuthenticatedUser, PaginationQuery } from '@engineeringos/types';
import { ProjectAccessService } from '../../common/authorization/project-access.service';
import { PlatformOwnerGuard, RealityCapture } from '../../common/platform-owner/platform-owner.guard';

@ApiTags('captures')
@ApiBearerAuth()
@Controller('projects/:projectId/captures')
export class CapturesController {
  constructor(private readonly svc: CapturesService) {}

  // Evidence photos: anyone who may raise an issue may upload the photos for it (OR the old grant, so nothing is
  // narrowed). Editing or deleting captures stays on manage_project_records.
  @Post('upload-url')
  @RequireCategoryAction('issues_snags', 'create', 'manage_project_records')
  @ApiOperation({ summary: 'Get a presigned S3 URL for direct browser/mobile upload' })
  async getUploadUrl(
    @CurrentUser() u: AuthenticatedUser,
    @Param('projectId') pid: string,
    @Body() dto: UploadUrlDto,
  ) {
    return ok(await this.svc.getUploadUrl(u.companyId, pid, dto));
  }

  @Post()
  @RequireCategoryAction('issues_snags', 'create', 'manage_project_records')
  @ApiOperation({ summary: 'Register a capture after direct upload to S3 completes' })
  async register(
    @CurrentUser() u: AuthenticatedUser,
    @Param('projectId') pid: string,
    @Body() dto: RegisterCaptureDto,
  ) {
    if ((dto.origin ?? 'site') === 'site') assertRoleNotRefused(u, 'capturesCreate');
    return ok(await this.svc.register(u.companyId, pid, u.id, dto));
  }

  @Get()
  @ApiOperation({ summary: 'List captures for a project (paginated, filterable)' })
  async findAll(
    @CurrentUser() u: AuthenticatedUser,
    @Param('projectId') pid: string,
    @ListQuery() query: PaginationQuery & { locationId?: string; levelId?: string; buildingId?: string; phase?: string; captureType?: string; origin?: string; unassigned?: string },
  ) {
    const result = await this.svc.findAll(u.companyId, pid, query);
    return paginatedResponse(result);
  }

  // Declared before ':id' so "locations" is never read as a capture id.
  @Get('locations')
  @RealityCapture()
  @UseGuards(PlatformOwnerGuard)
  @ApiOperation({ summary: 'Rooms and camera pins that captures can be assigned to' })
  async locations(@CurrentUser() u: AuthenticatedUser, @Param('projectId') pid: string) {
    return ok(await this.svc.listLocations(u.companyId, pid));
  }

  @Get(':id')
  @ApiOperation({ summary: 'Get full capture detail including renditions and hotspots' })
  async findOne(@CurrentUser() u: AuthenticatedUser, @Param('projectId') pid: string, @Param('id') id: string) {
    return ok(await this.svc.findOne(u.companyId, pid, id));
  }

  @Patch(':id')
  @RequireProjectPermission('manage_project_records')
  @ApiOperation({ summary: 'Update capture metadata' })
  async update(
    @CurrentUser() u: AuthenticatedUser,
    @Param('projectId') pid: string,
    @Param('id') id: string,
    @Body() dto: UpdateCaptureDto,
  ) {
    if (dto.origin === 'site') assertRoleNotRefused(u, 'capturesCreate');
    return ok(await this.svc.update(u.companyId, pid, id, dto));
  }

  @Delete(':id')
  @RequireProjectPermission('manage_project_records')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Delete a capture and all its renditions from storage' })
  async delete(@CurrentUser() u: AuthenticatedUser, @Param('projectId') pid: string, @Param('id') id: string) {
    return ok(await this.svc.delete(u.companyId, pid, id));
  }

  // Registered before ':id' is reached by routing only because Nest matches
  // literal segments first; still declared here, ahead of the other :id
  // routes, so it reads in the same order it matches.
  @Post('bulk-delete')
  @RequireProjectPermission('manage_project_records')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Delete multiple captures (and their renditions) at once' })
  async bulkDelete(@CurrentUser() u: AuthenticatedUser, @Param('projectId') pid: string, @Body() dto: BulkDeleteDto) {
    return ok(await this.svc.bulkDelete(u.companyId, pid, dto.ids));
  }

  // ── Hotspots ──────────────────────────────────────────────────────────────
  @Post(':id/hotspots')
  @RequireProjectPermission('manage_project_records')
  @ApiOperation({ summary: 'Add a hotspot to a 360° capture' })
  async createHotspot(@CurrentUser() u: AuthenticatedUser, @Param('projectId') pid: string, @Param('id') id: string, @Body() dto: CreateHotspotDto) {
    return ok(await this.svc.createHotspot(u.companyId, pid, id, u.id, dto));
  }

  @Patch(':id/hotspots/:hid')
  @RequireProjectPermission('manage_project_records')
  async updateHotspot(@CurrentUser() u: AuthenticatedUser, @Param('projectId') pid: string, @Param('id') id: string, @Param('hid') hid: string, @Body() dto: Partial<CreateHotspotDto>) {
    return ok(await this.svc.updateHotspot(u.companyId, pid, id, hid, dto));
  }

  @Delete(':id/hotspots/:hid')
  @RequireProjectPermission('manage_project_records')
  @HttpCode(HttpStatus.OK)
  async deleteHotspot(@CurrentUser() u: AuthenticatedUser, @Param('projectId') pid: string, @Param('id') id: string, @Param('hid') hid: string) {
    return ok(await this.svc.deleteHotspot(u.companyId, pid, id, hid));
  }

  // ── Viewer ────────────────────────────────────────────────────────────────
  @Get('viewer/:locationId')
  @ApiOperation({ summary: 'Get all ready captures at a location for the 360° viewer' })
  async getViewerData(@CurrentUser() u: AuthenticatedUser, @Param('projectId') pid: string, @Param('locationId') lid: string) {
    return ok(await this.svc.getViewerData(u.companyId, pid, lid));
  }
}

// Mobile sync endpoint: separate controller path (not under /projects/:id).
// ProjectAccessGuard only sees :projectId in the path, so this route checks
// project membership itself, with the same rule and rollout mode.
import { Controller as Ctrl2 } from '@nestjs/common';
import { paginatedResponse } from '../../common/http/paginated-response';
import { ok } from '../../common/http/ok-response';

@ApiTags('captures')
@ApiBearerAuth()
@Ctrl2('captures')
export class CapturesSyncController {
  constructor(
    private readonly svc: CapturesService,
    private readonly access: ProjectAccessService,
  ) {}

  @Post('sync')
  @ApiOperation({ summary: 'Batch upload captures from the mobile offline queue' })
  async sync(
    @CurrentUser() u: AuthenticatedUser,
    @Query('projectId') projectId: string,
    @Body() dto: SyncCapturesDto,
  ) {
    assertRoleNotRefused(u, 'capturesCreate');
    if (!projectId) {
      throw new BadRequestException({ code: 'PROJECT_ID_REQUIRED', message: 'projectId is required.' });
    }
    await this.access.assertProjectAccess(u, projectId, 'POST /captures/sync');
    return ok(await this.svc.syncFromMobile(u.companyId, projectId, u.id, dto));
  }
}