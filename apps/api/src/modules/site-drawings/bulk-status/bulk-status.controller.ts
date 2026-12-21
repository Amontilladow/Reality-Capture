import { Body, Controller, Post, Param } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { AuthenticatedUser } from '@engineeringos/types';
import { CurrentUser } from '../../../common/decorators/current-user.decorator';
import { RequireCategoryAction } from '../../../common/decorators/require-category-action.decorator';
import { SafeBulkStatusService } from './bulk-status.service';
import { SafeBulkStatusDto } from './bulk-status.dto';
import { ok } from '../../../common/http/ok-response';

// Own path prefix so it can never be mistaken for a drawing id. Both routes need the same right as changing one
// drawing's status ('approve'); the preview is gated the same way so it cannot be used to probe without it.
@ApiTags('site-drawings')
@ApiBearerAuth()
@Controller('projects/:projectId/site-drawing-bulk-status')
export class SafeBulkStatusController {
  constructor(private readonly svc: SafeBulkStatusService) {}

  @Post('preview')
  @RequireCategoryAction('drawings', 'approve', 'manage_project_records')
  @ApiOperation({ summary: 'Dry run: which selected drawings would change, stay as they are, or be excluded (and why). Writes nothing.' })
  async preview(@CurrentUser() u: AuthenticatedUser, @Param('projectId') pid: string, @Body() dto: SafeBulkStatusDto) {
    return ok(await this.svc.run(u.companyId, pid, u.id, dto, true));
  }

  @Post('apply')
  @RequireCategoryAction('drawings', 'approve', 'manage_project_records')
  @ApiOperation({ summary: 'Set the status on the current revision of every eligible selected drawing, atomically, with per-drawing audit records' })
  async apply(@CurrentUser() u: AuthenticatedUser, @Param('projectId') pid: string, @Body() dto: SafeBulkStatusDto) {
    return ok(await this.svc.run(u.companyId, pid, u.id, dto, false));
  }
}
