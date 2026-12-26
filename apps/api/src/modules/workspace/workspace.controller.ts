import { Controller, Get, Post, Patch, Delete, Body, Param, Query, ParseUUIDPipe, BadRequestException } from '@nestjs/common';
import { CreateTodayDeferralDto } from './dto/today-deferral.dto';
import { TodayDeferralsService } from './today-deferrals.service';
import { ApiTags, ApiBearerAuth, ApiOperation } from '@nestjs/swagger';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import type { AuthenticatedUser } from '@engineeringos/types';
import { WorkspaceService } from './workspace.service';
import { WorkspacePreferencesService } from './workspace-preferences.service';
import { WorkspaceTasksService } from './workspace-tasks.service';
import { WorkspaceSavedItemsService } from './workspace-saved-items.service';
import { WorkspaceSearchService } from './workspace-search.service';
import { ProjectAccessService } from '../../common/authorization/project-access.service';
import { CommandCenterService } from './command-center.service';
import { CreateUserTaskDto, UpdateUserTaskDto, SaveItemDto, UpdatePreferencesDto, CreateTaskUpdateDto, SAVE_TYPES } from './dto/workspace.dto';
import { ok } from '../../common/http/ok-response';

// The caller's own workspace. Every route acts on the authenticated user
// only; there is no user id parameter anywhere, so one user can never read
// or change another's tasks, saved items or preferences.
@ApiTags('workspace')
@ApiBearerAuth()
@Controller('me')
export class WorkspaceController {
  constructor(
    private readonly svc: WorkspaceService,
    private readonly access: ProjectAccessService,
    private readonly deferrals: TodayDeferralsService,
    private readonly preferences: WorkspacePreferencesService,
    private readonly tasks: WorkspaceTasksService,
    private readonly saved: WorkspaceSavedItemsService,
    private readonly searchService: WorkspaceSearchService,
  ) {}

  @Get('preferences')
  async getPreferences(@CurrentUser() u: AuthenticatedUser) {
    return ok(await this.preferences.getPreferences(u.companyId, u.id, u.companyRole));
  }

  @Patch('preferences')
  async updatePreferences(@CurrentUser() u: AuthenticatedUser, @Body() dto: UpdatePreferencesDto) {
    return ok(await this.preferences.updatePreferences(u.companyId, u.id, dto, u.companyRole));
  }

  @Get('tasks')
  async listTasks(@CurrentUser() u: AuthenticatedUser, @Query('status') status?: string, @Query('kind') kind?: string, @Query('projectId') projectId?: string) {
    await this.access.assertProjectAccess(u, projectId || undefined, 'GET /me/tasks');
    return ok(await this.tasks.listTasks(u.companyId, u.id, { status, kind, projectId: projectId || undefined }));
  }

  @Post('tasks')
  async createTask(@CurrentUser() u: AuthenticatedUser, @Body() dto: CreateUserTaskDto) {
    await this.access.assertProjectAccess(u, dto.projectId, 'POST /me/tasks');
    return ok(await this.tasks.createTask(u.companyId, u.id, dto, u.companyRole));
  }

  @Patch('tasks/:id')
  async updateTask(@CurrentUser() u: AuthenticatedUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateUserTaskDto) {
    await this.access.assertProjectAccess(u, dto.projectId, 'PATCH /me/tasks/:id');
    return ok(await this.tasks.updateTask(u.companyId, u.id, id, dto, u.companyRole));
  }

  // The answer and status history of a task: the person doing it, the person who assigned it, and (for a task on a
  // project) the Technical Manager and Super Admin who can open that project.
  @Get('tasks/:id/updates')
  async taskUpdates(@CurrentUser() u: AuthenticatedUser, @Param('id', ParseUUIDPipe) id: string) {
    return ok(await this.tasks.listTaskUpdates(u.companyId, u.id, u.companyRole, id));
  }

  // Post an answer and/or a status. The person a task was given to reports on it here instead of editing it.
  @Post('tasks/:id/updates')
  async addTaskUpdate(@CurrentUser() u: AuthenticatedUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: CreateTaskUpdateDto) {
    return ok(await this.tasks.addTaskUpdate(u.companyId, u.id, id, dto));
  }

  // Every task on a project (Technical Manager and Super Admin only; the role is checked in the service).
  @Get('project-tasks')
  @ApiOperation({ summary: 'Every task on a project, for the Technical Manager and the Super Admin' })
  async projectTasks(@CurrentUser() u: AuthenticatedUser, @Query('projectId') projectId?: string, @Query('status') status?: string) {
    await this.access.assertProjectAccess(u, projectId || undefined, 'GET /me/project-tasks');
    return ok(await this.tasks.listProjectTasks(u.companyId, u.id, u.companyRole, { projectId: projectId || undefined, status }));
  }

