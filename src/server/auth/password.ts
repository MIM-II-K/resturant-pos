import crypto from 'node:crypto';
import { promisify } from 'node:util';

const scryptAsync = promisify(crypto.scrypt);

const SCRYPT_N = 16384;
const SCRYPT_R = 8;
const SCRYPT_P = 1;
const KEY_LENGTH = 64;
const SALT_BYTES = 16;

// Precomputed dummy hash used during missing-user login checks to prevent user enumeration timing leaks.
const DUMMY_TIMING_HASH =
  '$scrypt$N=16384,r=8,p=1$AAAAAAAAAAAAAAAAAAAAAA==$AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA==';

export function validatePasswordStrength(password: string): void {
  if (typeof password !== 'string') {
    throw new Error('Password must be a string.');
  }
  if (password.length < 8) {
    throw new Error('Password must be at least 8 characters long.');
  }
  if (password.length > 128) {
    throw new Error('Password must not exceed 128 characters.');
  }
  if (password.trim().length === 0) {
    throw new Error('Password cannot be blank whitespace.');
  }
}

export async function hashPassword(password: string): Promise<string> {
  validatePasswordStrength(password);
  const salt = crypto.randomBytes(SALT_BYTES);
  const derivedKey = (await new Promise<Buffer>((resolve, reject) => {
    crypto.scrypt(
      password.normalize('NFKC'),
      salt,
      KEY_LENGTH,
      { N: SCRYPT_N, r: SCRYPT_R, p: SCRYPT_P },
      (err, key) => {
        if (err) reject(err);
        else resolve(key);
      },
    );
  })) as Buffer;

  return `$scrypt$N=${SCRYPT_N},r=${SCRYPT_R},p=${SCRYPT_P}$${salt.toString('base64')}$${derivedKey.toString('base64')}`;
}

export async function verifyPassword(password: string, storedHash: string): Promise<boolean> {
  if (typeof password !== 'string' || password.length === 0 || typeof storedHash !== 'string') {
    return false;
  }

  const parts = storedHash.split('$');
  // Expected: ['', 'scrypt', 'N=16384,r=8,p=1', '<salt_b64>', '<hash_b64>']
  if (parts.length !== 5 || parts[1] !== 'scrypt') {
    return false;
  }

  const paramEntries = new Map<string, number>();
  for (const segment of parts[2].split(',')) {
    const [k, v] = segment.split('=');
    const parsed = Number(v);
    if (!k || !Number.isInteger(parsed) || parsed <= 0) return false;
    paramEntries.set(k, parsed);
  }

  const N = paramEntries.get('N');
  const r = paramEntries.get('r');
  const p = paramEntries.get('p');
  if (!N || !r || !p) return false;

  const salt = Buffer.from(parts[3], 'base64');
  const expectedKey = Buffer.from(parts[4], 'base64');
  if (salt.length < 8 || expectedKey.length !== KEY_LENGTH) {
    return false;
  }

  try {
    const derivedKey = (await new Promise<Buffer>((resolve, reject) => {
      crypto.scrypt(password.normalize('NFKC'), salt, expectedKey.length, { N, r, p }, (err, key) => {
        if (err) reject(err);
        else resolve(key);
      });
    })) as Buffer;

    if (derivedKey.length !== expectedKey.length) return false;
    return crypto.timingSafeEqual(derivedKey, expectedKey);
  } catch {
    return false;
  }
}

export async function verifyDummyPassword(password: string): Promise<void> {
  await scryptAsync;
  await verifyPassword(password || 'dummy-check-value', DUMMY_TIMING_HASH);
}
