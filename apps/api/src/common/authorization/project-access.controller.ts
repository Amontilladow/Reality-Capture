import { ExternalAccessService } from './external-access.service';
import { Controller, Get, Param } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { AuthenticatedUser } from '@engineeringos/types';
import { CurrentUser } from '../decorators/current-user.decorator';
import { ok } from '../http/ok-response';
import { ProjectCapabilitiesService } from './project-capabilities.service';

@ApiTags('projects')
@ApiBearerAuth()
@Controller('projects/:projectId/my-access')
export class ProjectAccessController {
  constructor(private readonly capabilities: ProjectCapabilitiesService, private readonly external: ExternalAccessService) {}

  @Get('modules')
  @ApiOperation({ summary: 'The modules an outside party may open on this project; null for the main contractor' })
  async modules(@CurrentUser() u: AuthenticatedUser, @Param('projectId') pid: string) {
    return ok(await this.external.forUser(u, pid));
  }

  @Get()
  @ApiOperation({ summary: 'Which write actions the server will accept from the signed-in user on this project' })
  async get(@CurrentUser() u: AuthenticatedUser, @Param('projectId') pid: string) {
    return ok(await this.capabilities.forProject(u, pid));
  }
}
