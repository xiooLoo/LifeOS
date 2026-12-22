import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { Pool } from 'pg';
import {
  bootstrapOwner,
  getCurrentDefaultWorkspaceId,
  listCurrentWorkspaces,
  lookupOwnerCredential,
  resolveSession,
} from '../../packages/database/src/auth-repository.ts';
import {
  createPrincipal,
  createSession,
  withIdentityTransaction,
  withTransaction,
} from '../../packages/database/src/iam-repository.ts';
import {
  generateSessionToken,
  hashPassword,
  hashSessionToken,
} from '../../packages/database/src/credential.ts';

const APP_URL = process.env.LIFEOS_TEST_APP_URL;
const MIGRATOR_URL = process.env.LIFEOS_TEST_MIGRATOR_URL;

if (!APP_URL || !MIGRATOR_URL) {
  throw new Error(
    'LIFEOS_TEST_APP_URL and LIFEOS_TEST_MIGRATOR_URL are required for integration tests.',
  );
}

const appPool = new Pool({
  connectionString: APP_URL,
  max: 4,
  application_name: 'lifeos_p405_auth_app_tests',
});
const migratorPool = new Pool({
  connectionString: MIGRATOR_URL,
  max: 4,
  application_name: 'lifeos_p405_auth_migrator_tests',
});

const PASSWORD = 'correct horse battery staple';
let passwordHash = '';

beforeAll(async () => {
  passwordHash = await hashPassword(PASSWORD);
});

afterAll(async () => {
  await appPool.end();
  await migratorPool.end();
});

beforeEach(async () => {
  await migratorPool.query(
    'truncate table iam.credential, iam.session, iam.grant, iam.membership, iam.workspace, iam.principal cascade',
  );
});

afterEach(async () => {
  // Leave the disposable database empty so local one-command startup can bootstrap/seed fresh.
  await migratorPool.query(
    `truncate table core.audit_log, core.document_version, core.document, core.entry,
       iam.credential, iam.session, iam.grant, iam.membership, iam.workspace, iam.principal cascade`,
  );
});

async function expectPgError(promise: Promise<unknown>, code: string): Promise<void> {
  await expect(promise).rejects.toMatchObject({ code });
}

async function seedOwner(
  input: { loginName?: string; displayName?: string; workspaceName?: string } = {},
): Promise<{ principalId: string; workspaceId: string }> {
  return withTransaction(migratorPool, (client) =>
    bootstrapOwner(client, {
      loginName: input.loginName ?? 'owner',
      passwordHash,
      displayName: input.displayName ?? 'Owner',
      workspaceName: input.workspaceName ?? 'Personal',
      workspaceType: 'PERSONAL',
    }),
  );
}

async function createAppSession(principalId: string, tokenHash: string): Promise<string> {
  const created = await withIdentityTransaction(appPool, { principalId }, (client) =>
    createSession(client, {
      principalId,
      tokenHash,
      expiresAt: new Date(Date.now() + 60 * 60 * 1000),
    }),
  );
  return created.id;
}

describe('A01 credential schema and privileges', () => {
  it('enables RLS with no policies, owner trigger and least-privilege function grants', async () => {
    const table = await migratorPool.query<{ relrowsecurity: boolean }>(
      `select c.relrowsecurity
         from pg_class c
         join pg_namespace n on n.oid = c.relnamespace
        where n.nspname = 'iam' and c.relname = 'credential'`,
    );
    expect(table.rows[0]?.relrowsecurity).toBe(true);

    const policies = await migratorPool.query<{ count: string }>(
      `select count(*)::text as count
         from pg_policies
        where schemaname = 'iam' and tablename = 'credential'`,
    );
    expect(policies.rows[0]?.count).toBe('0');

    const indexes = await migratorPool.query<{ indexname: string }>(
      `select indexname from pg_indexes where schemaname = 'iam' and tablename = 'credential'`,
    );
    expect(indexes.rows.map((row) => row.indexname)).toContain(
      'credential_login_name_lower_unique',
    );

    const triggers = await migratorPool.query<{ tgname: string }>(
      `select tgname
         from pg_trigger
        where tgrelid = 'iam.credential'::regclass and not tgisinternal`,
    );
    expect(triggers.rows.map((row) => row.tgname).sort()).toEqual([
      'credential_require_owner',
      'credential_touch_updated_at',
    ]);

    const functions = await migratorPool.query<{
      proname: string;
      prosecdef: boolean;
      proconfig: string[] | null;
      owner: string;
    }>(
      `select p.proname,
              p.prosecdef,
              p.proconfig,
              pg_get_userbyid(p.proowner) as owner
         from pg_proc p
         join pg_namespace n on n.oid = p.pronamespace
        where n.nspname = 'iam'
          and p.proname in (
            'lookup_owner_credential',
            'resolve_session',
            'current_default_workspace_id',
            'list_current_workspaces',
            'bootstrap_owner'
          )
        order by p.proname`,
    );
    expect(functions.rows).toHaveLength(5);
    for (const fn of functions.rows) {
      expect(fn.prosecdef).toBe(true);
      expect(fn.owner).toBe('lifeos_migrator');
      expect((fn.proconfig ?? []).join(',')).toContain('search_path=pg_catalog');
    }
  });

  it('denies direct credential access and bootstrap execution to the app role', async () => {
    for (const privilege of ['SELECT', 'INSERT', 'UPDATE', 'DELETE']) {
      const result = await appPool.query<{ allowed: boolean }>(
        `select has_table_privilege(current_user, 'iam.credential', $1) as allowed`,
        [privilege],
      );
      expect(result.rows[0]?.allowed).toBe(false);
    }

    const bootstrap = await migratorPool.query<{ allowed: boolean }>(
      `select has_function_privilege(
         'lifeos_app',
         'iam.bootstrap_owner(text,text,text,text,text)',
         'EXECUTE'
       ) as allowed`,
    );
    expect(bootstrap.rows[0]?.allowed).toBe(false);

    for (const signature of [
      'iam.lookup_owner_credential(text)',
      'iam.resolve_session(text)',
      'iam.current_default_workspace_id()',
      'iam.list_current_workspaces()',
    ]) {
      const result = await migratorPool.query<{ allowed: boolean }>(
        `select has_function_privilege('lifeos_app', $1, 'EXECUTE') as allowed`,
        [signature],
      );
      expect(result.rows[0]?.allowed).toBe(true);
    }
  });
});