  @Delete('tasks/:id')
  async deleteTask(@CurrentUser() u: AuthenticatedUser, @Param('id', ParseUUIDPipe) id: string) {
    return ok(await this.tasks.deleteTask(u.companyId, u.id, id));
  }

  @Get('saved')
  async listSaved(@CurrentUser() u: AuthenticatedUser) {
    return ok(await this.saved.listSaved(u.companyId, u.id));
  }

  @Post('saved')
  async save(@CurrentUser() u: AuthenticatedUser, @Body() dto: SaveItemDto) {
    return ok(await this.saved.saveItem(u.companyId, u.id, dto));
  }

  @Delete('saved/:itemType/:itemId')
  async unsave(@CurrentUser() u: AuthenticatedUser, @Param('itemType') itemType: string, @Param('itemId', ParseUUIDPipe) itemId: string) {
    if (!SAVE_TYPES.includes(itemType)) throw new BadRequestException('Unknown item type');
    return ok(await this.saved.removeSaved(u.companyId, u.id, itemType, itemId));
  }

  @Get('agenda')
  @ApiOperation({ summary: 'Calendar items between two dates (YYYY-MM-DD), in the caller\'s time zone' })
  async agenda(@CurrentUser() u: AuthenticatedUser, @Query('from') from: string, @Query('to') to: string, @Query('projectId') projectId?: string, @Query('tz') tz?: string) {
    await this.access.assertProjectAccess(u, projectId || undefined, 'GET /me/agenda');
    return ok(await this.svc.agenda(u.companyId, u.id, { from, to, projectId: projectId || undefined, tz }));
  }

  // Today board: the caller's own "can't make it" decisions. Never changes an
  // external calendar; there is no user id parameter, so only the caller's own.
  @Get('today-deferrals')
  async todayDeferrals(@CurrentUser() u: AuthenticatedUser, @Query('date') date: string) {
    return ok(await this.deferrals.list(u.companyId, u.id, date));
  }

  @Post('today-deferrals')
  async deferToday(@CurrentUser() u: AuthenticatedUser, @Body() dto: CreateTodayDeferralDto) {
    return ok(await this.deferrals.create(u.companyId, u.id, dto));
  }

  @Delete('today-deferrals/:id')
  async undoDeferral(@CurrentUser() u: AuthenticatedUser, @Param('id', ParseUUIDPipe) id: string) {
    return ok(await this.deferrals.undo(u.companyId, u.id, id));
  }

  @Get('priorities')
  @ApiOperation({ summary: "Today's priorities, ranked by documented rules" })
  async priorities(@CurrentUser() u: AuthenticatedUser, @Query('projectId') projectId?: string, @Query('tz') tz?: string, @Query('limit') limit?: string) {
    await this.access.assertProjectAccess(u, projectId || undefined, 'GET /me/priorities');
    const n = Math.min(Math.max(parseInt(limit ?? '7', 10) || 7, 1), 50);
    return ok(await this.svc.priorities(u.companyId, u.id, tz, projectId || undefined, n));
  }

  @Get('workspace')
  async workspace(@CurrentUser() u: AuthenticatedUser, @Query('projectId') projectId?: string, @Query('tz') tz?: string) {
    await this.access.assertProjectAccess(u, projectId || undefined, 'GET /me/workspace');
    return ok(await this.svc.workspace(u.companyId, u.id, tz, projectId || undefined));
  }

  @Get('search')
  async search(@CurrentUser() u: AuthenticatedUser, @Query('q') q = '') {
    return ok(await this.searchService.search(u.companyId, u.id, q.slice(0, 100), u.companyRole));
  }
}

// Connect the user's own Google or Outlook calendar (read-only), so their
// meetings show on My calendar. Tokens are stored encrypted, per user, in
// the same table the Workforce Google connection uses.
// Under /projects/:projectId so every project guard applies unchanged.
@ApiTags('workspace')
@ApiBearerAuth()
@Controller('projects/:projectId/command-center')
export class CommandCenterController {
  constructor(private readonly svc: CommandCenterService) {}

  @Get()
  async summary(@CurrentUser() u: AuthenticatedUser, @Param('projectId', ParseUUIDPipe) projectId: string, @Query('tz') tz?: string) {
    return ok(await this.svc.summary(u.companyId, u.id, projectId, tz));
  }
}
