/**
 * Isolated integration test runner (see scripts/test/run-integration.sh).
 *
 * Creates a unique `lifeos_test_*` database on the local disposable PostgreSQL
 * instance, applies the reviewed SQL migrations there, writes a run marker row
 * that tests/integration/helpers/test-db-guard.ts verifies before any TRUNCATE,
 * runs Vitest, and drops the database afterwards. Never touches any existing
 * database or prints credentials.
 */
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import pg from 'pg';

const { Pool } = pg;
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const MIGRATIONS_DIR = path.join(ROOT, 'packages/database/migrations');

function fail(message) {
  console.error(`[lifeos-test] ${message}`);
  process.exitCode = 1;
  throw new Error(message);
}

function parseBaseUrl(name) {
  const raw = process.env[name]?.trim();
  if (!raw) {
    fail(`${name} is required`);
  }
  let url;
  try {
    url = new URL(raw);
  } catch {
    fail(`${name} is not a valid URL`);
  }
  if (!['postgres:', 'postgresql:'].includes(url.protocol)) {
    fail(`${name} must be a PostgreSQL connection URL`);
  }
  const host = url.hostname;
  if (!['127.0.0.1', 'localhost'].includes(host)) {
    fail(`${name} must target the local loopback disposable instance`);
  }
  if (url.port !== '55432') {
    fail(`${name} must target the local disposable PostgreSQL port 55432`);
  }
  return url;
}

function withDatabase(baseUrl, databaseName) {
  const url = new URL(baseUrl.toString());
  url.pathname = `/${databaseName}`;
  return url.toString();
}

async function createDatabase(adminConfig, databaseName) {
  const admin = new Pool({ ...adminConfig, max: 1, application_name: 'lifeos_test_admin' });
  try {
    await admin.query(`create database "${databaseName}" owner lifeos_migrator`);
  } finally {
    await admin.end();
  }
}

async function dropDatabase(adminConfig, databaseName) {
  const admin = new Pool({ ...adminConfig, max: 1, application_name: 'lifeos_test_admin' });
  try {
    await admin.query(`drop database if exists "${databaseName}" with (force)`);
  } finally {
    await admin.end();
  }
}

async function ensureWorkerRole(adminConfig) {
  const admin = new Pool({ ...adminConfig, max: 1, application_name: 'lifeos_test_admin' });
  try {
    await admin.query(
      "do $$ begin if not exists (select 1 from pg_roles where rolname = 'lifeos_worker') then create role lifeos_worker nologin; end if; end $$",
    );
    await admin.query('grant lifeos_worker to lifeos_app');
  } finally {
    await admin.end();
  }
}

async function applyMigrations(migratorUrl, databaseName, runToken) {
  const pool = new Pool({
    connectionString: migratorUrl,
    max: 1,
    application_name: 'lifeos_test_migrator_migrations',
  });
  try {
    const files = (await readdir(MIGRATIONS_DIR))
      .filter((name) => /^\d{4}_.+\.sql$/.test(name))
      .sort();
    if (files.length === 0) {
      fail('No SQL migrations found');
    }
    for (const file of files) {
      const sql = await readFile(path.join(MIGRATIONS_DIR, file), 'utf8');
      await pool.query(sql);
      console.log(`[lifeos-test] applied ${file}`);
    }
    await pool.query(
      `create table public.lifeos_test_guard (
         id integer primary key,
         run_token text not null,
         database_name text not null,
         created_at timestamptz not null default now()
       )`,
    );
    await pool.query(
      'insert into public.lifeos_test_guard (id, run_token, database_name) values (1, $1, $2)',
      [runToken, databaseName],
    );
  } finally {
    await pool.end();
  }
}

function runVitest(env) {
  return new Promise((resolve) => {
    const child = spawn(
      process.execPath,
      [
        path.join(ROOT, 'node_modules/vitest/vitest.mjs'),
        'run',
        '--config',
        'vitest.integration.config.ts',
      ],
      { cwd: ROOT, env, stdio: 'inherit' },
    );
    child.on('exit', (code, signal) => {
      resolve(code ?? (signal ? 1 : 0));
    });
  });
}

async function main() {
  const appBase = parseBaseUrl('LIFEOS_TEST_APP_URL');
  const migratorBase = parseBaseUrl('LIFEOS_TEST_MIGRATOR_URL');
  const adminConfig = {
    host: process.env.LIFEOS_TEST_ADMIN_HOST?.trim() || '/tmp',
    port: 55432,
    user: process.env.USER,
    database: 'postgres',
  };

  const databaseName = `lifeos_test_${Date.now().toString(36)}_${randomBytes(3).toString('hex')}`;
  const runToken = randomBytes(16).toString('hex');
  const appUrl = withDatabase(appBase, databaseName);
  const migratorUrl = withDatabase(migratorBase, databaseName);

  console.log(`[lifeos-test] creating isolated database ${databaseName} on localhost:55432`);
  await ensureWorkerRole(adminConfig);
  await createDatabase(adminConfig, databaseName);
  try {
    await applyMigrations(migratorUrl, databaseName, runToken);
    const exitCode = await runVitest({
      ...process.env,
      LIFEOS_TEST_APP_URL: appUrl,
      LIFEOS_TEST_MIGRATOR_URL: migratorUrl,
      LIFEOS_TEST_DATABASE_NAME: databaseName,
      LIFEOS_TEST_RUN_TOKEN: runToken,
    });
    process.exitCode = exitCode;
  } finally {
    if (process.env.LIFEOS_TEST_KEEP_DB === '1') {
      console.log(`[lifeos-test] kept isolated database ${databaseName} (LIFEOS_TEST_KEEP_DB=1)`);
    } else {
      await dropDatabase(adminConfig, databaseName).catch((error) => {
        console.error(`[lifeos-test] failed to drop ${databaseName}: ${error.message}`);
      });
      console.log(`[lifeos-test] dropped isolated database ${databaseName}`);
    }
  }
}

main().catch((error) => {
  if (process.exitCode === undefined) {
    process.exitCode = 1;
  }
  if (error instanceof Error && error.message) {
    console.error(`[lifeos-test] ${error.message}`);
  }
});
