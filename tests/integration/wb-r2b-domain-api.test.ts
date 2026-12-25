import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { Pool } from 'pg';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { createApiApp } from '../../apps/api/src/app.ts';
import { bootstrapOwner } from '../../packages/database/src/auth-repository.ts';
import { hashPassword } from '../../packages/database/src/credential.ts';
import { withTransaction } from '../../packages/database/src/iam-repository.ts';
import { PosixStorageAdapter } from '../../packages/storage/src/posix-adapter.ts';
import { resetTestDatabase } from './helpers/test-db-guard.ts';

const APP_URL = process.env.LIFEOS_TEST_APP_URL;
const MIGRATOR_URL = process.env.LIFEOS_TEST_MIGRATOR_URL;

if (!APP_URL || !MIGRATOR_URL) {
  throw new Error('LIFEOS_TEST_APP_URL and LIFEOS_TEST_MIGRATOR_URL are required.');
}

const appPool = new Pool({
  connectionString: APP_URL,
  max: 4,
  application_name: 'lifeos_w3_domain_api',
});
const migratorPool = new Pool({
  connectionString: MIGRATOR_URL,
  max: 4,
  application_name: 'lifeos_w3_domain_api_migrator',
});

const PASSWORD = 'correct horse battery staple';
let passwordHash = '';
let storageRoot = '';
let app: NestFastifyApplication;

type ErrorBody = { error: { code: string; message: string; requestId: string } };
type AuthContext = { cookie: string; csrf: string };

beforeAll(async () => {
  passwordHash = await hashPassword(PASSWORD);
  storageRoot = await mkdtemp(path.join(tmpdir(), 'lifeos-w3-domain-'));
});

afterAll(async () => {
  await appPool.end();
  await migratorPool.end();
  await rm(storageRoot, { recursive: true, force: true });
});

beforeEach(async () => {
  await resetTestDatabase(migratorPool, 'ALL');
  await withTransaction(migratorPool, (client) =>
    bootstrapOwner(client, {
      loginName: 'owner',
      passwordHash,
      displayName: 'Owner',
      workspaceName: 'Personal',
      workspaceType: 'PERSONAL',
    }),
  );
  app = await createApiApp(
    { pool: appPool, cookieSecure: true, sessionTtlSeconds: 3600 },
    {
      pool: appPool,
      storage: new PosixStorageAdapter({ rootDir: storageRoot }),
      maxUploadBytes: 5 * 1024 * 1024,
    },
  );
});

afterEach(async () => {
  await app.close();
  await resetTestDatabase(migratorPool, 'ALL');
});

function headerValue(value: string | string[] | undefined): string {
  if (Array.isArray(value)) {
    return value[0] ?? '';
  }
  return value ?? '';
}

