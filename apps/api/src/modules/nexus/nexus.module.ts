import { Module } from '@nestjs/common';
import { NexusController } from './nexus.controller';
import { NexusFilesService } from './nexus-files.service';
import { NexusPlanningService } from './nexus-planning.service';
import { NexusBimService } from './nexus-bim.service';
import { NexusQsService } from './nexus-qs.service';
import { NexusStageService } from './nexus-stage.service';
import { NexusBuildingService } from './nexus-building.service';

@Module({
  controllers: [NexusController],
  providers: [NexusFilesService, NexusPlanningService, NexusBimService, NexusQsService, NexusStageService, NexusBuildingService],
})
export class NexusModule {}
