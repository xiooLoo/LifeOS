import type { TimelineCursor, UpdatedCursor } from '@lifeos/database/core-repository';

/**
 * Opaque, versioned keyset cursors for list/search endpoints (WB-R1).
 *
 * Tokens are base64url JSON; any malformed, truncated or cross-endpoint token
 * is rejected by the parser so the controller answers 400 INVALID_CURSOR.
 * Timestamps inside tokens keep microsecond precision (the exact stamp emitted
 * by the repository's `sortUpdatedAt`), so rows that share the same
 * millisecond are never skipped or duplicated across pages.
 */

export type SearchCursor = {
  query: string;
  entries: { done: boolean; after?: UpdatedCursor };
  documents: { done: boolean; after?: UpdatedCursor };
};

const MAX_TOKEN_LENGTH = 2048;
const TOKEN_PATTERN = /^[A-Za-z0-9_-]+$/;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const STAMP_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/;
const LOCAL_STAMP_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}$/;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isStamp(value: unknown): value is string {
  return (
    typeof value === 'string' && STAMP_PATTERN.test(value) && Number.isFinite(Date.parse(value))
  );
}

function isUuid(value: unknown): value is string {
  return typeof value === 'string' && UUID_PATTERN.test(value);
}

export function encodeCursor(payload: Record<string, unknown>): string {
  return Buffer.from(JSON.stringify({ v: 1, ...payload }), 'utf8').toString('base64url');
}

export function decodeCursor(token: string): Record<string, unknown> | null {
  if (
    typeof token !== 'string' ||
    token.length === 0 ||
    token.length > MAX_TOKEN_LENGTH ||
    !TOKEN_PATTERN.test(token)
  ) {
    return null;
  }
  try {
    const parsed: unknown = JSON.parse(Buffer.from(token, 'base64url').toString('utf8'));
    if (!isRecord(parsed) || parsed['v'] !== 1 || typeof parsed['k'] !== 'string') {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

function readUpdatedAfter(record: Record<string, unknown>): UpdatedCursor | null {
  if (!isStamp(record['u']) || !isUuid(record['i'])) {
    return null;
  }
  return { updatedAt: record['u'], id: record['i'] };
}

export function encodeUpdatedCursor(kind: 'entries' | 'documents', cursor: UpdatedCursor): string {
  return encodeCursor({ k: kind, u: cursor.updatedAt, i: cursor.id });
}

export function parseUpdatedCursor(
  kind: 'entries' | 'documents',
  token: string,
): UpdatedCursor | null {
  const decoded = decodeCursor(token);
  if (decoded === null || decoded['k'] !== kind) {
    return null;
  }
  return readUpdatedAfter(decoded);
}

export function encodeTimelineCursor(cursor: TimelineCursor): string {
  return encodeCursor({
    k: 'timeline',
    s: cursor.sortAt,
    u: cursor.updatedAt,
    i: cursor.id,
  });
}

function isLocalStamp(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    LOCAL_STAMP_PATTERN.test(value) &&
    Number.isFinite(Date.parse(`${value}+08:00`))
  );
}

export function parseTimelineCursor(token: string): TimelineCursor | null {
  const decoded = decodeCursor(token);
  if (decoded === null || decoded['k'] !== 'timeline') {
    return null;
  }
  const sortAt = decoded['s'];
  if (sortAt !== null && !isLocalStamp(sortAt)) {
    return null;
  }
  const after = readUpdatedAfter(decoded);
  if (after === null) {
    return null;
  }
  return { sortAt, updatedAt: after.updatedAt, id: after.id };
}

type SearchDomainState = { done: boolean; after?: UpdatedCursor };

function encodeSearchDomain(state: SearchDomainState): Record<string, unknown> {
  if (state.done) {
    return { d: true };
  }
  if (state.after === undefined) {
    return { d: false };
  }
  return { d: false, u: state.after.updatedAt, i: state.after.id };
}

function parseSearchDomain(value: unknown): SearchDomainState | null {
  if (!isRecord(value) || typeof value['d'] !== 'boolean') {
    return null;
  }
  if (value['d']) {
    return { done: true };
  }
  if (value['u'] === undefined && value['i'] === undefined) {
    return { done: false };
  }
  const after = readUpdatedAfter(value);
  if (after === null) {
    return null;
  }
  return { done: false, after };
}

export function encodeSearchCursor(cursor: SearchCursor): string {
  return encodeCursor({
    k: 'search',
    q: cursor.query,
    e: encodeSearchDomain(cursor.entries),
    d: encodeSearchDomain(cursor.documents),
  });
}

export function parseSearchCursor(token: string): SearchCursor | null {
  const decoded = decodeCursor(token);
  if (decoded === null || decoded['k'] !== 'search') {
    return null;
  }
  const query = decoded['q'];
  if (typeof query !== 'string') {
    return null;
  }
  const entries = parseSearchDomain(decoded['e']);
  const documents = parseSearchDomain(decoded['d']);
  if (entries === null || documents === null) {
    return null;
  }
  return { query, entries, documents };
}
