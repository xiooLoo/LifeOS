import { argon2, createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

/**
 * Password hashing (Argon2id) and opaque session token helpers.
 *
 * Uses Node 26's built-in `node:crypto` Argon2 implementation; no external
 * dependency is required. Passwords are stored only as PHC strings:
 *   $argon2id$v=19$m=<KiB>,t=<passes>,p=<parallelism>$<salt>$<tag>
 * Session tokens are random 256-bit values; only their SHA-256 hash is stored.
 */

export type Argon2idParameters = {
  memory: number;
  passes: number;
  parallelism: number;
  tagLength: number;
};

export type PasswordHashOptions = {
  memory?: number;
  passes?: number;
  parallelism?: number;
  tagLength?: number;
  saltBytes?: number;
};

export type ParsedPasswordHash = {
  parameters: Argon2idParameters;
  salt: Buffer;
  hash: Buffer;
};

export const DEFAULT_PASSWORD_HASH_PARAMETERS: Readonly<Argon2idParameters> = {
  memory: 19456,
  passes: 2,
  parallelism: 1,
  tagLength: 32,
};

export const PASSWORD_MIN_LENGTH = 12;
export const PASSWORD_MAX_LENGTH = 512;

const SESSION_TOKEN_BYTES = 32;
const SESSION_TOKEN_LENGTH = 43;
const SESSION_TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;
const MAX_VERIFY_PASSWORD_LENGTH = 1024;
const DEFAULT_SALT_BYTES = 16;

const PHC_ARGON2ID_PATTERN =
  /^\$argon2id\$v=19\$m=(\d{1,7}),t=(\d{1,3}),p=(\d{1,2})\$([A-Za-z0-9+/]{16,64})\$([A-Za-z0-9+/]{32,64})$/;

const LIMITS = {
  memoryMin: 8192,
  memoryMax: 1_048_576,
  passesMin: 1,
  passesMax: 10,
  parallelismMin: 1,
  parallelismMax: 8,
  tagLengthMin: 32,
  tagLengthMax: 64,
  saltBytesMin: 16,
  saltBytesMax: 64,
} as const;

function assertIntegerInRange(name: string, value: number, min: number, max: number): void {
  if (!Number.isInteger(value) || value < min || value > max) {
    throw new RangeError(`${name} must be an integer between ${min} and ${max}`);
  }
}

function toBase64NoPadding(value: Buffer): string {
  return value.toString('base64').replace(/=+$/u, '');
}

function decodeCanonicalBase64(value: string): Buffer | null {
  const decoded = Buffer.from(value, 'base64');
  if (decoded.length === 0) {
    return null;
  }
  return toBase64NoPadding(decoded) === value ? decoded : null;
}

export function assertPasswordPolicy(password: string): void {
  if (typeof password !== 'string') {
    throw new TypeError('password must be a string');
  }
  if (password.length < PASSWORD_MIN_LENGTH) {
    throw new Error(`password must be at least ${PASSWORD_MIN_LENGTH} characters`);
  }
  if (password.length > PASSWORD_MAX_LENGTH) {
    throw new Error(`password must be at most ${PASSWORD_MAX_LENGTH} characters`);
  }
}

function deriveArgon2Id(
  password: string,
  salt: Buffer,
  parameters: Argon2idParameters,
): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    try {
      argon2(
        'argon2id',
        {
          message: Buffer.from(password, 'utf8'),
          nonce: salt,
          memory: parameters.memory,
          passes: parameters.passes,
          parallelism: parameters.parallelism,
          tagLength: parameters.tagLength,
        },
        (error, derivedKey) => {
          if (error) {
            reject(error);
            return;
          }
          resolve(Buffer.from(derivedKey));
        },
      );
    } catch (error) {
      reject(error instanceof Error ? error : new Error(String(error)));
    }
  });
}

export function parsePasswordHash(storedHash: string): ParsedPasswordHash | null {
  if (typeof storedHash !== 'string' || storedHash.length > 512) {
    return null;
  }
  const match = PHC_ARGON2ID_PATTERN.exec(storedHash);
  if (!match) {
    return null;
  }
  const memory = Number(match[1]);
  const passes = Number(match[2]);
  const parallelism = Number(match[3]);
  const saltPart = match[4];
  const hashPart = match[5];
  if (!saltPart || !hashPart) {
    return null;
  }
  if (
    !Number.isInteger(memory) ||
    !Number.isInteger(passes) ||
    !Number.isInteger(parallelism) ||
    memory < LIMITS.memoryMin ||
    memory > LIMITS.memoryMax ||
    passes < LIMITS.passesMin ||
    passes > LIMITS.passesMax ||
    parallelism < LIMITS.parallelismMin ||
    parallelism > LIMITS.parallelismMax
  ) {
    return null;
  }
  const salt = decodeCanonicalBase64(saltPart);
  const hash = decodeCanonicalBase64(hashPart);
  if (!salt || !hash) {
    return null;
  }
  if (
    salt.length < LIMITS.saltBytesMin ||
    salt.length > LIMITS.saltBytesMax ||
    hash.length < LIMITS.tagLengthMin ||
    hash.length > LIMITS.tagLengthMax
  ) {
    return null;
  }
  return {
    parameters: { memory, passes, parallelism, tagLength: hash.length },
    salt,
    hash,
  };
}

