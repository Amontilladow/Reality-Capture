import { Injectable, Logger } from '@nestjs/common';
import { InjectQueue } from '@nestjs/bull';
import type { Queue } from 'bull';
import { DRAWING_EVENTS_FLUSH_JOB, DRAWING_EVENTS_QUEUE, type DrawingEventsFlushJobData } from './notification-whatsapp.constants';
import { errorMessage } from '../../common/exceptions/error-message';

// Called by drawing operations AFTER their transaction has committed. It only asks the worker to look at the
// outbox; the events themselves are already durable. If Redis is down the call fails quietly and the
// per-minute sweeper delivers them once the queue is back: late, never lost, never sent for a rollback.
@Injectable()
export class DrawingEventDispatchTrigger {
  private readonly logger = new Logger(DrawingEventDispatchTrigger.name);
  constructor(@InjectQueue(DRAWING_EVENTS_QUEUE) private readonly queue: Queue<DrawingEventsFlushJobData>) {}

  // batchId: pass it when the operation tagged its events with one (bulk import, sync run, bulk status).
  async afterCommit(companyId: string, batchId?: string | null): Promise<void> {
    try {
      await this.queue.add(DRAWING_EVENTS_FLUSH_JOB, { companyId, batchId: batchId ?? null }, {
        attempts: 5, backoff: { type: 'exponential', delay: 5000 }, removeOnComplete: true, removeOnFail: 100,
      });
    } catch (err) {
      this.logger.warn(`Could not queue the drawing-event flush (the sweeper will pick the events up): ${errorMessage(err)}`);
    }
  }
}
