import { Injectable, Logger } from '@nestjs/common';
import { errorMessage } from '../../common/exceptions/error-message';
import { Interval } from '@nestjs/schedule';
import { CadJobsService } from './cad-jobs.service';

// Every 30 seconds, jobs whose workstation stopped renewing its lease (switched off, network lost, agent or
// AutoCAD crashed) or that ran past their timeout go back to the queue, or fail after the last attempt.
// The work is a single SQL function (cad_sweep_leases, migration 129) using SKIP LOCKED, so several API
// instances sweeping at once never double-process a job.
@Injectable()
export class CadSweeperService {
  private readonly logger = new Logger(CadSweeperService.name);
  private running = false;

  constructor(private readonly jobs: CadJobsService) {}

  @Interval(30_000)
  async tick(): Promise<void> {
    if (this.running || process.env.CAD_AGENT_ENABLED !== 'true') return;
    this.running = true;
    try {
      await this.jobs.sweep();
    } catch (err) {
      // Before migration 129 is released the function does not exist; that is expected and quiet.
      const message = errorMessage(err);
      if (!/cad_sweep_leases/.test(message)) this.logger.warn(`CAD lease sweep failed: ${message}`);
    } finally {
      this.running = false;
    }
  }
}
