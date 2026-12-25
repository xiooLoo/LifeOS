import type { PoolClient } from 'pg';

/**
 * WB-R2B transactional outbox and PostgreSQL job queue data access.
 *
 * Business writes enqueue outbox rows in the same transaction. The dispatcher
 * maps whitelisted event types to registered task types atomically. Workers
 * claim jobs with SKIP LOCKED leases and must use business-level idempotency
 * keys because delivery is at-least-once.
 */

export type EnqueueOutboxInput = {
  workspaceId: string;
  aggregateType: string;
  aggregateId: string;
  aggregateVersion: number;
  eventType: string;
  payloadSafeJson?: Record<string, unknown>;
  dedupeKey?: string | null;
};

export type OutboxRow = {
  id: string;
  workspaceId: string;
  aggregateType: string;
  aggregateId: string;
  aggregateVersion: number;
  eventType: string;
  payloadSafeJson: Record<string, unknown>;
  dedupeKey: string | null;
};

export type JobRow = {
  id: string;
  workspaceId: string | null;
  taskType: string;
  status: 'PENDING' | 'RUNNING' | 'SUCCEEDED' | 'FAILED' | 'DEAD';
  attempts: number;
  maxAttempts: number;
  nextRunAt: Date;
  leaseUntil: Date | null;
  lockedBy: string | null;
  lastErrorCode: string | null;
  lastErrorSummary: string | null;
  payloadSafeJson: Record<string, unknown>;
  idempotencyKey: string | null;
};

export async function enqueueOutbox(
  client: PoolClient,
  input: EnqueueOutboxInput,
): Promise<string> {
  const result = await client.query<{ event_id: string }>(
    `insert into ops.outbox (
       workspace_id, aggregate_type, aggregate_id, aggregate_version,
       event_type, payload_safe_json, dedupe_key
     ) values ($1, $2, $3, $4, $5, $6::jsonb, $7)
     on conflict (dedupe_key) do nothing
     returning event_id::text`,
    [
      input.workspaceId,
      input.aggregateType,
      input.aggregateId,
      input.aggregateVersion,
      input.eventType,
      JSON.stringify(input.payloadSafeJson ?? {}),
      input.dedupeKey ?? null,
    ],
  );
  return result.rows[0]?.event_id ?? '';
}

/**
 * Atomically converts unpublished outbox events into jobs using an explicit
 * eventType -> taskType whitelist. Unknown event types are left unpublished
 * and reported, never executed.
 */
export async function dispatchOutbox(
  client: PoolClient,
  taskTypesByEvent: ReadonlyMap<string, string>,
  limit = 50,
): Promise<{ published: number; skippedUnknown: number }> {
  const rows = await client.query<{
    id: string;
    workspace_id: string;
    aggregate_type: string;
    aggregate_id: string;
    aggregate_version: number;
    event_type: string;
    payload_safe_json: Record<string, unknown>;
    dedupe_key: string | null;
  }>(
    `select id, workspace_id, aggregate_type, aggregate_id, aggregate_version,
            event_type, payload_safe_json, dedupe_key
       from ops.outbox
      where published_at is null
      order by id
      limit $1
      for update skip locked`,
    [limit],
  );

  let published = 0;
  let skippedUnknown = 0;
  for (const row of rows.rows) {
    const taskType = taskTypesByEvent.get(row.event_type);
    if (taskType === undefined) {
      skippedUnknown += 1;
      continue;
    }
    const idempotencyKey =
      row.dedupe_key ??
      `${row.event_type}:${row.aggregate_id}:${row.aggregate_version}`;
    await client.query(
      `insert into ops.job (
         workspace_id, task_type, payload_safe_json, idempotency_key
       ) values ($1, $2, $3::jsonb, $4)
       on conflict (task_type, idempotency_key) where idempotency_key is not null do nothing`,
      [
        row.workspace_id,
        taskType,
        JSON.stringify({
          ...row.payload_safe_json,
          eventType: row.event_type,
          aggregateType: row.aggregate_type,
          aggregateId: row.aggregate_id,
          aggregateVersion: row.aggregate_version,
        }),
        idempotencyKey,
      ],
    );
    await client.query('update ops.outbox set published_at = now() where id = $1', [row.id]);
    published += 1;
  }
  return { published, skippedUnknown };
}

export async function claimJobs(
  client: PoolClient,
  workerId: string,
  limit = 10,
  leaseSeconds = 300,
): Promise<JobRow[]> {
  const result = await client.query<{
    id: string;
    workspace_id: string | null;
    task_type: string;
    status: JobRow['status'];
    attempts: number;
    max_attempts: number;
    next_run_at: Date;
    lease_until: Date | null;
    locked_by: string | null;
    last_error_code: string | null;
    last_error_summary: string | null;
    payload_safe_json: Record<string, unknown>;
    idempotency_key: string | null;
  }>(
    `update ops.job
        set status = 'RUNNING',
            attempts = attempts + 1,
            lease_until = now() + ($3::int * interval '1 second'),
            locked_by = $1,
            updated_at = now()
      where id in (
        select id from ops.job
         where status in ('PENDING', 'RUNNING', 'FAILED')
           and (lease_until is null or lease_until < now())
           and next_run_at <= now()
           and attempts < max_attempts
         order by next_run_at, created_at
         limit $2
         for update skip locked
      )
      returning *`,
    [workerId, limit, leaseSeconds],
  );
  return result.rows.map(mapJobRow);
}

