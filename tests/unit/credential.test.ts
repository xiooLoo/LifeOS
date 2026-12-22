import { beforeAll, describe, expect, it } from 'vitest';
import {
  DEFAULT_PASSWORD_HASH_PARAMETERS,
  PASSWORD_MAX_LENGTH,
  PASSWORD_MIN_LENGTH,
  assertPasswordPolicy,
  deriveCsrfToken,
  generateSessionToken,
  hashPassword,
  hashSessionToken,
  isPlausibleSessionToken,
  needsRehash,
  parsePasswordHash,
  safeEqualText,
  verifyPassword,
} from '../../packages/database/src/credential.ts';

const PASSWORD = 'correct horse battery staple';
let defaultHash = '';

beforeAll(async () => {
  defaultHash = await hashPassword(PASSWORD);
});

describe('password hashing (Argon2id)', () => {
  it('produces a canonical PHC string accepted by the database CHECK constraint', () => {
    expect(defaultHash).toMatch(
      /^\$argon2id\$v=19\$m=19456,t=2,p=1\$[A-Za-z0-9+/]{22}\$[A-Za-z0-9+/]{43}$/,
    );
    const parsed = parsePasswordHash(defaultHash);
    expect(parsed?.parameters).toEqual(DEFAULT_PASSWORD_HASH_PARAMETERS);
    expect(parsed?.salt).toHaveLength(16);
    expect(parsed?.hash).toHaveLength(32);
  });

  it('verifies the correct password and rejects a wrong one', async () => {
    expect(await verifyPassword(PASSWORD, defaultHash)).toBe(true);
    expect(await verifyPassword(`${PASSWORD}!`, defaultHash)).toBe(false);
    expect(await verifyPassword('', defaultHash)).toBe(false);
  });

  it('uses a fresh random salt for every hash', async () => {
    const second = await hashPassword(PASSWORD);
    expect(second).not.toBe(defaultHash);
    expect(await verifyPassword(PASSWORD, second)).toBe(true);
    expect(await verifyPassword(PASSWORD, defaultHash)).toBe(true);
  });

  it('rejects tampered or malformed hashes without throwing', async () => {
    const tampered = `${defaultHash.slice(0, -2)}${defaultHash.endsWith('AA') ? 'BB' : 'AA'}`;
    expect(await verifyPassword(PASSWORD, tampered)).toBe(false);
    expect(await verifyPassword(PASSWORD, 'plaintext-password')).toBe(false);
    expect(await verifyPassword(PASSWORD, '')).toBe(false);
    expect(parsePasswordHash('$argon2id$v=19$m=99999999,t=2,p=1$c2FsdA$aGFzaA')).toBeNull();
    expect(parsePasswordHash('$argon2i$v=19$m=19456,t=2,p=1$c2FsdA$aGFzaA')).toBeNull();
  });

  it('flags hashes below the default cost baseline for rehash', async () => {
    expect(needsRehash(defaultHash)).toBe(false);
    const cheaper = await hashPassword(PASSWORD, { memory: 8192, passes: 1, parallelism: 1 });
    expect(needsRehash(cheaper)).toBe(true);
    expect(await verifyPassword(PASSWORD, cheaper)).toBe(true);
    expect(needsRehash('garbage')).toBe(true);
  });

  it('enforces the password length policy', () => {
    expect(() => assertPasswordPolicy('a'.repeat(PASSWORD_MIN_LENGTH - 1))).toThrow();
    expect(() => assertPasswordPolicy('a'.repeat(PASSWORD_MIN_LENGTH))).not.toThrow();
    expect(() => assertPasswordPolicy('a'.repeat(PASSWORD_MAX_LENGTH))).not.toThrow();
    expect(() => assertPasswordPolicy('a'.repeat(PASSWORD_MAX_LENGTH + 1))).toThrow();
  });
});

describe('session tokens and CSRF derivation', () => {
  it('generates opaque 256-bit base64url tokens and rejects malformed shapes', () => {
    const token = generateSessionToken();
    expect(token).toHaveLength(43);
    expect(isPlausibleSessionToken(token)).toBe(true);
    expect(isPlausibleSessionToken('short')).toBe(false);
    expect(isPlausibleSessionToken('!'.repeat(43))).toBe(false);
    expect(generateSessionToken()).not.toBe(token);
  });

  it('hashes tokens to 64-character hex digests deterministically', () => {
    const token = generateSessionToken();
    const digest = hashSessionToken(token);
    expect(digest).toMatch(/^[0-9a-f]{64}$/);
    expect(hashSessionToken(token)).toBe(digest);
    expect(digest).not.toContain(token);
    expect(hashSessionToken(generateSessionToken())).not.toBe(digest);
  });

  it('derives deterministic CSRF tokens bound to the token hash and session id', () => {
    const tokenHash = hashSessionToken(generateSessionToken());
    const csrf = deriveCsrfToken(tokenHash, 'session-1');
    expect(csrf).toBe(deriveCsrfToken(tokenHash, 'session-1'));
    expect(csrf).not.toBe(deriveCsrfToken(tokenHash, 'session-2'));
    expect(csrf).not.toBe(deriveCsrfToken(hashSessionToken(generateSessionToken()), 'session-1'));
    expect(csrf).toHaveLength(43);
  });

  it('compares secrets in constant time with length checks', () => {
    expect(safeEqualText('abc', 'abc')).toBe(true);
    expect(safeEqualText('abc', 'abd')).toBe(false);
    expect(safeEqualText('abc', 'abcd')).toBe(false);
  });
});
