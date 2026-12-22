import 'reflect-metadata';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { Pool } from 'pg';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { createApiApp } from '../../apps/api/src/app.ts';
import type { AuthSessionPayload } from '../../packages/contracts/src/index.ts';
import { bootstrapOwner } from '../../packages/database/src/auth-repository.ts';
import { hashPassword, hashSessionToken } from '../../packages/database/src/credential.ts';
import { withTransaction } from '../../packages/database/src/iam-repository.ts';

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
  application_name: 'lifeos_p405_api_tests',
});
const migratorPool = new Pool({
  connectionString: MIGRATOR_URL,
  max: 4,
  application_name: 'lifeos_p405_api_migrator_tests',
});

const PASSWORD = 'correct horse battery staple';
let passwordHash = '';
let app: NestFastifyApplication;
let owner: { principalId: string; workspaceId: string };

type LoginBody = {
  data: AuthSessionPayload;
  meta: { requestId: string; createdAt: string };
};
type ErrorBody = { error: { code: string; message: string; requestId: string } };
type SessionRow = {
  principalId: string;
  tokenHash: string;
  expiresAt: Date;
  revokedAt: Date | null;
  lastSeenAt: Date | null;
};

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
  owner = await withTransaction(migratorPool, (client) =>
    bootstrapOwner(client, {
      loginName: 'owner',
      passwordHash,
      displayName: 'Owner',
      workspaceName: 'Personal',
      workspaceType: 'PERSONAL',
    }),
  );
  app = await createApiApp({
    pool: appPool,
    cookieSecure: true,
    sessionTtlSeconds: 3600,
    loginMaxAttempts: 3,
    loginWindowMs: 60_000,
  });
});

afterEach(async () => {
  await app.close();
  // Leave the disposable database empty so local one-command startup can bootstrap/seed fresh.
  await migratorPool.query(
    `truncate table core.audit_log, core.document_version, core.document, core.entry,
       iam.credential, iam.session, iam.grant, iam.membership, iam.workspace, iam.principal cascade`,
  );
});

function headerValue(value: string | string[] | undefined): string {
  if (Array.isArray(value)) {
    return value[0] ?? '';
  }
  return value ?? '';
}

function cookieTokenFrom(setCookie: string): string {
  const prefix = 'lifeos_session=';
  if (!setCookie.startsWith(prefix)) {
    return '';
  }
  return setCookie.slice(prefix.length).split(';')[0] ?? '';
}

function injectRequest(
  method: 'GET' | 'POST',
  url: string,
  options: { headers?: Record<string, string>; payload?: Record<string, unknown> } = {},
) {
  const http = app.getHttpAdapter().getInstance();
  return http.inject({
    method,
    url,
    ...(options.headers === undefined ? {} : { headers: options.headers }),
    ...(options.payload === undefined ? {} : { payload: options.payload }),
  });
}

async function sessionRows(): Promise<SessionRow[]> {
  const { rows } = await migratorPool.query<SessionRow>(
    `select principal_id as "principalId",
            token_hash as "tokenHash",
            expires_at as "expiresAt",
            revoked_at as "revokedAt",
            last_seen_at as "lastSeenAt"
       from iam.session
      order by created_at, id`,
  );
  return rows;
}

async function login(
  loginName = 'owner',
  password = PASSWORD,
): Promise<Awaited<ReturnType<typeof injectRequest>>> {
  return injectRequest('POST', '/api/v1/auth/login', {
    payload: { loginName, password },
  });
}

