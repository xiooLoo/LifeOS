import { createHash, randomUUID } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { link, mkdir, open, readFile, rm, stat, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import {
  validateStorageKey,
  type ByteRange,
  type StageInput,
  type StagedObject,
  type StoragePort,
  type StoredObject,
} from './index.js';

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const STAGING_ID_PATTERN = UUID_PATTERN;
const DEFAULT_MAX_BYTES = 10 * 1024 * 1024;

export type PosixStorageOptions = {
  /** Absolute directory outside the repository that holds staging/ and vault/. */
  rootDir: string;
  maxBytes?: number;
};

type StagingMetadata = {
  stagingId: string;
  workspaceId: string;
  byteSize: number;
  sha256: string;
  detectedMimeType: string;
  createdAt: string;
};

type StoredMetadata = {
  key: string;
  workspaceId: string;
  byteSize: number;
  sha256: string;
  detectedMimeType: string;
  createdAt: string;
};

function isErrno(error: unknown, code: string): boolean {
  return (
    error !== null &&
    typeof error === 'object' &&
    'code' in error &&
    (error as { code?: unknown }).code === code
  );
}

function assertBufferChunk(chunk: unknown): Buffer {
  if (!(chunk instanceof Uint8Array)) {
    throw new TypeError('Storage chunks must be Uint8Array instances.');
  }
  return Buffer.from(chunk.buffer, chunk.byteOffset, chunk.byteLength);
}

function startsWithBytes(head: Uint8Array, bytes: readonly number[]): boolean {
  if (head.length < bytes.length) {
    return false;
  }
  return bytes.every((value, index) => head[index] === value);
}

function asciiAt(head: Uint8Array, offset: number, text: string): boolean {
  if (head.length < offset + text.length) {
    return false;
  }
  for (let index = 0; index < text.length; index += 1) {
    if (head[offset + index] !== text.charCodeAt(index)) {
      return false;
    }
  }
  return true;
}

/** Content-based MIME sniffing for common vault file types. */
export function detectMimeType(head: Uint8Array): string {
  if (startsWithBytes(head, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) {
    return 'image/png';
  }
  if (startsWithBytes(head, [0xff, 0xd8, 0xff])) {
    return 'image/jpeg';
  }
  if (asciiAt(head, 0, '%PDF-')) {
    return 'application/pdf';
  }
  if (asciiAt(head, 0, 'GIF87a') || asciiAt(head, 0, 'GIF89a')) {
    return 'image/gif';
  }
  if (asciiAt(head, 0, 'RIFF') && asciiAt(head, 8, 'WEBP')) {
    return 'image/webp';
  }
  if (startsWithBytes(head, [0x50, 0x4b, 0x03, 0x04])) {
    return 'application/zip';
  }
  if (head.length > 0 && !head.includes(0)) {
    try {
      const text = new TextDecoder('utf-8', { fatal: true }).decode(head);
      if (text.length > 0) {
        return 'text/plain; charset=utf-8';
      }
    } catch {
      // Not valid UTF-8; fall through to binary.
    }
  }
  return 'application/octet-stream';
}

async function sha256File(filePath: string): Promise<{ sha256: string; byteSize: number }> {
  const hash = createHash('sha256');
  let byteSize = 0;
  for await (const chunk of createReadStream(filePath)) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Uint8Array);
    byteSize += buffer.length;
    hash.update(buffer);
  }
  return { sha256: hash.digest('hex'), byteSize };
}

/**
 * POSIX filesystem StoragePort adapter (ADR-007).
 *
 * Layout under `rootDir` (all verified, key segments cannot escape):
 *   staging/<stagingId>.bin + staging/<stagingId>.json
 *   vault/<key segments> + meta/<key segments>.json
 *
 * Writes always land in staging first, are hashed while streaming, and are only
 * linked into the vault after size/SHA-256 verification.
 */
export class PosixStorageAdapter implements StoragePort {
  private readonly rootDir: string;
  private readonly stagingDir: string;
  private readonly vaultDir: string;
  private readonly metaDir: string;
  private readonly maxBytes: number;
  private initialized: Promise<void> | null = null;

