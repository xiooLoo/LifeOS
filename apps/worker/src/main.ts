/**
 * LifeOS Worker process (WB-R2B).
 *
 * Executes only explicitly registered task types from the PostgreSQL job
 * queue. No arbitrary shell, file path or network action is exposed.
 * Delivery is at-least-once: handlers must be idempotent.
 */
import { createPool, type Pool } from '@lifeos/database/pool';
import {
  claimJobs,
  completeJob,
  dispatchOutbox,
  failJob,
  heartbeat,
  renewLease,
  type JobRow,
} from '@lifeos/database/ops-repository';
import { withTransaction } from '@lifeos/database/iam-repository';

export type TaskHandler = (job: JobRow) => Promise<void>;

const EVENT_TO_TASK: ReadonlyMap<string, string> = new Map([
  ['SYNTHETIC_ECHO_REQUESTED', 'SYNTHETIC_ECHO'],
  ['SYNTHETIC_AUDIT_REQUESTED', 'SYNTHETIC_AUDIT'],
]);

export const WORKER_VERSION = '0.2.0-wb-r2b';

export function createTaskHandlers(): ReadonlyMap<string, TaskHandler> {
  return new Map<string, TaskHandler>([
    [
      'SYNTHETIC_ECHO',
      async () => {
        // Idempotent no-op used only to verify claiming, leasing and completion.
      },
    ],
    [
      'SYNTHETIC_AUDIT',
      async () => {
        // Idempotent no-op; no sensitive payload is ever written to logs.
      },
    ],
  ]);
}

export type WorkerRuntime = {
  workerId: string;
  tick: () => Promise<{ dispatched: number; claimed: number; succeeded: number; failed: number }>;
  shutdown: () => Promise<void>;
};

export function createWorkerRuntime(
  pool: Pool,
  options: { workerId: string; handlers?: ReadonlyMap<string, TaskHandler> } = {
    workerId: 'lifeos-worker-local',
  },
): WorkerRuntime {
  const handlers = options.handlers ?? createTaskHandlers();
  const workerId = options.workerId;
  let stopping = false;

  const tick = async () => {
    if (stopping) {
      return { dispatched: 0, claimed: 0, succeeded: 0, failed: 0 };
    }
    let dispatched = 0;
    await withTransaction(pool, async (client) => {
      await heartbeat(client, workerId, WORKER_VERSION);
      const result = await dispatchOutbox(client, EVENT_TO_TASK);
      dispatched = result.published;
    });

    const jobs = await withTransaction(pool, (client) => claimJobs(client, workerId));
    let succeeded = 0;
    let failed = 0;
    for (const job of jobs) {
      const handler = handlers.get(job.taskType);
      if (handler === undefined) {
        await withTransaction(pool, (client) =>
          failJob(client, job.id, 'UNKNOWN_TASK', 'Task type is not registered'),
        );
        failed += 1;
        continue;
      }
      const renewTimer = setInterval(() => {
        void withTransaction(pool, (client) => renewLease(client, job.id, workerId)).catch(
          () => undefined,
        );
      }, 60_000);
      try {
        await handler(job);
        await withTransaction(pool, (client) => completeJob(client, job.id));
        succeeded += 1;
      } catch (error) {
        const code = error instanceof Error ? error.name : 'JOB_ERROR';
        const summary = error instanceof Error ? error.message : 'Unknown handler failure';
        await withTransaction(pool, (client) => failJob(client, job.id, code, summary));
        failed += 1;
      } finally {
        clearInterval(renewTimer);
      }
    }
    return { dispatched, claimed: jobs.length, succeeded, failed };
  };

  const shutdown = async () => {
    stopping = true;
  };

  return { workerId, tick, shutdown };
}

async function main(): Promise<void> {
  const connectionString = process.env.LIFEOS_DATABASE_URL?.trim();
  if (connectionString === undefined || connectionString === '') {
    process.stdout.write('[lifeos-worker] LIFEOS_DATABASE_URL is not set; worker not started\n');
    return;
  }
  const workerId = process.env.LIFEOS_WORKER_ID?.trim() || 'lifeos-worker-local';
  const pollMs = Number(process.env.LIFEOS_WORKER_POLL_MS ?? '2000');
  const interval = Number.isFinite(pollMs) && pollMs >= 200 ? pollMs : 2000;
  const pool = createPool(connectionString);
  const runtime = createWorkerRuntime(pool, { workerId });
  let stopping = false;

  const stop = () => {
    stopping = true;
  };
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);

  process.stdout.write(`[lifeos-worker] ${workerId} started (${WORKER_VERSION})\n`);
  while (!stopping) {
    try {
      await runtime.tick();
    } catch (error) {
      const summary = error instanceof Error ? error.message : 'Unknown tick failure';
      process.stderr.write(`[lifeos-worker] tick failed: ${summary.replace(/\s+/g, ' ').slice(0, 200)}\n`);
    }
    await new Promise((resolve) => setTimeout(resolve, interval));
  }
  await runtime.shutdown();
  await pool.end();
  process.stdout.write('[lifeos-worker] stopped\n');
}

if (process.env.NODE_ENV !== 'test') {
  void main();
}
