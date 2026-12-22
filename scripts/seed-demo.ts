#!/usr/bin/env node
/**
 * Synthetic demo data CLI for local verification only.
 *
 * Runs against the disposable local database with the least-privilege
 * application role and a transaction-local OWNER identity context. Skips
 * seeding when entries or documents already exist. Never uses real data.
 *
 * Required environment:
 *   LIFEOS_API_DATABASE_URL / LIFEOS_TEST_APP_URL           lifeos_app connection
 *   LIFEOS_MIGRATOR_DATABASE_URL / LIFEOS_TEST_MIGRATOR_URL  migrator connection (owner lookup)
 * Optional:
 *   LIFEOS_STORAGE_ROOT   defaults to $HOME/.cache/lifeos/data/storage
 */

import { homedir } from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { Pool } from 'pg';
import { runSeedDemo } from './seed-demo-core.ts';

const APP_URL = process.env.LIFEOS_API_DATABASE_URL ?? process.env.LIFEOS_TEST_APP_URL;
const MIGRATOR_URL =
  process.env.LIFEOS_MIGRATOR_DATABASE_URL ?? process.env.LIFEOS_TEST_MIGRATOR_URL;

async function main(): Promise<void> {
  if (!APP_URL || !MIGRATOR_URL) {
    throw new Error(
      'LIFEOS_API_DATABASE_URL and LIFEOS_MIGRATOR_DATABASE_URL (or test equivalents) are required.',
    );
  }
  const appPool = new Pool({
    connectionString: APP_URL,
    max: 2,
    application_name: 'lifeos_seed_app',
  });
  const migratorPool = new Pool({
    connectionString: MIGRATOR_URL,
    max: 1,
    application_name: 'lifeos_seed_migrator',
  });
  try {
    const storageRoot =
      process.env.LIFEOS_STORAGE_ROOT?.trim() ||
      path.join(homedir(), '.cache', 'lifeos', 'data', 'storage');
    const result = await runSeedDemo({ appPool, migratorPool, storageRoot });
    console.log(JSON.stringify(result));
  } finally {
    await appPool.end();
    await migratorPool.end();
  }
}

try {
  await main();
} catch (error) {
  const code =
    error !== null && typeof error === 'object' && 'code' in error ? ` (${String(error.code)})` : '';
  const message = error instanceof Error ? error.message : String(error);
  console.error(`Seed failed${code}: ${message}`);
  process.exitCode = 1;
}
