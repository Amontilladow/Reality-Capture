import { Module } from '@nestjs/common';
import { BullModule } from '@nestjs/bull';
import { GisPrepController } from './gis-prep.controller';
import { GisPrepService } from './gis-prep.service';
import { GisPrepProcessor } from './gis-prep.processor';
import { CadAgentsModule } from '../cad-agents/cad-agents.module';

@Module({
  imports: [
    CadAgentsModule,
    BullModule.registerQueue({
      name: 'gis-prep',
      defaultJobOptions: {
        attempts: 3,
        backoff: { type: 'exponential', delay: 10000 },
      },
    }),
  ],
  controllers: [GisPrepController],
  providers: [GisPrepService, GisPrepProcessor],
})
export class GisPrepModule {}
