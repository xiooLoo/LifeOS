import pg from 'pg';

export type { Pool, PoolClient } from 'pg';

/** Creates a PostgreSQL pool without exposing driver-specific options to callers. */
export function createPool(connectionString: string, max = 5): pg.Pool {
  return new pg.Pool({
    connectionString,
    max,
    application_name: 'lifeos-worker',
  });
}
