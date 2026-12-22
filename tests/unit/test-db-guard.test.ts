import { describe, expect, it } from 'vitest';
import {
  assertIsolatedTestDatabase,
  resetTestDatabase,
  UnsafeTestDatabaseError,
  type Queryable,
  type TestDatabaseGuard,
} from '../integration/helpers/test-db-guard.ts';

type MockClient = Queryable & { queries: string[] };

function mockClient(
  handler: (
    sql: string,
  ) => Promise<{ rows: Array<Record<string, unknown>> }> | { rows: Array<Record<string, unknown>> },
): MockClient {
  const queries: string[] = [];
  return {
    queries,
    async query(sql: string) {
      queries.push(sql);
      return handler(sql);
    },
  };
}

const GUARD: TestDatabaseGuard = { databaseName: 'lifeos_test_run42', runToken: 'token-42' };

function isWriteStatement(sql: string): boolean {
  return /^\s*(truncate|insert|update|delete|drop|alter|create)\b/i.test(sql);
}

describe('integration test database guard', () => {
  it('aborts before any query when the run guard environment is missing', async () => {
    const client = mockClient(() => ({ rows: [] }));
    await expect(assertIsolatedTestDatabase(client, null)).rejects.toBeInstanceOf(
      UnsafeTestDatabaseError,
    );
    expect(client.queries).toEqual([]);
  });

  it('rejects a guard whose database name is not a dedicated lifeos_test database', async () => {
    const client = mockClient(() => ({ rows: [] }));
    await expect(
      assertIsolatedTestDatabase(client, { databaseName: 'lifeos_p404_dev', runToken: 't' }),
    ).rejects.toBeInstanceOf(UnsafeTestDatabaseError);
    await expect(
      assertIsolatedTestDatabase(client, { databaseName: 'lifeos', runToken: 't' }),
    ).rejects.toBeInstanceOf(UnsafeTestDatabaseError);
    expect(client.queries).toEqual([]);
  });

  it('performs zero writes when the connection points at an existing demo-like database', async () => {
    const client = mockClient((sql) => {
      if (sql.includes('current_database()')) {
        return { rows: [{ database_name: 'lifeos', role_name: 'lifeos_migrator' }] };
      }
      return { rows: [] };
    });
    await expect(resetTestDatabase(client, 'ALL', GUARD)).rejects.toBeInstanceOf(
      UnsafeTestDatabaseError,
    );
    expect(client.queries).toHaveLength(1);
    expect(client.queries.some(isWriteStatement)).toBe(false);
  });

  it('performs zero writes when the run marker row is missing', async () => {
    const client = mockClient((sql) => {
      if (sql.includes('current_database()')) {
        return { rows: [{ database_name: GUARD.databaseName, role_name: 'lifeos_migrator' }] };
      }
      if (sql.includes('lifeos_test_guard')) {
        throw new Error('relation "public.lifeos_test_guard" does not exist');
      }
      return { rows: [] };
    });
    await expect(resetTestDatabase(client, 'ALL', GUARD)).rejects.toBeInstanceOf(
      UnsafeTestDatabaseError,
    );
    expect(client.queries).toHaveLength(2);
    expect(client.queries.some(isWriteStatement)).toBe(false);
  });

  it('performs zero writes when the run token or clearing role does not match', async () => {
    const wrongToken = mockClient((sql) => {
      if (sql.includes('current_database()')) {
        return { rows: [{ database_name: GUARD.databaseName, role_name: 'lifeos_migrator' }] };
      }
      return {
        rows: [{ run_token: 'other-run', database_name: GUARD.databaseName }],
      };
    });
    await expect(assertIsolatedTestDatabase(wrongToken, GUARD)).rejects.toBeInstanceOf(
      UnsafeTestDatabaseError,
    );
    expect(wrongToken.queries.some(isWriteStatement)).toBe(false);

    const wrongRole = mockClient((sql) => {
      if (sql.includes('current_database()')) {
        return { rows: [{ database_name: GUARD.databaseName, role_name: 'yangjinpeng' }] };
      }
      return {
        rows: [{ run_token: GUARD.runToken, database_name: GUARD.databaseName }],
      };
    });
    await expect(assertIsolatedTestDatabase(wrongRole, GUARD)).rejects.toBeInstanceOf(
      UnsafeTestDatabaseError,
    );
    expect(wrongRole.queries.some(isWriteStatement)).toBe(false);
  });

  it('clears only after database, role and run marker all match', async () => {
    const client = mockClient((sql) => {
      if (sql.includes('current_database()')) {
        return { rows: [{ database_name: GUARD.databaseName, role_name: 'lifeos_migrator' }] };
      }
      if (sql.includes('lifeos_test_guard')) {
        return {
          rows: [{ run_token: GUARD.runToken, database_name: GUARD.databaseName }],
        };
      }
      return { rows: [] };
    });
    await resetTestDatabase(client, 'ALL', GUARD);
    expect(client.queries).toHaveLength(3);
    expect(client.queries[2]).toMatch(/^truncate table core\.audit_log/);
    expect(client.queries.slice(0, 2).some(isWriteStatement)).toBe(false);
  });
});
