import { InjectQueue, Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger, type OnModuleInit } from '@nestjs/common';
import type { Job, Queue } from 'bullmq';
import { RenewalService } from './renewal.service';

export const BILLING_QUEUE = 'billing';
const RENEWAL_JOB = 'renewal-cycle';

/**
 * Runs the prepaid renewal cycle every day at 08:00 UTC. The repeatable job has a fixed id,
 * so several API replicas share one schedule; the cycle itself is idempotent.
 */
@Processor(BILLING_QUEUE)
export class RenewalProcessor extends WorkerHost implements OnModuleInit {
  private readonly logger = new Logger(RenewalProcessor.name);

  constructor(
    private readonly renewal: RenewalService,
    @InjectQueue(BILLING_QUEUE) private readonly queue: Queue,
  ) {
    super();
  }

  async onModuleInit(): Promise<void> {
    try {
      await this.queue.upsertJobScheduler(RENEWAL_JOB, { pattern: '0 8 * * *', tz: 'UTC' }, { name: RENEWAL_JOB, opts: { removeOnComplete: 30, removeOnFail: 30 } });
    } catch (error) {
      this.logger.error('Could not schedule the renewal cycle', error as Error);
    }
  }

  async process(job: Job): Promise<unknown> {
    if (job.name !== RENEWAL_JOB) return null;
    return this.renewal.runCycle(new Date());
  }
}
