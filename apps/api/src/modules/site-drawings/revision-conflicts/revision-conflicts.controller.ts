import { Body, Controller, Get, Param, Patch, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { AuthenticatedUser } from '@engineeringos/types';
import { CurrentUser } from '../../../common/decorators/current-user.decorator';
import { RequireCategoryAction } from '../../../common/decorators/require-category-action.decorator';
import { RevisionConflictsService } from './revision-conflicts.service';
import { ResolveRevisionConflictDto } from '../dto/resolve-revision-conflict.dto';
import { ok } from '../../../common/http/ok-response';

// Registered BEFORE SiteDrawingsController (its GET ':id' would swallow this path).
// Reads follow the module's rule (project-scoped, ungated); a decision needs the same
// 'approve' document-control right as changing a workflow status.
@ApiTags('Site Drawing Hub')
@ApiBearerAuth()
@Controller('projects/:projectId/site-drawings/revision-conflicts')
export class RevisionConflictsController {
  constructor(private readonly svc: RevisionConflictsService) {}

  @Get()
  @ApiOperation({ summary: 'Same drawing number + revision, different content: open conflicts awaiting an authorised decision' })
  async list(@Param('projectId') pid: string, @CurrentUser() u: AuthenticatedUser, @Query('status') status?: string) {
    const s = status === 'OPEN' || status === 'KEPT_EXISTING' || status === 'ACCEPTED_AS_REVISION' ? status : undefined;
    return ok(await this.svc.list(u.companyId, pid, s));
  }

  @Patch(':conflictId')
  @RequireCategoryAction('drawings', 'approve', 'manage_project_records')
  @ApiOperation({ summary: 'Resolve a revision conflict: keep the existing file, or store the incoming one as a revision the reviewer names' })
  async resolve(
    @CurrentUser() u: AuthenticatedUser, @Param('projectId') pid: string, @Param('conflictId') conflictId: string, @Body() dto: ResolveRevisionConflictDto,
  ) {
    return ok(await this.svc.resolve(u.companyId, pid, conflictId, u.id, dto));
  }
}
