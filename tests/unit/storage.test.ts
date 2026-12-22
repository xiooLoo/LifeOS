import { describe, expect, it } from 'vitest';
import { isValidStorageKey, validateStorageKey } from '../../packages/storage/src/index.ts';

describe('storage logical key validation', () => {
  it('accepts opaque lowercase keys with up to eight segments', () => {
    for (const key of ['a', 'ws-1/2026/photo', 'vault/blob_01', 'a/b/c/d/e/f/g/h']) {
      expect(validateStorageKey(key)).toEqual({ valid: true, key });
      expect(isValidStorageKey(key)).toBe(true);
    }
  });

  it('rejects empty keys and keys over the length limits', () => {
    expect(validateStorageKey('').valid).toBe(false);
    expect(validateStorageKey('a'.repeat(129)).valid).toBe(false);
    expect(validateStorageKey([...Array(9).keys()].map(() => 'a').join('/')).valid).toBe(false);
    expect(validateStorageKey(new Array(5).fill('a'.repeat(120)).join('/')).valid).toBe(false);
  });

  it('rejects traversal, absolute paths and path separators', () => {
    for (const key of [
      '/absolute',
      'trailing/',
      'a//b',
      '.',
      '..',
      'a/../b',
      'a/./b',
      'a\\b',
      'a\0b',
      'a b',
      'C:/vault',
    ]) {
      expect(validateStorageKey(key).valid).toBe(false);
      expect(isValidStorageKey(key)).toBe(false);
    }
  });

  it('rejects uppercase, leading punctuation and unsupported characters', () => {
    for (const key of ['Photo', 'a/Photo', '-leading', '_leading', 'a/b.c', 'a/b:c', 'a/b@c']) {
      expect(validateStorageKey(key).valid).toBe(false);
    }
  });
});