  constructor(options: PosixStorageOptions) {
    if (typeof options.rootDir !== 'string' || options.rootDir.trim() === '') {
      throw new Error('PosixStorageAdapter requires a non-empty rootDir.');
    }
    if (!path.isAbsolute(options.rootDir)) {
      throw new Error('PosixStorageAdapter rootDir must be an absolute path.');
    }
    const maxBytes = options.maxBytes ?? DEFAULT_MAX_BYTES;
    if (!Number.isInteger(maxBytes) || maxBytes <= 0) {
      throw new RangeError('PosixStorageAdapter maxBytes must be a positive integer.');
    }
    this.rootDir = path.resolve(options.rootDir);
    this.stagingDir = path.join(this.rootDir, 'staging');
    this.vaultDir = path.join(this.rootDir, 'vault');
    this.metaDir = path.join(this.rootDir, 'meta');
    this.maxBytes = maxBytes;
  }

  private ensureInitialized(): Promise<void> {
    if (this.initialized === null) {
      this.initialized = (async () => {
        await mkdir(this.stagingDir, { recursive: true, mode: 0o700 });
        await mkdir(this.vaultDir, { recursive: true, mode: 0o700 });
        await mkdir(this.metaDir, { recursive: true, mode: 0o700 });
      })();
    }
    return this.initialized;
  }

  private stagingPaths(stagingId: string): { bin: string; meta: string } {
    if (!STAGING_ID_PATTERN.test(stagingId)) {
      throw new Error('Invalid staging id.');
    }
    return {
      bin: path.join(this.stagingDir, `${stagingId}.bin`),
      meta: path.join(this.stagingDir, `${stagingId}.json`),
    };
  }

  private vaultPaths(key: string): { bin: string; meta: string } {
    const validation = validateStorageKey(key);
    if (!validation.valid) {
      throw new Error(`Invalid storage key: ${validation.reason}`);
    }
    const segments = key.split('/');
    const bin = path.resolve(this.vaultDir, ...segments);
    const meta = path.resolve(this.metaDir, ...segments) + '.json';
    if (!bin.startsWith(this.vaultDir + path.sep) || !meta.startsWith(this.metaDir + path.sep)) {
      throw new Error('Storage key escaped the vault root.');
    }
    return { bin, meta };
  }