export async function renewLease(
  client: PoolClient,
  jobId: string,
  workerId: string,
  leaseSeconds = 300,
): Promise<boolean> {
  const result = await client.query(
    `update ops.job
        set lease_until = now() + ($3::int * interval '1 second'),
            updated_at = now()
      where id = $1 and status = 'RUNNING' and locked_by = $2`,
    [jobId, workerId, leaseSeconds],
  );
  return (result.rowCount ?? 0) === 1;
}

export async function completeJob(client: PoolClient, jobId: string): Promise<boolean> {
  const result = await client.query(
    `update ops.job
        set status = 'SUCCEEDED', lease_until = null, locked_by = null,
            last_error_code = null, last_error_summary = null, updated_at = now()
      where id = $1 and status = 'RUNNING'`,
    [jobId],
  );
  return (result.rowCount ?? 0) === 1;
}

export function computeBackoffSeconds(attempts: number): number {
  return Math.min(Math.pow(2, Math.max(attempts, 1)) * 5, 3600);
}

export async function failJob(
  client: PoolClient,
  jobId: string,
  errorCode: string,
  errorSummary: string,
): Promise<'FAILED' | 'DEAD'> {
  const result = await client.query<{
    attempts: number;
    max_attempts: number;
  }>('select attempts, max_attempts from ops.job where id = $1 for update', [jobId]);
  const row = result.rows[0];
  if (row === undefined) {
    throw new Error('Job not found');
  }
  const dead = row.attempts >= row.max_attempts;
  const safeSummary = errorSummary.replace(/\s+/g, ' ').slice(0, 500);
  const safeCode = errorCode.replace(/[^A-Za-z0-9_-]/g, '').slice(0, 64) || 'JOB_ERROR';
  await client.query(
    `update ops.job
        set status = $2,
            lease_until = null,
            locked_by = null,
            next_run_at = now() + ($3::int * interval '1 second'),
            last_error_code = $4,
            last_error_summary = $5,
            updated_at = now()
      where id = $1`,
    [
      jobId,
      dead ? 'DEAD' : 'FAILED',
      dead ? 0 : computeBackoffSeconds(row.attempts),
      safeCode,
      safeSummary,
    ],
  );
  return dead ? 'DEAD' : 'FAILED';
}

export async function heartbeat(
  client: PoolClient,
  workerId: string,
  version: string,
): Promise<void> {
  await client.query(
    `insert into ops.worker_heartbeat (worker_id, version, last_seen_at)
     values ($1, $2, now())
     on conflict (worker_id) do update
       set last_seen_at = now(), version = excluded.version`,
    [workerId, version],
  );
}

export type WorkerHealth = {
  workers: { workerId: string; lastSeenAt: Date; version: string }[];
  counts: Record<JobRow['status'], number>;
  oldestPendingAgeSeconds: number | null;
};

export async function getWorkerHealth(client: PoolClient): Promise<WorkerHealth> {
  const [heartbeats, counts, oldest] = await Promise.all([
    client.query<{ worker_id: string; last_seen_at: Date; version: string }>(
      'select worker_id, last_seen_at, version from ops.worker_heartbeat order by last_seen_at desc',
    ),
    client.query<{ status: JobRow['status']; count: string }>(
      'select status, count(*)::text as count from ops.job group by status',
    ),
    client.query<{ age_seconds: string | null }>(
      `select extract(epoch from (now() - min(created_at)))::text as age_seconds
         from ops.job where status = 'PENDING'`,
    ),
  ]);
  const statusCounts: Record<JobRow['status'], number> = {
    PENDING: 0,
    RUNNING: 0,
    SUCCEEDED: 0,
    FAILED: 0,
    DEAD: 0,
  };
  for (const row of counts.rows) {
    statusCounts[row.status] = Number(row.count);
  }
  return {
    workers: heartbeats.rows.map((r) => ({
      workerId: r.worker_id,
      lastSeenAt: r.last_seen_at,
      version: r.version,
    })),
    counts: statusCounts,
    oldestPendingAgeSeconds:
      oldest.rows[0]?.age_seconds === null || oldest.rows[0]?.age_seconds === undefined
        ? null
        : Number(oldest.rows[0].age_seconds),
  };
}

function mapJobRow(row: {
  id: string;
  workspace_id: string | null;
  task_type: string;
  status: JobRow['status'];
  attempts: number;
  max_attempts: number;
  next_run_at: Date;
  lease_until: Date | null;
  locked_by: string | null;
  last_error_code: string | null;
  last_error_summary: string | null;
  payload_safe_json: Record<string, unknown>;
  idempotency_key: string | null;
}): JobRow {
  return {
    id: row.id,
    workspaceId: row.workspace_id,
    taskType: row.task_type,
    status: row.status,
    attempts: row.attempts,
    maxAttempts: row.max_attempts,
    nextRunAt: row.next_run_at,
    leaseUntil: row.lease_until,
    lockedBy: row.locked_by,
    lastErrorCode: row.last_error_code,
    lastErrorSummary: row.last_error_summary,
    payloadSafeJson: row.payload_safe_json,
    idempotencyKey: row.idempotency_key,
  };
}