describe('H01 successful login', () => {
  it('creates a hashed session, sets a hardened cookie and returns the session payload', async () => {
    const response = await login();
    expect(response.statusCode).toBe(200);
    const body = response.json() as LoginBody;
    expect(body.meta.requestId).toMatch(/^req_/);
    expect(body.data.principal).toEqual({
      id: owner.principalId,
      type: 'OWNER',
      displayName: 'Owner',
    });
    expect(body.data.workspace).toEqual({
      id: owner.workspaceId,
      name: 'Personal',
      workspaceType: 'PERSONAL',
      role: 'OWNER',
      isOwner: true,
    });
    expect(body.data.csrfToken).toHaveLength(43);
    expect(Number.isNaN(Date.parse(body.data.expiresAt))).toBe(false);

    const setCookie = headerValue(response.headers['set-cookie']);
    expect(setCookie).toContain('lifeos_session=');
    expect(setCookie).toContain('Path=/');
    expect(setCookie).toContain('HttpOnly');
    expect(setCookie).toContain('SameSite=Strict');
    expect(setCookie).toContain('Secure');
    expect(setCookie).toContain('Max-Age=3600');

    const token = cookieTokenFrom(setCookie);
    expect(token).toHaveLength(43);

    const sessions = await sessionRows();
    expect(sessions).toHaveLength(1);
    expect(sessions[0]?.principalId).toBe(owner.principalId);
    expect(sessions[0]?.tokenHash).toBe(hashSessionToken(token));
    expect(sessions[0]?.tokenHash).not.toContain(token);
    expect(sessions[0]?.revokedAt).toBeNull();
    expect(sessions[0]?.lastSeenAt).toBeNull();
    expect(sessions[0]?.expiresAt).toBeInstanceOf(Date);

    expect(response.body).not.toContain(PASSWORD);
    expect(response.body).not.toContain(passwordHash);
    expect(response.body).not.toContain(token);
  });
});

describe('H02 invalid credentials', () => {
  it('returns the same 401 envelope for wrong password and unknown login', async () => {
    const wrong = await login('owner', 'wrong-password-value');
    expect(wrong.statusCode).toBe(401);
    const wrongBody = wrong.json() as ErrorBody;
    expect(wrongBody.error.code).toBe('INVALID_CREDENTIALS');
    expect(wrongBody.error.requestId).toMatch(/^req_/);
    expect(wrong.headers['set-cookie']).toBeUndefined();

    const unknown = await login('nobody', 'wrong-password-value');
    expect(unknown.statusCode).toBe(401);
    const unknownBody = unknown.json() as ErrorBody;
    expect(unknownBody.error.code).toBe(wrongBody.error.code);
    expect(unknownBody.error.message).toBe(wrongBody.error.message);
    expect(unknown.headers['set-cookie']).toBeUndefined();

    expect(await sessionRows()).toHaveLength(0);
  });
});

describe('H03 request validation', () => {
  it('rejects malformed login payloads with 400 INVALID_REQUEST', async () => {
    const invalidPayloads: Array<Record<string, unknown>> = [
      {},
      { loginName: 'owner' },
      { loginName: '   ', password: PASSWORD },
      { loginName: 'owner', password: 123 },
      { loginName: 'a'.repeat(101), password: PASSWORD },
    ];
    for (const payload of invalidPayloads) {
      const response = await injectRequest('POST', '/api/v1/auth/login', { payload });
      expect(response.statusCode).toBe(400);
      expect((response.json() as ErrorBody).error.code).toBe('INVALID_REQUEST');
    }
    expect(await sessionRows()).toHaveLength(0);
  });
});

describe('H04 login rate limiting', () => {
  it('blocks after consecutive failures with 429 and Retry-After, and resets after success', async () => {
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const response = await login('owner', 'wrong-password-value');
      expect(response.statusCode).toBe(401);
    }
    const blocked = await login('owner', PASSWORD);
    expect(blocked.statusCode).toBe(429);
    expect((blocked.json() as ErrorBody).error.code).toBe('RATE_LIMITED');
    expect(Number(headerValue(blocked.headers['retry-after']))).toBeGreaterThan(0);
    expect(await sessionRows()).toHaveLength(0);
  });

  it('clears failure count after a successful login', async () => {
    expect((await login('owner', 'wrong-password-value')).statusCode).toBe(401);
    expect((await login('owner', 'wrong-password-value')).statusCode).toBe(401);
    expect((await login('owner', PASSWORD)).statusCode).toBe(200);
    expect((await login('owner', 'wrong-password-value')).statusCode).toBe(401);
    expect((await login('owner', 'wrong-password-value')).statusCode).toBe(401);
    expect((await login('owner', PASSWORD)).statusCode).toBe(200);
    expect(await sessionRows()).toHaveLength(2);
  });
});