  private async readStagingMeta(stagingId: string): Promise<StagingMetadata> {
    const { meta } = this.stagingPaths(stagingId);
    const raw = await readFile(meta, 'utf8');
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== 'object' || parsed === null) {
      throw new Error('Malformed staging metadata.');
    }
    const record = parsed as Record<string, unknown>;
    if (
      typeof record['workspaceId'] !== 'string' ||
      typeof record['byteSize'] !== 'number' ||
      typeof record['sha256'] !== 'string' ||
      typeof record['detectedMimeType'] !== 'string' ||
      typeof record['createdAt'] !== 'string'
    ) {
      throw new Error('Malformed staging metadata.');
    }
    return {
      stagingId,
      workspaceId: record['workspaceId'],
      byteSize: record['byteSize'],
      sha256: record['sha256'],
      detectedMimeType: record['detectedMimeType'],
      createdAt: record['createdAt'],
    };
  }

  async stage(input: StageInput): Promise<StagedObject> {
    await this.ensureInitialized();
    if (!UUID_PATTERN.test(input.workspaceId)) {
      throw new Error('stage() requires a valid workspaceId (uuid).');
    }
    const stagingId = randomUUID();
    const { bin, meta } = this.stagingPaths(stagingId);
    const handle = await open(bin, 'wx', 0o600);
    const hash = createHash('sha256');
    let byteSize = 0;
    let head: Buffer = Buffer.alloc(0);
    try {
      for await (const chunk of input.chunks) {
        const buffer = assertBufferChunk(chunk);
        if (buffer.length === 0) {
          continue;
        }
        byteSize += buffer.length;
        if (byteSize > this.maxBytes) {
          throw new RangeError(`Object exceeds the maximum staged size of ${this.maxBytes} bytes.`);
        }
        if (head.length < 512) {
          head = Buffer.concat([head, buffer.subarray(0, 512 - head.length)]);
        }
        hash.update(buffer);
        await handle.write(buffer);
      }
      if (byteSize === 0) {
        throw new RangeError('Empty objects cannot be staged.');
      }
      await handle.sync();
      await handle.close();
    } catch (error) {
      await handle.close().catch(() => undefined);
      await rm(bin, { force: true }).catch(() => undefined);
      throw error;
    }

    const createdAt = new Date().toISOString();
    const metadata: StagingMetadata = {
      stagingId,
      workspaceId: input.workspaceId,
      byteSize,
      sha256: hash.digest('hex'),
      detectedMimeType: detectMimeType(head),
      createdAt,
    };
    await writeFile(meta, JSON.stringify(metadata), { encoding: 'utf8', mode: 0o600 });
    return {
      stagingId,
      workspaceId: metadata.workspaceId,
      byteSize: metadata.byteSize,
      sha256: metadata.sha256,
      detectedMimeType: metadata.detectedMimeType,
      createdAt: metadata.createdAt,
    };
  }

  async discardStaging(stagingId: string): Promise<void> {
    await this.ensureInitialized();
    const { bin, meta } = this.stagingPaths(stagingId);
    await rm(bin, { force: true });
    await rm(meta, { force: true });
  }

  async promote(stagingId: string, destinationKey: string): Promise<StoredObject> {
    await this.ensureInitialized();
    const staging = this.stagingPaths(stagingId);
    const destination = this.vaultPaths(destinationKey);
    const metadata = await this.readStagingMeta(stagingId);

    const verified = await sha256File(staging.bin);
    if (verified.byteSize !== metadata.byteSize || verified.sha256 !== metadata.sha256) {
      throw new Error('Staged object failed integrity verification before promotion.');
    }

    await mkdir(path.dirname(destination.bin), { recursive: true, mode: 0o700 });
    await mkdir(path.dirname(destination.meta), { recursive: true, mode: 0o700 });
    try {
      // link() is atomic and refuses to overwrite an existing destination.
      await link(staging.bin, destination.bin);
    } catch (error) {
      if (isErrno(error, 'EEXIST')) {
        throw new Error('Destination storage key already exists.');
      }
      throw error;
    }

    const stored: StoredMetadata = {
      key: destinationKey,
      workspaceId: metadata.workspaceId,
      byteSize: metadata.byteSize,
      sha256: metadata.sha256,
      detectedMimeType: metadata.detectedMimeType,
      createdAt: metadata.createdAt,
    };
    try {
      await writeFile(destination.meta, JSON.stringify(stored), {
        encoding: 'utf8',
        mode: 0o600,
        flag: 'wx',
      });
    } catch (error) {
      await unlink(destination.bin).catch(() => undefined);
      if (isErrno(error, 'EEXIST')) {
        throw new Error('Destination storage key already exists.');
      }
      throw error;
    }

    await unlink(staging.bin).catch(() => undefined);
    await rm(staging.meta, { force: true });
    return {
      key: stored.key,
      workspaceId: stored.workspaceId,
      byteSize: stored.byteSize,
      sha256: stored.sha256,
      detectedMimeType: stored.detectedMimeType,
      createdAt: stored.createdAt,
    };
  }

  async stat(key: string): Promise<StoredObject | null> {
    await this.ensureInitialized();
    const paths = this.vaultPaths(key);
    try {
      const info = await stat(paths.bin);
      const raw = await readFile(paths.meta, 'utf8');
      const parsed: unknown = JSON.parse(raw);
      if (typeof parsed !== 'object' || parsed === null) {
        throw new Error('Malformed stored metadata.');
      }
      const record = parsed as Record<string, unknown>;
      if (
        record['key'] !== key ||
        typeof record['workspaceId'] !== 'string' ||
        typeof record['byteSize'] !== 'number' ||
        typeof record['sha256'] !== 'string' ||
        typeof record['detectedMimeType'] !== 'string' ||
        typeof record['createdAt'] !== 'string' ||
        record['byteSize'] !== info.size
      ) {
        throw new Error('Stored metadata does not match the vault object.');
      }
      return {
        key,
        workspaceId: record['workspaceId'],
        byteSize: record['byteSize'],
        sha256: record['sha256'],
        detectedMimeType: record['detectedMimeType'],
        createdAt: record['createdAt'],
      };
    } catch (error) {
      if (isErrno(error, 'ENOENT')) {
        return null;
      }
      throw error;
    }
  }

  async *open(key: string, range?: ByteRange): AsyncIterable<Uint8Array> {
    await this.ensureInitialized();
    const paths = this.vaultPaths(key);
    let start: number | undefined;
    let end: number | undefined;
    if (range !== undefined) {
      if (
        !Number.isInteger(range.start) ||
        !Number.isInteger(range.endInclusive) ||
        range.start < 0 ||
        range.endInclusive < range.start
      ) {
        throw new RangeError('Invalid byte range.');
      }
      start = range.start;
      end = range.endInclusive;
    }
    const stream = createReadStream(
      paths.bin,
      start === undefined || end === undefined ? {} : { start, end },
    );
    for await (const chunk of stream) {
      yield Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Uint8Array);
    }
  }

  async remove(key: string): Promise<void> {
    await this.ensureInitialized();
    const paths = this.vaultPaths(key);
    await rm(paths.bin, { force: true });
    await rm(paths.meta, { force: true });
  }
}
