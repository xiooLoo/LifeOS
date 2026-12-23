import type { Pool, PoolClient } from 'pg';

// The caller owns the transaction. No arbitrary payload or externally supplied task name.
export async function enqueueSynthetic(client: PoolClient, workspaceId: string, requestId: string) {
  const result = await client.query<{event_id:string}>(
    `INSERT INTO ops.outbox(workspace_id, aggregate_type, aggregate_id, aggregate_version,
       event_type, dedupe_key)
     VALUES ($1::uuid, 'SYNTHETIC', $2::uuid, 1, 'SYNTHETIC_CREATED',
       'synthetic:' || $1::uuid::text || ':' || $2::uuid::text)
     ON CONFLICT (dedupe_key) DO NOTHING RETURNING event_id`, [workspaceId,requestId]);
  return result.rows[0]?.event_id ?? null;
}

export type Lease = {
  id:string;
  workspaceId:string;
  attempts:number;
  workerId:string;
  taskType:string;
  payloadVersion:number;
  payload:unknown;
};
export type ResultCode='OK'|'INVALID_PAYLOAD'|'HANDLER_FAILED';

// All mutations are single statements. A lease is fenced by attempt even after a worker restarts.
export class JobRepository {
  private readonly db:Pick<Pool,'query'>;
  constructor(db:Pick<Pool,'query'>){this.db=db;}

  async heartbeat(workerId:string,version:string){
    await this.db.query(`INSERT INTO ops.worker_heartbeat(worker_id,version) VALUES ($1,$2)
      ON CONFLICT(worker_id) DO UPDATE SET last_seen_at=clock_timestamp(),version=excluded.version`,[workerId,version]);
  }

  async dispatch(workspaceId:string){
    const result=await this.db.query(`
      WITH pending AS (
        SELECT id, workspace_id, event_id FROM ops.outbox
        WHERE workspace_id=$1 AND published_at IS NULL AND event_type='SYNTHETIC_CREATED'
          AND aggregate_type='SYNTHETIC' AND schema_version=1 AND payload_safe_json='{}'::jsonb
        ORDER BY id LIMIT 1 FOR UPDATE SKIP LOCKED
      ), inserted AS (
        INSERT INTO ops.job(workspace_id,task_type,idempotency_key)
          SELECT workspace_id,'SYNTHETIC_ECHO',workspace_id::text || ':' || event_id::text FROM pending
        ON CONFLICT (task_type,idempotency_key) WHERE idempotency_key IS NOT NULL DO NOTHING
        RETURNING workspace_id
      )
      UPDATE ops.outbox o SET published_at=clock_timestamp()
      FROM pending p WHERE o.id=p.id AND (EXISTS(SELECT 1 FROM inserted) OR EXISTS(
        SELECT 1 FROM ops.job j WHERE j.workspace_id=p.workspace_id AND j.task_type='SYNTHETIC_ECHO'
          AND j.idempotency_key=p.workspace_id::text || ':' || p.event_id::text
          AND j.payload_version=1 AND j.payload_safe_json='{}'::jsonb))`,[workspaceId]);
    return result.rowCount===1;
  }

  async claim(workspaceId:string,workerId:string){
    const result=await this.db.query<Lease>(`
      WITH candidate AS (
        SELECT id FROM ops.job WHERE workspace_id=$1 AND task_type='SYNTHETIC_ECHO'
        AND attempts<max_attempts AND (
          (status='PENDING' AND next_run_at<=now()) OR (status='RUNNING' AND lease_until<=now()))
        ORDER BY next_run_at,id LIMIT 1 FOR UPDATE SKIP LOCKED
      )
      UPDATE ops.job j SET status='RUNNING', locked_by=$2, attempts=attempts+1,
        lease_until=clock_timestamp()+interval '5 minutes', updated_at=clock_timestamp()
      FROM candidate c WHERE j.id=c.id
      RETURNING j.id,workspace_id AS "workspaceId",attempts,locked_by AS "workerId",
        task_type AS "taskType", payload_version AS "payloadVersion",payload_safe_json AS payload`,[workspaceId,workerId]);
    return result.rows[0]??null;
  }

  async renew(lease:Lease){
    const result=await this.db.query(`UPDATE ops.job SET
      lease_until=clock_timestamp()+interval '5 minutes', updated_at=clock_timestamp()
      WHERE ${owned}`,params(lease));
    return result.rowCount===1;
  }

  async finish(lease:Lease,code:ResultCode){
    const result=await this.db.query(`
      WITH changed AS (
        UPDATE ops.job SET
          status=CASE WHEN $5='OK' THEN 'SUCCEEDED'::ops.job_status
            WHEN $5='INVALID_PAYLOAD' OR attempts>=max_attempts THEN 'DEAD'::ops.job_status
            ELSE 'PENDING'::ops.job_status END,
          next_run_at=CASE WHEN $5='HANDLER_FAILED' AND attempts<max_attempts
            THEN clock_timestamp()+least(3600,5*power(2,attempts))*interval '1 second'
            ELSE next_run_at END,
          locked_by=NULL,lease_until=NULL,updated_at=clock_timestamp(),
          last_error_code=nullif($5,'OK'),last_error_summary=NULL
        WHERE ${owned} RETURNING id,status,workspace_id,attempts
      ) ${reportDead}`,[...params(lease),code]);
    return result.rows.length===1;
  }

  // A crash on the last attempt must not leave an unclaimable RUNNING job.
  async reap(workspaceId:string){
    const result=await this.db.query(`
      WITH changed AS (
        UPDATE ops.job SET status='DEAD',locked_by=NULL,lease_until=NULL,
          updated_at=clock_timestamp(),last_error_code='LEASE_EXPIRED',last_error_summary=NULL
        WHERE id IN (SELECT id FROM ops.job WHERE workspace_id=$1 AND task_type='SYNTHETIC_ECHO'
          AND status='RUNNING' AND attempts>=max_attempts AND lease_until<=now()
          ORDER BY lease_until LIMIT 10 FOR UPDATE SKIP LOCKED)
        RETURNING id,status,workspace_id,attempts
      ) ${reportDead}`,[workspaceId]);
    return result.rows.length;
  }
}

const owned=`id=$1 AND workspace_id=$2 AND locked_by=$3 AND attempts=$4
 AND status='RUNNING' AND task_type='SYNTHETIC_ECHO' AND lease_until>clock_timestamp()`;
const params=(lease:Lease)=>[lease.id,lease.workspaceId,lease.workerId,lease.attempts];

// A durable notice for the future audit consumer. Never include the handler error or payload.
const reportDead=`, notices AS (
 INSERT INTO ops.outbox(workspace_id,aggregate_type,aggregate_id,aggregate_version,event_type,dedupe_key)
 SELECT workspace_id,'JOB',id,attempts,'JOB_DEAD','dead:' || id::text FROM changed WHERE status='DEAD'
 ON CONFLICT(dedupe_key) DO NOTHING
) SELECT id FROM changed`;