describe('A02 controlled owner bootstrap', () => {
  it('creates exactly one OWNER with workspace, membership and credential', async () => {
    const owner = await seedOwner({
      loginName: 'Founder',
      displayName: 'Founder',
      workspaceName: 'Personal',
    });

    const principal = await migratorPool.query<{
      principalType: string;
      displayName: string;
      status: string;
    }>(
      `select principal_type as "principalType", display_name as "displayName", status
         from iam.principal where id = $1::uuid`,
      [owner.principalId],
    );
    expect(principal.rows[0]).toEqual({
      principalType: 'OWNER',
      displayName: 'Founder',
      status: 'ACTIVE',
    });

    const workspace = await migratorPool.query<{
      ownerPrincipalId: string;
      name: string;
      workspaceType: string;
      status: string;
    }>(
      `select owner_principal_id as "ownerPrincipalId", name, workspace_type as "workspaceType", status
         from iam.workspace where id = $1::uuid`,
      [owner.workspaceId],
    );
    expect(workspace.rows[0]).toEqual({
      ownerPrincipalId: owner.principalId,
      name: 'Personal',
      workspaceType: 'PERSONAL',
      status: 'ACTIVE',
    });

    const membership = await migratorPool.query<{
      role: string;
      status: string;
      revokedAt: Date | null;
    }>(
      `select role, status, revoked_at as "revokedAt"
         from iam.membership
        where workspace_id = $1::uuid and principal_id = $2::uuid`,
      [owner.workspaceId, owner.principalId],
    );
    expect(membership.rows[0]).toEqual({ role: 'OWNER', status: 'ACTIVE', revokedAt: null });

    const credential = await migratorPool.query<{ loginName: string; passwordHash: string }>(
      `select login_name as "loginName", password_hash as "passwordHash"
         from iam.credential where principal_id = $1::uuid`,
      [owner.principalId],
    );
    expect(credential.rows[0]).toEqual({ loginName: 'Founder', passwordHash });
  });

  it('rejects a second bootstrap and invalid inputs atomically', async () => {
    const owner = await seedOwner();
    await expectPgError(seedOwner({ loginName: 'second' }), '23505');

    const counts = await migratorPool.query<{
      principals: string;
      workspaces: string;
      credentials: string;
    }>(
      `select (select count(*)::text from iam.principal) as principals,
              (select count(*)::text from iam.workspace) as workspaces,
              (select count(*)::text from iam.credential) as credentials`,
    );
    expect(counts.rows[0]).toEqual({ principals: '1', workspaces: '1', credentials: '1' });

    await migratorPool.query(
      'truncate table iam.credential, iam.session, iam.grant, iam.membership, iam.workspace, iam.principal cascade',
    );

    await expectPgError(seedOwner({ loginName: '   ' }), '23514');
    await expectPgError(
      withTransaction(migratorPool, (client) =>
        bootstrapOwner(client, {
          loginName: 'owner',
          passwordHash: 'not-a-phc-hash',
          displayName: 'Owner',
          workspaceName: 'Personal',
          workspaceType: 'PERSONAL',
        }),
      ),
      '23514',
    );
    await expectPgError(seedOwner({ displayName: '   ' }), '23514');
    await expectPgError(seedOwner({ workspaceName: '   ' }), '23514');

    const afterRejected = await migratorPool.query<{ count: string }>(
      'select count(*)::text as count from iam.principal',
    );
    expect(afterRejected.rows[0]?.count).toBe('0');
    expect(owner.principalId).toBeTruthy();
  });

  it('enforces OWNER-only credentials, hash format, login uniqueness and timestamp triggers', async () => {
    const owner = await seedOwner();
    const agent = await withTransaction(migratorPool, (client) =>
      createPrincipal(client, { principalType: 'AGENT', displayName: 'Agent' }),
    );

    await expectPgError(
      migratorPool.query(
        `insert into iam.credential (principal_id, login_name, password_hash)
         values ($1::uuid, 'agent', $2)`,
        [agent.id, passwordHash],
      ),
      '23514',
    );

    await expectPgError(
      migratorPool.query(
        `update iam.credential set password_hash = 'plaintext-secret' where principal_id = $1::uuid`,
        [owner.principalId],
      ),
      '23514',
    );

    const disabledOwnerId =
      (
        await migratorPool.query<{ id: string }>(
          `insert into iam.principal (principal_type, display_name, status)
           values ('OWNER', 'Legacy Owner', 'DISABLED')
           returning id`,
        )
      ).rows[0]?.id ?? '';
    expect(disabledOwnerId).not.toBe('');
    await expectPgError(
      migratorPool.query(
        `insert into iam.credential (principal_id, login_name, password_hash)
         values ($1::uuid, 'OWNER', $2)`,
        [disabledOwnerId, passwordHash],
      ),
      '23505',
    );

    const before = await migratorPool.query<{ updatedAt: Date }>(
      `select updated_at as "updatedAt" from iam.credential where principal_id = $1::uuid`,
      [owner.principalId],
    );
    await new Promise((resolve) => setTimeout(resolve, 15));
    await migratorPool.query(
      `update iam.credential set login_name = 'renamed-owner' where principal_id = $1::uuid`,
      [owner.principalId],
    );
    const after = await migratorPool.query<{ updatedAt: Date }>(
      `select updated_at as "updatedAt" from iam.credential where principal_id = $1::uuid`,
      [owner.principalId],
    );
    expect(after.rows[0]?.updatedAt.getTime()).toBeGreaterThan(
      before.rows[0]?.updatedAt.getTime() ?? 0,
    );
  });
});

