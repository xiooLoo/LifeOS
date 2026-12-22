/**
 * Safety gate for integration tests that clear tables.
 *
 * Every integration test run must target a database created for that run
 * (name prefix `lifeos_test_`) carrying a run-specific marker row inserted by
 * `scripts/test/run-integration.mjs`. Clearing helpers call this guard first;
 * if any check fails, the helper throws BEFORE issuing any write statement.
 */

export const TEST_DATABASE_PREFIX = 'lifeos_test_';
export const TEST_GUARD_TABLE = 'public.lifeos_test_guard';
export const TEST_CLEAR_ROLE = 'lifeos_migrator';

export type Queryable = {
  query(text: string, values?: unknown[]): Promise<{ rows: Array<Record<string, unknown>> }>;
};

export type TestDatabaseGuard = {
  readonly databaseName: string;
  readonly runToken: string;
};

export class UnsafeTestDatabaseError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'UnsafeTestDatabaseError';
  }
}

export function getTestDatabaseGuard(
  env: NodeJS.ProcessEnv = process.env,
): TestDatabaseGuard | null {
  const databaseName = env.LIFEOS_TEST_DATABASE_NAME?.trim() ?? '';
  const runToken = env.LIFEOS_TEST_RUN_TOKEN?.trim() ?? '';
  if (databaseName === '' || runToken === '') {
    return null;
  }
  return { databaseName, runToken };
}

/**
 * Verifies (read-only) that `client` is connected to the disposable test
 * database created for this run, with the dedicated migrator role and a valid
 * marker row. Throws `UnsafeTestDatabaseError` on any mismatch.
 */
export async function assertIsolatedTestDatabase(
  client: Queryable,
  guard: TestDatabaseGuard | null = getTestDatabaseGuard(),
): Promise<void> {
  if (guard === null) {
    throw new UnsafeTestDatabaseError(
      'Integration tests require LIFEOS_TEST_DATABASE_NAME and LIFEOS_TEST_RUN_TOKEN. Run scripts/test/run-integration.sh instead of pointing tests at an existing database.',
    );
  }
  if (!guard.databaseName.startsWith(TEST_DATABASE_PREFIX)) {
    throw new UnsafeTestDatabaseError(
      `Refusing to clear database "${guard.databaseName}": test database names must start with ${TEST_DATABASE_PREFIX}.`,
    );
  }
  const identity = await client.query(
    'select current_database() as database_name, current_user as role_name',
  );
  const row = identity.rows[0];
  const databaseName = typeof row?.['database_name'] === 'string' ? row['database_name'] : '';
  const roleName = typeof row?.['role_name'] === 'string' ? row['role_name'] : '';
  if (databaseName !== guard.databaseName) {
    throw new UnsafeTestDatabaseError(
      `Refusing to clear database "${databaseName}": connection target does not match the run database "${guard.databaseName}".`,
    );
  }
  if (roleName !== TEST_CLEAR_ROLE) {
    throw new UnsafeTestDatabaseError(
      `Refusing to clear database "${databaseName}" as role "${roleName}": expected ${TEST_CLEAR_ROLE}.`,
    );
  }
  let marker: { run_token?: unknown; database_name?: unknown } | undefined;
  try {
    const result = await client.query(
      `select run_token, database_name from ${TEST_GUARD_TABLE} where id = 1`,
    );
    marker = result.rows[0];
  } catch {
    throw new UnsafeTestDatabaseError(
      `Refusing to clear database "${databaseName}": run marker table is missing.`,
    );
  }
  if (
    typeof marker?.['run_token'] !== 'string' ||
    typeof marker?.['database_name'] !== 'string' ||
    marker['run_token'] !== guard.runToken ||
    marker['database_name'] !== guard.databaseName
  ) {
    throw new UnsafeTestDatabaseError(
      `Refusing to clear database "${databaseName}": run marker does not match this test run.`,
    );
  }
}

export type ResetScope = 'ALL' | 'IAM';

const TABLES: Record<ResetScope, string> = {
  ALL: `core.audit_log, core.document_version, core.document, core.entry,
        iam.credential, iam.session, iam.grant, iam.membership, iam.workspace, iam.principal`,
  IAM: `iam.credential, iam.session, iam.grant, iam.membership, iam.workspace, iam.principal`,
};

/**
 * Guarded table reset. Only the migrator test role on the run database may
 * call this; the guard executes only SELECTs and throws before TRUNCATE.
 */
export async function resetTestDatabase(
  client: Queryable,
  scope: ResetScope = 'ALL',
  guard: TestDatabaseGuard | null = getTestDatabaseGuard(),
): Promise<void> {
  await assertIsolatedTestDatabase(client, guard);
  await client.query(`truncate table ${TABLES[scope]} cascade`);
}
