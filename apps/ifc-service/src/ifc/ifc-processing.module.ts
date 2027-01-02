import { Module } from '@nestjs/common';
import { BullModule } from '@nestjs/bull';
import { IFC_PROCESSING_QUEUE } from '@engineeringos/types';
import { IfcProcessingProcessor } from './ifc-processing.processor';
import { IfcParserService } from './ifc-parser.service';
import { IfcFragmentsService } from './ifc-fragments.service';
import { IfcRepositoryService } from './ifc-repository.service';
import { IfcReportService } from './ifc-report.service';
import { IfcEditProcessor } from './ifc-edit.processor';

@Module({
  imports: [
    BullModule.registerQueue({
      name: IFC_PROCESSING_QUEUE,
      // web-ifc runs synchronously, so a large file blocks the event loop and the lock cannot be renewed in time.
      // With Bull's 30 s default, a blocked but healthy import was judged stalled and run a second time.
      // The cost: a worker that really dies is noticed after up to 10 minutes.
      settings: { lockDuration: 10 * 60 * 1000 },
      defaultJobOptions: {
        attempts: 3,
        backoff: { type: 'exponential', delay: 10000 },
        removeOnComplete: 100,
        removeOnFail: 100,
        // Bounds a single parse job's runtime: without this, a structurally
        // pathological (but <500MB) IFC file has no kill switch, and since
        // main.ts runs this worker in the same process as the /health
        // endpoint, an unbounded job can degrade liveness checks for the
        // whole instance.
        timeout: 20 * 60 * 1000,
      },
    }),
  ],
  providers: [IfcProcessingProcessor, IfcEditProcessor, IfcParserService, IfcFragmentsService, IfcRepositoryService, IfcReportService],
})
export class IfcProcessingModule {}