function injectRequest(
  method: 'GET' | 'POST' | 'PATCH' | 'DELETE',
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

async function authenticate(): Promise<AuthContext> {
  const response = await injectRequest('POST', '/api/v1/auth/login', {
    payload: { loginName: 'owner', password: PASSWORD },
  });
  expect(response.statusCode).toBe(200);
  const body = response.json() as { data: { csrfToken: string } };
  const setCookie = headerValue(response.headers['set-cookie']);
  const token = setCookie.slice('lifeos_session='.length).split(';')[0] ?? '';
  return { cookie: `lifeos_session=${token}`, csrf: body.data.csrfToken };
}

function authed(auth: AuthContext, headers: Record<string, string> = {}): Record<string, string> {
  return { cookie: auth.cookie, 'x-csrf-token': auth.csrf, ...headers };
}

function dataOf<T>(response: { json: () => unknown }): T {
  return (response.json() as { data: T }).data;
}

describe('W3 domain extension API', () => {
  it('D01: people, places, relations, tags and entities with authorization and audit', async () => {
    const anonymous = await injectRequest('GET', '/api/v1/people');
    expect(anonymous.statusCode).toBe(401);

    const auth = await authenticate();

    const personResponse = await injectRequest('POST', '/api/v1/people', {
      headers: authed(auth),
      payload: {
        displayName: '合成人物甲',
        birthday: '1990-05-01',
        birthdayPrecision: 'DAY',
        bio: '仅用于集成测试的合成人物。',
        sensitivity: 2,
      },
    });
    expect(personResponse.statusCode).toBe(201);
    const personId = dataOf<{ id: string }>(personResponse).id;

    const placeResponse = await injectRequest('POST', '/api/v1/places', {
      headers: authed(auth),
      payload: {
        name: '合成地点甲',
        latitude: 31.2304,
        longitude: 121.4737,
        locationPrecision: 'CITY',
        sensitivity: 2,
      },
    });
    expect(placeResponse.statusCode).toBe(201);
    const placeId = dataOf<{ id: string }>(placeResponse).id;

    const relationResponse = await injectRequest('POST', '/api/v1/relations', {
      headers: authed(auth),
      payload: {
        fromEntityId: personId,
        toEntityId: placeId,
        relationType: 'VISITED',
        confidence: 0.9,
        verification: 'OWNER_CONFIRMED',
      },
    });
    expect(relationResponse.statusCode).toBe(201);
    const relationId = dataOf<{ id: string }>(relationResponse).id;

    const missingReference = await injectRequest('POST', '/api/v1/relations', {
      headers: authed(auth),
      payload: {
        fromEntityId: randomUUID(),
        toEntityId: placeId,
        relationType: 'VISITED',
      },
    });
    expect(missingReference.statusCode).toBe(400);
    expect((missingReference.json() as ErrorBody).error.code).toBe('INVALID_REFERENCE');

    const tagResponse = await injectRequest('POST', '/api/v1/tags', {
      headers: authed(auth),
      payload: { name: '合成标签' },
    });
    expect(tagResponse.statusCode).toBe(201);
    const tagId = dataOf<{ id: string }>(tagResponse).id;

    const duplicateTag = await injectRequest('POST', '/api/v1/tags', {
      headers: authed(auth),
      payload: { name: '合成标签' },
    });
    expect(duplicateTag.statusCode).toBe(409);

    const attachResponse = await injectRequest(
      'POST',
      `/api/v1/tags/${tagId}/entities/${personId}`,
      {
        headers: authed(auth),
      },
    );
    expect(attachResponse.statusCode).toBe(200);

    const tags = dataOf<Array<{ id: string; name: string; entityCount: number }>>(
      await injectRequest('GET', '/api/v1/tags', { headers: authed(auth) }),
    );
    expect(tags).toEqual([
      expect.objectContaining({ id: tagId, name: '合成标签', entityCount: 1 }),
    ]);

    const people = dataOf<Array<{ entityId: string; displayName: string }>>(
      await injectRequest('GET', '/api/v1/people', { headers: authed(auth) }),
    );
    expect(people).toEqual([
      expect.objectContaining({ entityId: personId, displayName: '合成人物甲' }),
    ]);

    const places = dataOf<Array<{ entityId: string; name: string }>>(
      await injectRequest('GET', '/api/v1/places', { headers: authed(auth) }),
    );
    expect(places).toEqual([expect.objectContaining({ entityId: placeId, name: '合成地点甲' })]);

    const relations = dataOf<Array<{ id: string; fromEntityId: string; toEntityId: string }>>(
      await injectRequest('GET', '/api/v1/relations', { headers: authed(auth) }),
    );
    expect(relations).toEqual([
      expect.objectContaining({ id: relationId, fromEntityId: personId, toEntityId: placeId }),
    ]);

    const entities = dataOf<Array<{ id: string; entityType: string }>>(
      await injectRequest('GET', '/api/v1/entities', { headers: authed(auth) }),
    );
    expect(entities).toEqual(
      expect.arrayContaining([expect.objectContaining({ id: personId, entityType: 'PERSON' })]),
    );

    const audit = dataOf<Array<{ action: string }>>(
      await injectRequest('GET', '/api/v1/audit?limit=50', { headers: authed(auth) }),
    );
    expect(audit.map((event) => event.action)).toEqual(
      expect.arrayContaining([
        'PERSON_CREATE',
        'PLACE_CREATE',
        'RELATION_CREATE',
        'TAG_CREATE',
        'TAG_ATTACH',
      ]),
    );

    const invalidPerson = await injectRequest('POST', '/api/v1/people', {
      headers: authed(auth),
      payload: { displayName: '' },
    });
    expect(invalidPerson.statusCode).toBe(400);
    expect((invalidPerson.json() as ErrorBody).error.code).toBe('INVALID_REQUEST');
  });

  it('D02: memory create, list, optimistic-lock update and conflict', async () => {
    const auth = await authenticate();
    const created = await injectRequest('POST', '/api/v1/memories', {
      headers: authed(auth),
      payload: {
        title: '合成记忆',
        entryType: 'NOTE',
        contentMarkdown: '第一版内容。',
        observedAt: '2026-12-25T08:00:00.000Z',
        sensitivity: 2,
      },
    });
    expect(created.statusCode).toBe(201);
    const memoryId = dataOf<{ id: string }>(created).id;

    const list = dataOf<Array<{ entityId: string; contentMarkdown: string; version: number }>>(
      await injectRequest('GET', '/api/v1/memories', { headers: authed(auth) }),
    );
    expect(list).toEqual([
      expect.objectContaining({ entityId: memoryId, contentMarkdown: '第一版内容。', version: 1 }),
    ]);

    const updated = await injectRequest('PATCH', `/api/v1/memories/${memoryId}`, {
      headers: authed(auth),
      payload: { version: 1, contentMarkdown: '第二版内容。', changeReason: '纠正笔误' },
    });
    expect(updated.statusCode).toBe(200);
    expect(dataOf<{ version: number }>(updated).version).toBe(2);

    const stale = await injectRequest('PATCH', `/api/v1/memories/${memoryId}`, {
      headers: authed(auth),
      payload: { version: 1, contentMarkdown: '过期版本写入。' },
    });
    expect(stale.statusCode).toBe(409);
    expect((stale.json() as ErrorBody).error.code).toBe('VERSION_CONFLICT');

    const missing = await injectRequest('PATCH', `/api/v1/memories/${randomUUID()}`, {
      headers: authed(auth),
      payload: { version: 1, contentMarkdown: '不存在的记忆。' },
    });
    expect(missing.statusCode).toBe(404);

    const after = dataOf<Array<{ contentMarkdown: string; version: number }>>(
      await injectRequest('GET', '/api/v1/memories', { headers: authed(auth) }),
    );
    expect(after[0]).toMatchObject({ contentMarkdown: '第二版内容。', version: 2 });

    const audit = dataOf<Array<{ action: string }>>(
      await injectRequest('GET', '/api/v1/audit?limit=50', { headers: authed(auth) }),
    );
    expect(audit.map((event) => event.action)).toEqual(
      expect.arrayContaining(['MEMORY_CREATE', 'MEMORY_UPDATE']),
    );
  });

  it('D03: unified inbox items are CSRF-protected and idempotent', async () => {
    const auth = await authenticate();
    const noCsrf = await injectRequest('POST', '/api/v1/inbox-items', {
      headers: { cookie: auth.cookie },
      payload: { inputType: 'TEXT', textContent: '无 CSRF 的收件。' },
    });
    expect(noCsrf.statusCode).toBe(403);
    expect((noCsrf.json() as ErrorBody).error.code).toBe('CSRF_FAILED');

    const first = await injectRequest('POST', '/api/v1/inbox-items', {
      headers: authed(auth, { 'idempotency-key': 'inbox-w3-001' }),
      payload: { inputType: 'TEXT', textContent: '合成收件文本。' },
    });
    expect(first.statusCode).toBe(200);
    const firstData = dataOf<{ id: string; created: boolean }>(first);
    expect(firstData.created).toBe(true);

    const replay = await injectRequest('POST', '/api/v1/inbox-items', {
      headers: authed(auth, { 'idempotency-key': 'inbox-w3-001' }),
      payload: { inputType: 'TEXT', textContent: '合成收件文本。' },
    });
    expect(replay.statusCode).toBe(200);
    const replayData = dataOf<{ id: string; created: boolean }>(replay);
    expect(replayData.id).toBe(firstData.id);
    expect(replayData.created).toBe(false);

    const list = dataOf<Array<{ id: string; inputType: string; textContent: string }>>(
      await injectRequest('GET', '/api/v1/inbox-items', { headers: authed(auth) }),
    );
    expect(list).toEqual([
      expect.objectContaining({
        id: firstData.id,
        inputType: 'TEXT',
        textContent: '合成收件文本。',
      }),
    ]);

    const invalidType = await injectRequest('POST', '/api/v1/inbox-items', {
      headers: authed(auth),
      payload: { inputType: 'FILE', textContent: '文件类型需走 Vault 上传。' },
    });
    expect(invalidType.statusCode).toBe(400);
  });
});
