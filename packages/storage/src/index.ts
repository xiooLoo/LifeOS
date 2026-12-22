/**
 * Storage boundary for LifeOS vault files (ADR-007).
 *
 * Callers never pass filesystem paths: filenames are display metadata only and
 * every object is addressed by an opaque logical key. Authorization and
 * sensitivity checks happen before any StoragePort call; adapters must not
 * expose physical NAS paths or download URLs.
 */

export type StorageArea = 'STAGING' | 'VAULT';

/**
 * Logical object key: slash-separated lowercase segments.
 *
 * Key rules are intentionally strict so keys can be mapped onto
 * case-insensitive filesystems without collisions or traversal:
 * - lowercase ASCII letters, digits, '-' and '_' only;
 * - no leading/trailing slash, no empty segments, no '.', '..' or backslash;
 * - at most 8 segments, each at most 128 characters, key at most 512 characters.
 */
export type StorageKeyValidation =
  | { readonly valid: true; readonly key: string }
  | { readonly valid: false; readonly reason: string };

const MAX_KEY_LENGTH = 512;
const MAX_SEGMENTS = 8;
const MAX_SEGMENT_LENGTH = 128;
const SEGMENT_PATTERN = /^[a-z0-9][a-z0-9_-]*$/;

export function validateStorageKey(input: string): StorageKeyValidation {
  if (typeof input !== 'string' || input.length === 0) {
    return { valid: false, reason: 'Storage key must be a non-empty string.' };
  }
  if (input.length > MAX_KEY_LENGTH) {
    return { valid: false, reason: 'Storage key exceeds the maximum key length.' };
  }
  if (input.startsWith('/') || input.endsWith('/')) {
    return { valid: false, reason: 'Storage key must not start or end with a slash.' };
  }
  if (input.includes('\\') || input.includes('\0')) {
    return { valid: false, reason: 'Storage key must not contain backslashes or NUL bytes.' };
  }
  if (input.includes('//')) {
    return { valid: false, reason: 'Storage key must not contain empty path segments.' };
  }
  const segments = input.split('/');
  if (segments.length > MAX_SEGMENTS) {
    return { valid: false, reason: 'Storage key has too many path segments.' };
  }
  for (const segment of segments) {
    if (segment.length > MAX_SEGMENT_LENGTH) {
      return { valid: false, reason: 'Storage key segment exceeds the maximum segment length.' };
    }
    if (segment === '.' || segment === '..' || !SEGMENT_PATTERN.test(segment)) {
      return {
        valid: false,
        reason:
          'Storage key segments must use lowercase ASCII letters, digits, hyphens or underscores.',
      };
    }
  }
  return { valid: true, key: input };
}

export function isValidStorageKey(input: string): boolean {
  return validateStorageKey(input).valid;
}

/** A blob that is still confined to the isolated staging area. */
export type StagedObject = {
  readonly stagingId: string;
  readonly workspaceId: string;
  readonly byteSize: number;
  readonly sha256: string;
  readonly detectedMimeType: string;
  readonly createdAt: string;
};

/** A finalized object stored under an opaque vault key. */
export type StoredObject = {
  readonly key: string;
  readonly workspaceId: string;
  readonly byteSize: number;
  readonly sha256: string;
  readonly detectedMimeType: string;
  readonly createdAt: string;
};

/** Inclusive byte range for resumable or partial downloads. */
export type ByteRange = {
  readonly start: number;
  readonly endInclusive: number;
};

export type StageInput = {
  readonly workspaceId: string;
  readonly chunks: AsyncIterable<Uint8Array>;
};

/**
 * Port implemented by the POSIX storage adapter (and future S3-compatible
 * adapters). Writes always land in STAGING first; only an approved,
 * hash-verified staging object may be promoted into the VAULT area.
 */
export interface StoragePort {
  stage(input: StageInput): Promise<StagedObject>;
  discardStaging(stagingId: string): Promise<void>;
  promote(stagingId: string, destinationKey: string): Promise<StoredObject>;
  stat(key: string): Promise<StoredObject | null>;
  open(key: string, range?: ByteRange): AsyncIterable<Uint8Array>;
  remove(key: string): Promise<void>;
}

/**
 * POSIX adapter lives in `posix-adapter.ts`; the API creates it with an
 * absolute root directory outside the repository (see P4-06 Gate B review).
 */
export {
  PosixStorageAdapter,
  detectMimeType,
  type PosixStorageOptions,
} from './posix-adapter.js';
