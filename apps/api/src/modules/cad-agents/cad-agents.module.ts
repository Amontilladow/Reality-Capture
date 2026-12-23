import { CadAdminAccessGuard } from './cad-admin-access.guard';
import { Module } from '@nestjs/common';
import { CadAdminController } from './cad-admin.controller';
import { CadAgentApiController } from './cad-agent-api.controller';
import { CadAgentAuthGuard } from './cad-agent-auth.guard';
import { CadAgentsService } from './cad-agents.service';
import { CadJobsController } from './cad-jobs.controller';
import { CadJobsService } from './cad-jobs.service';
import { CadSweeperService } from './cad-sweeper.service';

// M4OS Automated AutoCAD Agent (see docs/cad-agent/README.md). Separate from the Workforce Intelligence
// agent in every respect: own tables, own device credential, own permissions, no activity data.
@Module({
  controllers: [CadAgentApiController, CadAdminController, CadJobsController],
  providers: [CadAgentsService, CadJobsService, CadAgentAuthGuard, CadAdminAccessGuard, CadSweeperService],
  exports: [CadJobsService],
})
export class CadAgentsModule {}