describe('H05 unauthenticated access', () => {
  it('rejects missing, malformed and unknown session cookies on /me', async () => {
    const noCookie = await injectRequest('GET', '/api/v1/me');
    expect(noCookie.statusCode).toBe(401);
    expect((noCookie.json() as ErrorBody).error.code).toBe('UNAUTHENTICATED');

    const malformed = await injectRequest('GET', '/api/v1/me', {
      headers: { cookie: 'lifeos_session=not-a-valid-token' },
    });
    expect(malformed.statusCode).toBe(401);

    const unknown = await injectRequest('GET', '/api/v1/me', {
      headers: { cookie: `lifeos_session=${'A'.repeat(43)}` },
    });
    expect(unknown.statusCode).toBe(401);
  });
});

describe('H06 authenticated /me', () => {
  it('returns the same session payload and refreshes last_seen_at', async () => {
    const loginResponse = await login();
    const loginBody = loginResponse.json() as LoginBody;
    const token = cookieTokenFrom(headerValue(loginResponse.headers['set-cookie']));

    const response = await injectRequest('GET', '/api/v1/me', {
      headers: { cookie: `lifeos_session=${token}` },
    });
    expect(response.statusCode).toBe(200);
    const body = response.json() as LoginBody;
    expect(body.data).toEqual(loginBody.data);
    expect(body.meta.requestId).toMatch(/^req_/);

    const sessions = await sessionRows();
    expect(sessions[0]?.lastSeenAt).toBeInstanceOf(Date);
  });
});

describe('H07 expired, revoked and disabled sessions', () => {
  it('rejects an expired session', async () => {
    const loginResponse = await login();
    const token = cookieTokenFrom(headerValue(loginResponse.headers['set-cookie']));
    await migratorPool.query(
      `update iam.session
          set created_at = now() - interval '2 hours',
              expires_at = now() - interval '1 hour'
        where token_hash = $1`,
      [hashSessionToken(token)],
    );
    const response = await injectRequest('GET', '/api/v1/me', {
      headers: { cookie: `lifeos_session=${token}` },
    });
    expect(response.statusCode).toBe(401);
  });

  it('rejects a revoked session', async () => {
    const loginResponse = await login();
    const token = cookieTokenFrom(headerValue(loginResponse.headers['set-cookie']));
    await migratorPool.query(`update iam.session set revoked_at = now() where token_hash = $1`, [
      hashSessionToken(token),
    ]);
    const response = await injectRequest('GET', '/api/v1/me', {
      headers: { cookie: `lifeos_session=${token}` },
    });
    expect(response.statusCode).toBe(401);
  });

  it('invalidates sessions and further logins when the owner is disabled', async () => {
    const loginResponse = await login();
    const token = cookieTokenFrom(headerValue(loginResponse.headers['set-cookie']));
    await migratorPool.query(`update iam.principal set status = 'DISABLED' where id = $1::uuid`, [
      owner.principalId,
    ]);

    const meResponse = await injectRequest('GET', '/api/v1/me', {
      headers: { cookie: `lifeos_session=${token}` },
    });
    expect(meResponse.statusCode).toBe(401);

    const relogin = await login();
    expect(relogin.statusCode).toBe(401);
    expect((relogin.json() as ErrorBody).error.code).toBe('INVALID_CREDENTIALS');
  });
});

