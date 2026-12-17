import { OnModuleInit, Logger } from '@nestjs/common';
import { InjectQueue, Process, Processor } from '@nestjs/bull';
import type { Job, Queue } from 'bull';
import { DrawingChangeNotificationService } from '../drawing-change-notification.service';
import { DRAWING_EVENTS_FLUSH_JOB, DRAWING_EVENTS_QUEUE, DRAWING_EVENTS_SWEEP_JOB, type DrawingEventsFlushJobData } from '../notification-whatsapp.constants';
import { errorMessage } from '../../../common/exceptions/error-message';

// Thin Bull wrapper: all logic (and all tests) live in DrawingChangeNotificationService.
//   flush : an operation just committed; process its events now (one batch, or the unbatched ones).
//   sweep : every minute; picks up anything a lost job, a crash or an outage left behind. The outbox table is
//           the source of truth, so a missed job delays a notification but can never lose one.
// concurrency 1 keeps a bulk import from fanning many workers out against the same project.
@Processor(DRAWING_EVENTS_QUEUE)
export class DrawingChangeEventsProcessor implements OnModuleInit {
  private readonly logger = new Logger(DrawingChangeEventsProcessor.name);

  constructor(
    private readonly svc: DrawingChangeNotificationService,
    @InjectQueue(DRAWING_EVENTS_QUEUE) private readonly queue: Queue,
  ) {}

  async onModuleInit(): Promise<void> {
    try {
      await this.queue.add(DRAWING_EVENTS_SWEEP_JOB, {}, { repeat: { every: 60_000 }, jobId: 'drawing-events-sweep', removeOnComplete: true, removeOnFail: true });
    } catch (err) {
      this.logger.warn(`Could not schedule the drawing-event sweeper: ${errorMessage(err)}`);
    }
  }

  @Process({ name: DRAWING_EVENTS_FLUSH_JOB, concurrency: 1 })
  async flush(job: Job<DrawingEventsFlushJobData>): Promise<void> {
    const result = await this.svc.processPending(job.data.companyId, { batchId: job.data.batchId ?? null });
    if (result.failedProjects > 0) throw new Error(`${result.failedProjects} project(s) failed; events stay queued for retry.`);
  }

  @Process({ name: DRAWING_EVENTS_SWEEP_JOB, concurrency: 1 })
  async sweep(): Promise<void> {
    await this.svc.sweepAll();
  }
}
