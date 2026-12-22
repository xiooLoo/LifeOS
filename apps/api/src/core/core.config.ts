import { homedir } from 'node:os';
import path from 'node:path';
import type { Pool } from 'pg';
import { PosixStorageAdapter, type StoragePort } from '@lifeos/storage';

export type CoreOptions = {
  pool: Pool;
  storage: StoragePort;
  maxUploadBytes: number;
};

export const DEFAULT_MAX_UPLOAD_BYTES = 5 * 1024 * 1024;

function parsePositiveInt(raw: string | undefined, fallback: number, name: string): number {
  if (raw === undefined || raw.trim() === '') {
    return fallback;
  }
  const value = Number(raw);
  if (!Number.isInteger(value) || value <= 0) {
    throw new Error(`${name} must be a positive integer`);
  }
  return value;
}

/**
 * Local-development core module options. Storage lives outside the repository
 * (default `$HOME/.cache/lifeos/data/storage`); no secrets are read or logged.
 */
export function loadCoreOptionsFromEnv(
  pool: Pool,
  env: NodeJS.ProcessEnv = process.env,
): CoreOptions {
  const storageRoot =
    env.LIFEOS_STORAGE_ROOT?.trim() || path.join(homedir(), '.cache', 'lifeos', 'data', 'storage');
  const maxUploadBytes = parsePositiveInt(
    env.LIFEOS_MAX_UPLOAD_BYTES,
    DEFAULT_MAX_UPLOAD_BYTES,
    'LIFEOS_MAX_UPLOAD_BYTES',
  );
  const storageMaxBytes = Math.max(maxUploadBytes, 10 * 1024 * 1024);
  return {
    pool,
    storage: new PosixStorageAdapter({ rootDir: storageRoot, maxBytes: storageMaxBytes }),
    maxUploadBytes,
  };
}
