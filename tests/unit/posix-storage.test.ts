import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { PosixStorageAdapter } from '../../packages/storage/src/posix-adapter.ts';

const WORKSPACE_ID = '11111111-1111-4111-8111-111111111111';

async function* chunksOf(...parts: Uint8Array[]): AsyncIterable<Uint8Array> {
  for (const part of parts) {
    yield part;
  }
}

async function collect(stream: AsyncIterable<Uint8Array>): Promise<Buffer> {
  const parts: Buffer[] = [];
  for await (const chunk of stream) {
    parts.push(Buffer.from(chunk));
  }
  return Buffer.concat(parts);
}

describe('PosixStorageAdapter', () => {
  let root: string;
  let adapter: PosixStorageAdapter;

  beforeEach(async () => {
    root = await mkdtemp(path.join(tmpdir(), 'lifeos-storage-'));
    adapter = new PosixStorageAdapter({ rootDir: root, maxBytes: 1024 });
  });

  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  it('stages, promotes, stats, opens and removes an object', async () => {
    const payload = Buffer.from('知生 · LifeOS synthetic note\n', 'utf8');
    const staged = await adapter.stage({
      workspaceId: WORKSPACE_ID,
      chunks: chunksOf(payload.subarray(0, 5), payload.subarray(5)),
    });
    expect(staged.byteSize).toBe(payload.length);
    expect(staged.detectedMimeType).toBe('text/plain; charset=utf-8');
    expect(staged.sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(await adapter.stat('workspaces/w/documents/d/v1')).toBeNull();

    const stored = await adapter.promote(staged.stagingId, 'workspaces/w/documents/d/v1');
    expect(stored.key).toBe('workspaces/w/documents/d/v1');
    expect(stored.workspaceId).toBe(WORKSPACE_ID);
    expect(stored.sha256).toBe(staged.sha256);

    const stat = await adapter.stat(stored.key);
    expect(stat).toMatchObject({
      key: stored.key,
      workspaceId: WORKSPACE_ID,
      byteSize: payload.length,
      sha256: staged.sha256,
      detectedMimeType: 'text/plain; charset=utf-8',
    });

    const full = Buffer.from(await collect(adapter.open(stored.key)));
    expect(full.equals(payload)).toBe(true);

    const partial = Buffer.from(
      await collect(adapter.open(stored.key, { start: 3, endInclusive: 11 })),
    );
    expect(partial.equals(payload.subarray(3, 12))).toBe(true);

    await adapter.remove(stored.key);
    expect(await adapter.stat(stored.key)).toBeNull();
  });

  it('sniffs common binary signatures instead of trusting file names', async () => {
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x01]);
    const staged = await adapter.stage({ workspaceId: WORKSPACE_ID, chunks: chunksOf(png) });
    expect(staged.detectedMimeType).toBe('image/png');
    await adapter.discardStaging(staged.stagingId);
  });

  it('rejects empty, oversized and non-buffer chunks and cleans staging', async () => {
    await expect(adapter.stage({ workspaceId: WORKSPACE_ID, chunks: chunksOf() })).rejects.toThrow(
      /Empty objects/,
    );
    await expect(
      adapter.stage({
        workspaceId: WORKSPACE_ID,
        chunks: chunksOf(new Uint8Array(600), new Uint8Array(600)),
      }),
    ).rejects.toThrow(/maximum staged size/);
    await expect(
      adapter.stage({
        workspaceId: WORKSPACE_ID,
        chunks: chunksOf('not-bytes' as unknown as Uint8Array),
      }),
    ).rejects.toThrow(/Uint8Array/);
    const stagingFiles = await readdir(path.join(root, 'staging'));
    expect(stagingFiles).toEqual([]);
  });

  it('rejects invalid keys, duplicate promotion and invalid ranges', async () => {
    const staged = await adapter.stage({
      workspaceId: WORKSPACE_ID,
      chunks: chunksOf(Buffer.from('demo')),
    });
    await expect(adapter.promote(staged.stagingId, '../escape')).rejects.toThrow(
      /Invalid storage key/,
    );
    await expect(adapter.promote(staged.stagingId, 'a/../b')).rejects.toThrow(
      /Invalid storage key/,
    );

    await adapter.promote(staged.stagingId, 'a/b');
    expect(await adapter.stat('a/b')).not.toBeNull();

    const duplicate = await adapter.stage({
      workspaceId: WORKSPACE_ID,
      chunks: chunksOf(Buffer.from('other')),
    });
    await expect(adapter.promote(duplicate.stagingId, 'a/b')).rejects.toThrow(/already exists/);
    await adapter.discardStaging(duplicate.stagingId);

    await expect(collect(adapter.open('a/b', { start: 3, endInclusive: 1 }))).rejects.toThrow(
      /Invalid byte range/,
    );
  });
});
