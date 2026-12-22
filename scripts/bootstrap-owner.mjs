#!/usr/bin/env node
/**
 * Controlled first-run bootstrap for LifeOS.
 *
 * Runs with the migration role (LIFEOS_BOOTSTRAP_DATABASE_URL) and creates the
 * single OWNER principal, a default workspace, the OWNER membership and the
 * Argon2id credential. Intended to run inside the Mac runtime mirror where
 * `node_modules` and the synced source tree are both available.
 *
 * Required environment:
 *   LIFEOS_BOOTSTRAP_DATABASE_URL  migrator connection string (never commit)
 *   LIFEOS_OWNER_LOGIN             owner login name
 *   LIFEOS_OWNER_PASSWORD          owner password (12-512 chars; provide via `read -s`)
 * Optional environment:
 *   LIFEOS_OWNER_DISPLAY_NAME      defaults to "Owner"
 *   LIFEOS_OWNER_WORKSPACE         defaults to "Personal"
 *   LIFEOS_OWNER_WORKSPACE_TYPE    defaults to "PERSONAL"
 *
 * Secrets and the password hash are never printed.
 */

import process from 'node:process';
import pg from 'pg';
import { assertPasswordPolicy, hashPassword } from '../packages/database/src/credential.ts';

const { Pool } = pg;

function requiredEnv(name) {
  const value = process.env[name];
  if (value === undefined || value.trim() === '') {
    throw new Error(`missing required environment variable ${name}`);
  }
  return value;
}

async function main() {
  const databaseUrl = requiredEnv('LIFEOS_BOOTSTRAP_DATABASE_URL');
  const loginName = requiredEnv('LIFEOS_OWNER_LOGIN').trim();
  const password = process.env.LIFEOS_OWNER_PASSWORD;
  if (password === undefined || password === '') {
    throw new Error('missing required environment variable LIFEOS_OWNER_PASSWORD');
  }
  const displayName = (process.env.LIFEOS_OWNER_DISPLAY_NAME ?? 'Owner').trim();
  const workspaceName = (process.env.LIFEOS_OWNER_WORKSPACE ?? 'Personal').trim();
  const workspaceType = (process.env.LIFEOS_OWNER_WORKSPACE_TYPE ?? 'PERSONAL').trim();

  assertPasswordPolicy(password);
  const passwordHash = await hashPassword(password);

  const pool = new Pool({
    connectionString: databaseUrl,
    max: 1,
    idleTimeoutMillis: 5_000,
    connectionTimeoutMillis: 10_000,
    application_name: 'lifeos_bootstrap_owner',
  });
  try {
    const { rows } = await pool.query(
      `select principal_id as "principalId", workspace_id as "workspaceId"
         from iam.bootstrap_owner($1::text, $2::text, $3::text, $4::text, $5::text)`,
      [loginName, passwordHash, displayName, workspaceName, workspaceType],
    );
    const row = rows[0];
    if (row === undefined) {
      throw new Error('bootstrap_owner returned no row');
    }
    console.log(
      JSON.stringify({
        principalId: row.principalId,
        workspaceId: row.workspaceId,
        loginName,
      }),
    );
  } finally {
    await pool.end();
  }
}

try {
  await main();
} catch (error) {
  const code =
    error !== null && typeof error === 'object' && 'code' in error
      ? ` (${String(error.code)})`
      : '';
  const message = error instanceof Error ? error.message : String(error);
  console.error(`Bootstrap failed${code}: ${message}`);
  process.exitCode = 1;
}
