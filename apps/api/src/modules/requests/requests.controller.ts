import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Patch, Post, Put, Query, Res, StreamableFile } from '@nestjs/common';
import type { Response } from 'express';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import type { AuthenticatedUser } from '@engineeringos/types';
import { RequestsService } from './requests.service';
import { IT_BUNDLES, IT_ITEMS, LEAVE_TYPES, TEAMS } from './request-rules';
import { CreateRequestDto, CreateTypeDto, SignatureDto, DecisionDto, EditRequestDto, HrDataDto, ProfileDto, ProjectDirectorsDto, RoleHoldersDto, UpdateTypeDto } from './dto/requests.dto';

// Company requests (leave, IT service, future types). Authorisation is decided in the service from the
// request's own approval steps; no route takes a user id for "who is acting".
@ApiTags('requests')
@ApiBearerAuth()
@Controller('requests')
export class RequestsController {
  constructor(private readonly svc: RequestsService) {}

  @Get('meta')
  async meta(@CurrentUser() u: AuthenticatedUser) {
    return { data: { types: await this.svc.listTypes(u), leaveTypes: LEAVE_TYPES, itItems: IT_ITEMS, itBundles: IT_BUNDLES, teams: TEAMS, myRoles: await this.svc.myRoles(u) }, error: null };
  }

  @Get('mine') async mine(@CurrentUser() u: AuthenticatedUser, @Query('team') team?: string) { return { data: await this.svc.listMine(u, team), error: null }; }
  @Get('inbox') async inbox(@CurrentUser() u: AuthenticatedUser, @Query('team') team?: string) { return { data: await this.svc.inbox(u, team), error: null }; }

  @Get('admin/roles') async roles(@CurrentUser() u: AuthenticatedUser) { return { data: await this.svc.listRoleHolders(u), error: null }; }
  @Put('admin/roles/:roleKey')
  async setRole(@CurrentUser() u: AuthenticatedUser, @Param('roleKey') roleKey: string, @Body() dto: RoleHoldersDto) {
    return { data: await this.svc.setRoleHolders(u, roleKey, dto.emails), error: null };
  }
  @Get('admin/projects/:projectId/directors')
  async directors(@CurrentUser() u: AuthenticatedUser, @Param('projectId', ParseUUIDPipe) projectId: string) {
    return { data: await this.svc.getProjectDirectors(u, projectId), error: null };
  }
  @Put('admin/projects/:projectId/directors')
  async setDirectors(@CurrentUser() u: AuthenticatedUser, @Param('projectId', ParseUUIDPipe) projectId: string, @Body() dto: ProjectDirectorsDto) {
    return { data: await this.svc.setProjectDirectors(u, projectId, dto.userIds), error: null };
  }
  @Post('admin/types') async createType(@CurrentUser() u: AuthenticatedUser, @Body() dto: CreateTypeDto) { return { data: await this.svc.createType(u, dto), error: null }; }
  @Patch('admin/types/:id')
  async updateType(@CurrentUser() u: AuthenticatedUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateTypeDto) {
    return { data: await this.svc.updateType(u, id, dto), error: null };
  }
  @Get('profiles/:userId')
  async profile(@CurrentUser() u: AuthenticatedUser, @Param('userId', ParseUUIDPipe) userId: string) { return { data: await this.svc.getProfile(u, userId), error: null }; }
  @Put('profiles/:userId')
  async setProfile(@CurrentUser() u: AuthenticatedUser, @Param('userId', ParseUUIDPipe) userId: string, @Body() dto: ProfileDto) {
    return { data: await this.svc.upsertProfile(u, userId, dto as Record<string, unknown>), error: null };
  }

  @Get('signature') async signature(@CurrentUser() u: AuthenticatedUser) { return { data: await this.svc.getSignature(u), error: null }; }
  @Put('signature') async setSignature(@CurrentUser() u: AuthenticatedUser, @Body() dto: SignatureDto) { return { data: await this.svc.setSignature(u, dto.dataUrl), error: null }; }
  @Delete('signature') async removeSignature(@CurrentUser() u: AuthenticatedUser) { return { data: await this.svc.removeSignature(u), error: null }; }

  @Post() async create(@CurrentUser() u: AuthenticatedUser, @Body() dto: CreateRequestDto) { return { data: await this.svc.create(u, dto), error: null }; }
  @Get(':id/pdf')
  async pdf(@CurrentUser() u: AuthenticatedUser, @Param('id', ParseUUIDPipe) id: string, @Res({ passthrough: true }) res: Response) {
    const { buffer, filename } = await this.svc.pdf(u, id);
    res.set({ 'Content-Type': 'application/pdf', 'Content-Disposition': `attachment; filename="${filename}"` });
    return new StreamableFile(buffer);
  }
  @Get(':id') async get(@CurrentUser() u: AuthenticatedUser, @Param('id', ParseUUIDPipe) id: string) { return { data: await this.svc.get(u, id), error: null }; }
  @Patch(':id') async edit(@CurrentUser() u: AuthenticatedUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: EditRequestDto) { return { data: await this.svc.editData(u, id, dto.data), error: null }; }
  @Post(':id/cancel') async cancel(@CurrentUser() u: AuthenticatedUser, @Param('id', ParseUUIDPipe) id: string) { return { data: await this.svc.cancel(u, id), error: null }; }
  @Patch(':id/hr') async hr(@CurrentUser() u: AuthenticatedUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: HrDataDto) { return { data: await this.svc.updateHrData(u, id, dto.hr), error: null }; }
  @Post(':id/steps/:stepId/approve')
  async approve(@CurrentUser() u: AuthenticatedUser, @Param('id', ParseUUIDPipe) id: string, @Param('stepId', ParseUUIDPipe) stepId: string, @Body() dto: DecisionDto) {
    return { data: await this.svc.decide(u, id, stepId, 'approve', dto), error: null };
  }
  @Post(':id/steps/:stepId/reject')
  async reject(@CurrentUser() u: AuthenticatedUser, @Param('id', ParseUUIDPipe) id: string, @Param('stepId', ParseUUIDPipe) stepId: string, @Body() dto: DecisionDto) {
    return { data: await this.svc.decide(u, id, stepId, 'reject', dto), error: null };
  }
}