describe('A03 application role cannot reach credentials directly', () => {
  it('rejects direct credential SQL and bootstrap execution with 42501', async () => {
    const owner = await seedOwner();

    await expectPgError(appPool.query('select * from iam.credential'), '42501');
    await expectPgError(
      appPool.query(
        `insert into iam.credential (principal_id, login_name, password_hash)
         values ($1::uuid, 'x', $2)`,
        [owner.principalId, passwordHash],
      ),
      '42501',
    );
    await expectPgError(
      appPool.query(
        `update iam.credential set login_name = 'hijacked' where principal_id = $1::uuid`,
        [owner.principalId],
      ),
      '42501',
    );
    await expectPgError(
      appPool.query(`delete from iam.credential where principal_id = $1::uuid`, [
        owner.principalId,
      ]),
      '42501',
    );
    await expectPgError(
      appPool.query(`select * from iam.bootstrap_owner('x', $1, 'X', 'X', 'PERSONAL')`, [
        passwordHash,
      ]),
      '42501',
    );
  });
});

describe('A04 credential lookup', () => {
  it('looks up the active owner case-insensitively and hides missing or disabled owners', async () => {
    const owner = await seedOwner({ loginName: 'Founder' });

    const found = await withTransaction(appPool, (client) =>
      lookupOwnerCredential(client, '  founder  '),
    );
    expect(found).toEqual({ principalId: owner.principalId, passwordHash });

    expect(
      await withTransaction(appPool, (client) => lookupOwnerCredential(client, 'nobody')),
    ).toBeNull();
    expect(
      await withTransaction(appPool, (client) => lookupOwnerCredential(client, '   ')),
    ).toBeNull();

    await migratorPool.query(`update iam.principal set status = 'DISABLED' where id = $1::uuid`, [
      owner.principalId,
    ]);
    expect(
      await withTransaction(appPool, (client) => lookupOwnerCredential(client, 'founder')),
    ).toBeNull();
  });
});

