/**
 * Docker initialization step (one-shot `api-init` service).
 *
 * Connects with the migration role to create the single OWNER on first run,
 * then seeds synthetic demo data through the least-privilege application role.
 * Idempotent: an existing active OWNER and existing workspace data are skipped,
 * so container restarts never overwrite or duplicate data.
 */

import process from 'node:process';
import { Pool } from 'pg';
import { assertPasswordPolicy, hashPassword } from '../../packages/database/src/credential.ts';
import { withTransaction } from '../../packages/database/src/iam-repository.ts';
import { bootstrapOwner } from '../../packages/database/src/auth-repository.ts';
import { runSeedDemo } from '../seed-demo-core.ts';

const APP_URL = process.env.LIFEOS_API_DATABASE_URL?.trim();
const MIGRATOR_URL = process.env.LIFEOS_MIGRATOR_DATABASE_URL?.trim();

if (!APP_URL || !MIGRATOR_URL) {
  throw new Error('LIFEOS_API_DATABASE_URL and LIFEOS_MIGRATOR_DATABASE_URL are required.');
}

const appPool = new Pool({
  connectionString: APP_URL,
  max: 2,
  application_name: 'lifeos_docker_init_app',
});
const migratorPool = new Pool({
  connectionString: MIGRATOR_URL,
  max: 2,
  application_name: 'lifeos_docker_init_migrator',
});

async function main(): Promise<void> {
  const existing = await migratorPool.query<{ count: number }>(
    `select count(*)::int as count
       from iam.principal
      where principal_type = 'OWNER' and status = 'ACTIVE'`,
  );
  const ownerCount = existing.rows[0]?.count ?? 0;

  if (ownerCount === 0) {
    const loginName = (process.env.LIFEOS_OWNER_LOGIN ?? 'owner').trim();
    const password = process.env.LIFEOS_OWNER_PASSWORD;
    if (password === undefined || password === '') {
      throw new Error('LIFEOS_OWNER_PASSWORD is required for first-time bootstrap.');
    }
    assertPasswordPolicy(password);
    const passwordHash = await hashPassword(password);
    const owner = await withTransaction(migratorPool, (client) =>
      bootstrapOwner(client, {
        loginName,
        passwordHash,
        displayName: (process.env.LIFEOS_OWNER_DISPLAY_NAME ?? 'Owner').trim(),
        workspaceName: (process.env.LIFEOS_OWNER_WORKSPACE ?? '个人空间').trim(),
        workspaceType: 'PERSONAL',
      }),
    );
    console.log(JSON.stringify({ bootstrapped: true, loginName, workspaceId: owner.workspaceId }));
  } else {
    console.log(JSON.stringify({ bootstrapped: false, reason: 'active owner already exists' }));
  }

  if ((process.env.LIFEOS_SEED_DEMO ?? 'true').trim().toLowerCase() !== 'false') {
    const result = await runSeedDemo({
      appPool,
      migratorPool,
      storageRoot: process.env.LIFEOS_STORAGE_ROOT?.trim() || '/data/storage',
    });
    console.log(JSON.stringify(result));
  }
}

async function run(): Promise<void> {
  try {
    await main();
  } catch (error) {
    const code =
      error !== null && typeof error === 'object' && 'code' in error ? ` (${String(error.code)})` : '';
    const message = error instanceof Error ? error.message : String(error);
    console.error(`Container init failed${code}: ${message}`);
    process.exitCode = 1;
  } finally {
    await appPool.end();
    await migratorPool.end();
  }
}

run().catch((error: unknown) => {
  console.error('Container init crashed:', error);
  process.exit(1);
});
