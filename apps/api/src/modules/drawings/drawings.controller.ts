import { Controller, Get, Post, Patch, Delete, Body, Param, Query, HttpCode, HttpStatus, UseGuards } from '@nestjs/common';
import { ApiTags, ApiBearerAuth, ApiOperation } from '@nestjs/swagger';
import { DrawingsService } from './drawings.service';
import { SetCameraMapDto } from './dto/set-camera-map.dto';
import { CreateDrawingDto } from './dto/create-drawing.dto';
import { GetDrawingUploadUrlDto } from './dto/get-upload-url.dto';
import { LinkCaptureToDrawingDto } from './dto/link-capture.dto';
import { CreatePinDto } from './dto/create-pin.dto';
import { BulkDeleteDto } from '../../common/dto/bulk-delete.dto';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { RequireCategoryAction } from '../../common/decorators/require-category-action.decorator';
import { RequireProjectPermission } from '../../common/decorators/require-project-permission.decorator';
import type { AuthenticatedUser } from '@engineeringos/types';
import { ok } from '../../common/http/ok-response';
import { PlatformOwnerGuard, RealityCapture } from '../../common/platform-owner/platform-owner.guard';

@ApiTags('drawings')
@ApiBearerAuth()
@Controller('projects/:projectId/drawings')
export class DrawingsController {
  constructor(private readonly svc: DrawingsService) {}

  @Post('upload-url')
  @RequireCategoryAction('drawings', 'create', 'manage_project_records')
  @ApiOperation({ summary: 'Get presigned URL for drawing PDF upload' })
  async getUploadUrl(@CurrentUser() u: AuthenticatedUser, @Param('projectId') pid: string, @Body() body: GetDrawingUploadUrlDto) {
    return ok(await this.svc.getUploadUrl(u.companyId, pid, body.filename));
  }

  @Post()
  @RequireCategoryAction('drawings', 'create', 'manage_project_records')
  @ApiOperation({ summary: 'Register a drawing after upload' })
  async create(@CurrentUser() u: AuthenticatedUser, @Param('projectId') pid: string, @Body() dto: CreateDrawingDto) {
    return ok(await this.svc.create(u.companyId, pid, u.id, dto));
  }

  @Get()
  @ApiOperation({ summary: 'List drawings for a project or level' })
  async findAll(@CurrentUser() u: AuthenticatedUser, @Param('projectId') pid: string, @Query('levelId') levelId?: string) {
    return ok(await this.svc.findAll(u.companyId, pid, levelId));
  }

  @Get('pins/search')
  @ApiOperation({ summary: 'Search pins across every drawing in the project (for linking from a BIM element)' })
  async searchProjectPins(@CurrentUser() u: AuthenticatedUser, @Param('projectId') pid: string, @Query('search') search?: string) {
    return ok(await this.svc.searchProjectPins(u.companyId, pid, search));
  }

  @Get(':id')
  @ApiOperation({ summary: 'Get drawing with all linked capture pins' })
  async findOne(@CurrentUser() u: AuthenticatedUser, @Param('projectId') pid: string, @Param('id') id: string) {
    return ok(await this.svc.findOne(u.companyId, pid, id));
  }

  @Get(':id/floor-plan')
  @ApiOperation({ summary: 'Get floor plan data for the viewer — drawing + all capture pins with thumbnails' })
  async getFloorPlanData(@CurrentUser() u: AuthenticatedUser, @Param('projectId') pid: string, @Param('id') id: string) {
    return ok(await this.svc.getFloorPlanData(u.companyId, pid, id));
  }

  @Delete(':id')
  @RequireProjectPermission('manage_project_records')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Delete a drawing and every capture pin placed on it' })
  async deleteDrawing(@CurrentUser() u: AuthenticatedUser, @Param('projectId') pid: string, @Param('id') id: string) {
    await this.svc.delete(u.companyId, pid, id);
    return ok({ message: 'Drawing deleted.' });
  }

  @Patch(':id/camera-map')
  @RealityCapture()
  @UseGuards(PlatformOwnerGuard)
  @RequireCategoryAction('drawings', 'edit', 'manage_project_records')
  @ApiOperation({ summary: 'Add a floor plan to, or remove it from, the Reality Capture camera map' })
  async setCameraMap(@CurrentUser() u: AuthenticatedUser, @Param('projectId') pid: string, @Param('id') id: string, @Body() dto: SetCameraMapDto) {
    return ok(await this.svc.setCameraMap(u.companyId, pid, id, dto.cameraMap));
  }

  @Post('bulk-delete')
  @RequireProjectPermission('manage_project_records')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Delete multiple drawings at once' })
  async bulkDeleteDrawings(@CurrentUser() u: AuthenticatedUser, @Param('projectId') pid: string, @Body() dto: BulkDeleteDto) {
    return ok(await this.svc.bulkDelete(u.companyId, pid, dto.ids));
  }

  @Delete(':id/pins/:locationId')
  @RequireCategoryAction('drawings', 'edit', 'manage_project_records')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Delete a pin from a drawing' })
  async deletePin(@CurrentUser() u: AuthenticatedUser, @Param('projectId') pid: string, @Param('id') id: string, @Param('locationId') locationId: string) {
    await this.svc.deletePin(u.companyId, pid, id, locationId);
    return ok({ message: 'Pin deleted.' });
  }

  @Post(':id/link-capture')
  @RequireCategoryAction('drawings', 'edit', 'manage_project_records')
  @ApiOperation({ summary: 'Place a capture pin on a drawing at normalized (x,y) coordinates' })
  async linkCapture(@CurrentUser() u: AuthenticatedUser, @Param('projectId') pid: string, @Param('id') id: string, @Body() dto: LinkCaptureToDrawingDto) {
    return ok(await this.svc.linkCapture(u.companyId, pid, id, u.id, dto));
  }

  @Delete(':id/captures/:captureId')
  @RequireCategoryAction('drawings', 'edit', 'manage_project_records')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Remove a capture pin from a drawing' })
  async unlinkCapture(@CurrentUser() u: AuthenticatedUser, @Param('projectId') pid: string, @Param('id') id: string, @Param('captureId') cid: string) {
    return ok(await this.svc.unlinkCapture(u.companyId, pid, id, cid));
  }

  @Post(':id/pins')
  @RequireCategoryAction('drawings', 'edit', 'manage_project_records')
  @ApiOperation({ summary: 'Create a pin on a drawing at normalized (x,y) coordinates — no capture required yet' })
  async createPin(@CurrentUser() u: AuthenticatedUser, @Param('projectId') pid: string, @Param('id') id: string, @Body() dto: CreatePinDto) {
    return ok(await this.svc.createPin(u.companyId, pid, id, u.id, dto));
  }

  @Get(':id/pins')
  @ApiOperation({ summary: 'List pins for a drawing — one marker per place, with a capture count and latest thumbnail' })
  async getPins(@CurrentUser() u: AuthenticatedUser, @Param('projectId') pid: string, @Param('id') id: string) {
    return ok(await this.svc.getPins(u.companyId, pid, id));
  }
}