describe('A05 session resolution', () => {
  it('resolves an active session by token hash and rejects unknown or malformed hashes', async () => {
    const owner = await seedOwner();
    const token = generateSessionToken();
    const tokenHash = hashSessionToken(token);
    const sessionId = await createAppSession(owner.principalId, tokenHash);

    const resolved = await withTransaction(appPool, (client) => resolveSession(client, tokenHash));
    expect(resolved).toMatchObject({
      sessionId,
      principalId: owner.principalId,
      principalType: 'OWNER',
      displayName: 'Owner',
    });
    expect(resolved?.expiresAt).toBeInstanceOf(Date);

    expect(
      await withTransaction(appPool, (client) => resolveSession(client, '0'.repeat(64))),
    ).toBeNull();
    expect(await withTransaction(appPool, (client) => resolveSession(client, 'short'))).toBeNull();
  });

  it('rejects expired, revoked and disabled-principal sessions', async () => {
    const owner = await seedOwner();

    const expiredHash = hashSessionToken(generateSessionToken());
    await createAppSession(owner.principalId, expiredHash);
    await migratorPool.query(
      `update iam.session
          set created_at = now() - interval '2 hours',
              expires_at = now() - interval '1 hour'
        where token_hash = $1`,
      [expiredHash],
    );
    expect(
      await withTransaction(appPool, (client) => resolveSession(client, expiredHash)),
    ).toBeNull();

    const revokedHash = hashSessionToken(generateSessionToken());
    await createAppSession(owner.principalId, revokedHash);
    await migratorPool.query(`update iam.session set revoked_at = now() where token_hash = $1`, [
      revokedHash,
    ]);
    expect(
      await withTransaction(appPool, (client) => resolveSession(client, revokedHash)),
    ).toBeNull();

    const disabledHash = hashSessionToken(generateSessionToken());
    await createAppSession(owner.principalId, disabledHash);
    await migratorPool.query(`update iam.principal set status = 'DISABLED' where id = $1::uuid`, [
      owner.principalId,
    ]);
    expect(
      await withTransaction(appPool, (client) => resolveSession(client, disabledHash)),
    ).toBeNull();
  });
});

describe('A06 workspace context helpers', () => {
  it('returns nothing without an identity context and the owned workspace with one', async () => {
    const owner = await seedOwner();

    expect(
      await withTransaction(appPool, (client) => getCurrentDefaultWorkspaceId(client)),
    ).toBeNull();
    expect(await withTransaction(appPool, (client) => listCurrentWorkspaces(client))).toEqual([]);

    const context = await withIdentityTransaction(
      appPool,
      { principalId: owner.principalId },
      async (client) => ({
        defaultWorkspaceId: await getCurrentDefaultWorkspaceId(client),
        workspaces: await listCurrentWorkspaces(client),
      }),
    );
    expect(context.defaultWorkspaceId).toBe(owner.workspaceId);
    expect(context.workspaces).toEqual([
      {
        workspaceId: owner.workspaceId,
        name: 'Personal',
        workspaceType: 'PERSONAL',
        role: 'OWNER',
        isOwner: true,
      },
    ]);
  });

  it('prefers the earliest owned workspace and omits revoked memberships', async () => {
    const owner = await seedOwner();
    const workWorkspaceId = '00000000-0000-4000-8000-0000000000a2';

    await migratorPool.query(
      `insert into iam.workspace (id, owner_principal_id, name, workspace_type, status, created_at)
       values ($1::uuid, $2::uuid, 'Work', 'WORK', 'ACTIVE', now() + interval '1 minute')`,
      [workWorkspaceId, owner.principalId],
    );
    await migratorPool.query(
      `insert into iam.membership (workspace_id, principal_id, role, status)
       values ($1::uuid, $2::uuid, 'OWNER', 'ACTIVE')`,
      [workWorkspaceId, owner.principalId],
    );

    const beforeRevoke = await withIdentityTransaction(
      appPool,
      { principalId: owner.principalId },
      async (client) => ({
        defaultWorkspaceId: await getCurrentDefaultWorkspaceId(client),
        workspaces: await listCurrentWorkspaces(client),
      }),
    );
    expect(beforeRevoke.defaultWorkspaceId).toBe(owner.workspaceId);
    expect(beforeRevoke.workspaces.map((row) => row.workspaceId)).toEqual([
      owner.workspaceId,
      workWorkspaceId,
    ]);

    await migratorPool.query(
      `update iam.membership
          set status = 'DISABLED', revoked_at = now()
        where workspace_id = $1::uuid and principal_id = $2::uuid`,
      [owner.workspaceId, owner.principalId],
    );

    const afterRevoke = await withIdentityTransaction(
      appPool,
      { principalId: owner.principalId },
      async (client) => ({
        defaultWorkspaceId: await getCurrentDefaultWorkspaceId(client),
        workspaces: await listCurrentWorkspaces(client),
      }),
    );
    expect(afterRevoke.defaultWorkspaceId).toBe(workWorkspaceId);
    expect(afterRevoke.workspaces.map((row) => row.workspaceId)).toEqual([workWorkspaceId]);
  });
});
