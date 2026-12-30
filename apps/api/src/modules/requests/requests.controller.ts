import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Patch, Post, Put, Query, Res, StreamableFile } from '@nestjs/common';
import type { Response } from 'express';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import type { AuthenticatedUser } from '@engineeringos/types';
import { RequestsService } from './requests.service';
import { IT_BUNDLES, IT_ITEMS, LEAVE_TYPES, TEAMS } from './request-rules';
import { CreateRequestDto, CreateTypeDto, SignatureDto, DecisionDto, EditRequestDto, HrDataDto, ProfileDto, ProjectDirectorsDto, RoleHoldersDto, UpdateTypeDto } from './dto/requests.dto';
import { ok } from '../../common/http/ok-response';

// Company requests (leave, IT service, future types). Authorisation is decided in the service from the
// request's own approval steps; no route takes a user id for "who is acting".
@ApiTags('requests')
@ApiBearerAuth()
@Controller('requests')
export class RequestsController {
  constructor(private readonly svc: RequestsService) {}

  @Get('meta')
  async meta(@CurrentUser() u: AuthenticatedUser) {
    return ok({ types: await this.svc.listTypes(u), leaveTypes: LEAVE_TYPES, itItems: IT_ITEMS, itBundles: IT_BUNDLES, teams: TEAMS, myRoles: await this.svc.myRoles(u) });
  }

  @Get('mine') async mine(@CurrentUser() u: AuthenticatedUser, @Query('team') team?: string) { return ok(await this.svc.listMine(u, team)); }
  @Get('inbox') async inbox(@CurrentUser() u: AuthenticatedUser, @Query('team') team?: string) { return ok(await this.svc.inbox(u, team)); }

  @Get('all') async all(@CurrentUser() u: AuthenticatedUser, @Query('team') team?: string) { return ok(await this.svc.listAll(u, team)); }

  @Get('admin/roles') async roles(@CurrentUser() u: AuthenticatedUser) { return ok(await this.svc.listRoleHolders(u)); }
  @Put('admin/roles/:roleKey')
  async setRole(@CurrentUser() u: AuthenticatedUser, @Param('roleKey') roleKey: string, @Body() dto: RoleHoldersDto) {
    return ok(await this.svc.setRoleHolders(u, roleKey, dto.emails));
  }
  @Get('admin/projects/:projectId/directors')
  async directors(@CurrentUser() u: AuthenticatedUser, @Param('projectId', ParseUUIDPipe) projectId: string) {
    return ok(await this.svc.getProjectDirectors(u, projectId));
  }
  @Put('admin/projects/:projectId/directors')
  async setDirectors(@CurrentUser() u: AuthenticatedUser, @Param('projectId', ParseUUIDPipe) projectId: string, @Body() dto: ProjectDirectorsDto) {
    return ok(await this.svc.setProjectDirectors(u, projectId, dto.userIds));
  }
  @Post('admin/types') async createType(@CurrentUser() u: AuthenticatedUser, @Body() dto: CreateTypeDto) { return ok(await this.svc.createType(u, dto)); }
  @Patch('admin/types/:id')
  async updateType(@CurrentUser() u: AuthenticatedUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateTypeDto) {
    return ok(await this.svc.updateType(u, id, dto));
  }
  @Get('profiles/:userId')
  async profile(@CurrentUser() u: AuthenticatedUser, @Param('userId', ParseUUIDPipe) userId: string) { return ok(await this.svc.getProfile(u, userId)); }
  @Put('profiles/:userId')
  async setProfile(@CurrentUser() u: AuthenticatedUser, @Param('userId', ParseUUIDPipe) userId: string, @Body() dto: ProfileDto) {
    return ok(await this.svc.upsertProfile(u, userId, dto));
  }

  @Get('signature') async signature(@CurrentUser() u: AuthenticatedUser) { return ok(await this.svc.getSignature(u)); }
  @Put('signature') async setSignature(@CurrentUser() u: AuthenticatedUser, @Body() dto: SignatureDto) { return ok(await this.svc.setSignature(u, dto.dataUrl)); }
  @Delete('signature') async removeSignature(@CurrentUser() u: AuthenticatedUser) { return ok(await this.svc.removeSignature(u)); }

  @Post() async create(@CurrentUser() u: AuthenticatedUser, @Body() dto: CreateRequestDto) { return ok(await this.svc.create(u, dto)); }
  @Get(':id/pdf')
  async pdf(@CurrentUser() u: AuthenticatedUser, @Param('id', ParseUUIDPipe) id: string, @Res({ passthrough: true }) res: Response) {
    const { buffer, filename } = await this.svc.pdf(u, id);
    res.set({ 'Content-Type': 'application/pdf', 'Content-Disposition': `attachment; filename="${filename}"` });
    return new StreamableFile(buffer);
  }
  @Get(':id') async get(@CurrentUser() u: AuthenticatedUser, @Param('id', ParseUUIDPipe) id: string) { return ok(await this.svc.get(u, id)); }
  @Patch(':id') async edit(@CurrentUser() u: AuthenticatedUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: EditRequestDto) { return ok(await this.svc.editData(u, id, dto.data)); }
  @Post(':id/cancel') async cancel(@CurrentUser() u: AuthenticatedUser, @Param('id', ParseUUIDPipe) id: string) { return ok(await this.svc.cancel(u, id)); }
  @Patch(':id/hr') async hr(@CurrentUser() u: AuthenticatedUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: HrDataDto) { return ok(await this.svc.updateHrData(u, id, dto.hr)); }
  @Post(':id/steps/:stepId/approve')
  async approve(@CurrentUser() u: AuthenticatedUser, @Param('id', ParseUUIDPipe) id: string, @Param('stepId', ParseUUIDPipe) stepId: string, @Body() dto: DecisionDto) {
    return ok(await this.svc.decide(u, id, stepId, 'approve', dto));
  }
  @Post(':id/steps/:stepId/reject')
  async reject(@CurrentUser() u: AuthenticatedUser, @Param('id', ParseUUIDPipe) id: string, @Param('stepId', ParseUUIDPipe) stepId: string, @Body() dto: DecisionDto) {
    return ok(await this.svc.decide(u, id, stepId, 'reject', dto));
  }
}