export async function hashPassword(
  password: string,
  options: PasswordHashOptions = {},
): Promise<string> {
  assertPasswordPolicy(password);
  const parameters: Argon2idParameters = {
    memory: options.memory ?? DEFAULT_PASSWORD_HASH_PARAMETERS.memory,
    passes: options.passes ?? DEFAULT_PASSWORD_HASH_PARAMETERS.passes,
    parallelism: options.parallelism ?? DEFAULT_PASSWORD_HASH_PARAMETERS.parallelism,
    tagLength: options.tagLength ?? DEFAULT_PASSWORD_HASH_PARAMETERS.tagLength,
  };
  assertIntegerInRange('memory', parameters.memory, LIMITS.memoryMin, LIMITS.memoryMax);
  assertIntegerInRange('passes', parameters.passes, LIMITS.passesMin, LIMITS.passesMax);
  assertIntegerInRange(
    'parallelism',
    parameters.parallelism,
    LIMITS.parallelismMin,
    LIMITS.parallelismMax,
  );
  assertIntegerInRange('tagLength', parameters.tagLength, LIMITS.tagLengthMin, LIMITS.tagLengthMax);
  const saltBytes = options.saltBytes ?? DEFAULT_SALT_BYTES;
  assertIntegerInRange('saltBytes', saltBytes, LIMITS.saltBytesMin, LIMITS.saltBytesMax);

  const salt = randomBytes(saltBytes);
  const derivedKey = await deriveArgon2Id(password, salt, parameters);
  if (derivedKey.length !== parameters.tagLength) {
    throw new Error('unexpected Argon2id output length');
  }
  return `$argon2id$v=19$m=${parameters.memory},t=${parameters.passes},p=${parameters.parallelism}$${toBase64NoPadding(salt)}$${toBase64NoPadding(derivedKey)}`;
}

export async function verifyPassword(password: string, storedHash: string): Promise<boolean> {
  if (
    typeof password !== 'string' ||
    password.length === 0 ||
    password.length > MAX_VERIFY_PASSWORD_LENGTH
  ) {
    return false;
  }
  const parsed = parsePasswordHash(storedHash);
  if (!parsed) {
    return false;
  }
  try {
    const derivedKey = await deriveArgon2Id(password, parsed.salt, parsed.parameters);
    if (derivedKey.length !== parsed.hash.length) {
      return false;
    }
    return timingSafeEqual(derivedKey, parsed.hash);
  } catch {
    return false;
  }
}

export function needsRehash(storedHash: string): boolean {
  const parsed = parsePasswordHash(storedHash);
  if (!parsed) {
    return true;
  }
  const current = parsed.parameters;
  return (
    current.memory < DEFAULT_PASSWORD_HASH_PARAMETERS.memory ||
    current.passes < DEFAULT_PASSWORD_HASH_PARAMETERS.passes ||
    current.parallelism !== DEFAULT_PASSWORD_HASH_PARAMETERS.parallelism ||
    current.tagLength < DEFAULT_PASSWORD_HASH_PARAMETERS.tagLength
  );
}

// ---------------------------------------------------------------------------
// Session tokens and CSRF derivation
// ---------------------------------------------------------------------------

export function generateSessionToken(): string {
  return randomBytes(SESSION_TOKEN_BYTES).toString('base64url');
}

export function isPlausibleSessionToken(value: string): boolean {
  return value.length === SESSION_TOKEN_LENGTH && SESSION_TOKEN_PATTERN.test(value);
}

/** SHA-256 hex digest (64 chars) of the opaque session token; this is what persists. */
export function hashSessionToken(token: string): string {
  return createHash('sha256').update(token, 'utf8').digest('hex');
}

/** CSRF synchronizer token bound to both the session token hash and session id. */
export function deriveCsrfToken(tokenHash: string, sessionId: string): string {
  return createHmac('sha256', tokenHash)
    .update(`lifeos-csrf:v1:${sessionId}`, 'utf8')
    .digest('base64url');
}

export function safeEqualText(left: string, right: string): boolean {
  const leftBuffer = Buffer.from(left, 'utf8');
  const rightBuffer = Buffer.from(right, 'utf8');
  return leftBuffer.length === rightBuffer.length && timingSafeEqual(leftBuffer, rightBuffer);
}