describe('H08 workspaces listing', () => {
  it('lists active workspaces for an authenticated session and requires auth otherwise', async () => {
    const unauthenticated = await injectRequest('GET', '/api/v1/workspaces');
    expect(unauthenticated.statusCode).toBe(401);

    const loginResponse = await login();
    const token = cookieTokenFrom(headerValue(loginResponse.headers['set-cookie']));
    const response = await injectRequest('GET', '/api/v1/workspaces', {
      headers: { cookie: `lifeos_session=${token}` },
    });
    expect(response.statusCode).toBe(200);
    const body = response.json() as {
      data: Array<{
        id: string;
        name: string;
        workspaceType: string;
        role: string;
        isOwner: boolean;
      }>;
      meta: { requestId: string };
    };
    expect(body.data).toEqual([
      {
        id: owner.workspaceId,
        name: 'Personal',
        workspaceType: 'PERSONAL',
        role: 'OWNER',
        isOwner: true,
      },
    ]);
  });
});

describe('H09 logout and CSRF protection', () => {
  it('requires a valid CSRF token, then revokes the session and clears the cookie', async () => {
    const noSession = await injectRequest('POST', '/api/v1/auth/logout');
    expect(noSession.statusCode).toBe(401);

    const loginResponse = await login();
    const loginBody = loginResponse.json() as LoginBody;
    const token = cookieTokenFrom(headerValue(loginResponse.headers['set-cookie']));
    const cookieHeader = { cookie: `lifeos_session=${token}` };

    const missingCsrf = await injectRequest('POST', '/api/v1/auth/logout', {
      headers: cookieHeader,
    });
    expect(missingCsrf.statusCode).toBe(403);
    expect((missingCsrf.json() as ErrorBody).error.code).toBe('CSRF_FAILED');

    const wrongCsrf = await injectRequest('POST', '/api/v1/auth/logout', {
      headers: { ...cookieHeader, 'x-csrf-token': 'x'.repeat(43) },
    });
    expect(wrongCsrf.statusCode).toBe(403);

    const stillValid = await injectRequest('GET', '/api/v1/me', { headers: cookieHeader });
    expect(stillValid.statusCode).toBe(200);

    const logout = await injectRequest('POST', '/api/v1/auth/logout', {
      headers: { ...cookieHeader, 'x-csrf-token': loginBody.data.csrfToken },
    });
    expect(logout.statusCode).toBe(204);
    const clearCookie = headerValue(logout.headers['set-cookie']);
    expect(clearCookie).toContain('lifeos_session=;');
    expect(clearCookie).toContain('Max-Age=0');
    expect(clearCookie).toContain('HttpOnly');
    expect(clearCookie).toContain('SameSite=Strict');
    expect(clearCookie).toContain('Secure');

    const afterLogout = await injectRequest('GET', '/api/v1/me', { headers: cookieHeader });
    expect(afterLogout.statusCode).toBe(401);

    const sessions = await sessionRows();
    expect(sessions[0]?.revokedAt).toBeInstanceOf(Date);
  });

  it('binds the CSRF token to its own session', async () => {
    const first = await login();
    const second = await login();
    const firstBody = first.json() as LoginBody;
    const secondBody = second.json() as LoginBody;
    const firstToken = cookieTokenFrom(headerValue(first.headers['set-cookie']));
    const secondToken = cookieTokenFrom(headerValue(second.headers['set-cookie']));

    const crossSession = await injectRequest('POST', '/api/v1/auth/logout', {
      headers: {
        cookie: `lifeos_session=${firstToken}`,
        'x-csrf-token': secondBody.data.csrfToken,
      },
    });
    expect(crossSession.statusCode).toBe(403);

    const ownSession = await injectRequest('POST', '/api/v1/auth/logout', {
      headers: {
        cookie: `lifeos_session=${firstToken}`,
        'x-csrf-token': firstBody.data.csrfToken,
      },
    });
    expect(ownSession.statusCode).toBe(204);

    const secondStillValid = await injectRequest('GET', '/api/v1/me', {
      headers: { cookie: `lifeos_session=${secondToken}` },
    });
    expect(secondStillValid.statusCode).toBe(200);
  });
});

describe('H10 health regression', () => {
  it('keeps the existing health endpoints available', async () => {
    const response = await injectRequest('GET', '/api/v1/health/live');
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ status: 'ok', service: 'lifeos-api' });
  });
});
