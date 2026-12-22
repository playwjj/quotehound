import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { env } from '../env';

const PREFIX = 'v1.';

/**
 * Key for secrets kept in the database: SECRET_KEY, else a random one created
 * once in DATA_DIR. A leaked database dump alone does not reveal the secrets.
 */
function key(): Buffer {
  if (process.env.SECRET_KEY) return createHash('sha256').update(process.env.SECRET_KEY).digest();
  const file = join(env.dataDir, 'secret.key');
  mkdirSync(env.dataDir, { recursive: true });
  try {
    writeFileSync(file, randomBytes(32).toString('base64url'), { mode: 0o600, flag: 'wx' });
  } catch (e) {
    if ((e as { code?: string }).code !== 'EEXIST') throw e;
  }
  const value = Buffer.from(readFileSync(file, 'utf8').trim(), 'base64url');
  if (value.length !== 32) throw new Error(`${file} is damaged; restore it from a backup`);
  return value;
}

/** `owner` ties the text to its row, so it is worthless when copied to another one. */
export function seal(text: string, owner: string): string {
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', key(), iv).setAAD(Buffer.from(owner));
  const body = Buffer.concat([c.update(text, 'utf8'), c.final()]);
  return PREFIX + Buffer.concat([iv, c.getAuthTag(), body]).toString('base64url');
}

/** null when the key is not the one it was sealed with. */
export function unseal(sealed: string, owner: string): string | null {
  if (!sealed.startsWith(PREFIX)) return null;
  const raw = Buffer.from(sealed.slice(PREFIX.length), 'base64url');
  if (raw.length < 28) return null;
  const d = createDecipheriv('aes-256-gcm', key(), raw.subarray(0, 12)).setAAD(Buffer.from(owner)).setAuthTag(raw.subarray(12, 28));
  try {
    return Buffer.concat([d.update(raw.subarray(28)), d.final()]).toString('utf8');
  } catch {
    return null;
  }
}
