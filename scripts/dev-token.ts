// Random keys for the maintainer's local servers, each in .auth/ (gitignored), made on first use, readable by you
// alone: .auth/dev-token for scripts/receiver.ts and the dev build that posts to it (X_MINIMAL_DEV_TOKEN
// overrides), and .auth/gallery-token for scripts/gallery.ts, which no build ever carries.
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { resolve } from 'node:path';

export function devToken(name: 'dev-token' | 'gallery-token' = 'dev-token'): string {
  const file = resolve(import.meta.dirname, '../.auth', name);
  if (name === 'dev-token' && process.env.X_MINIMAL_DEV_TOKEN) return process.env.X_MINIMAL_DEV_TOKEN;
  if (existsSync(file)) return readFileSync(file, 'utf8').trim();
  mkdirSync(resolve(file, '..'), { recursive: true, mode: 0o700 });
  const t = randomBytes(24).toString('hex');
  writeFileSync(file, t + '\n', { mode: 0o600 });
  chmodSync(file, 0o600);
  return t;
}

export function sameToken(given: string | null | undefined, token: string): boolean {
  if (!given) return false;
  const a = Buffer.from(given), b = Buffer.from(token);
  return a.length === b.length && timingSafeEqual(a, b);
}

/** listening beyond this machine (HOST set to something other than loopback) */
export const onNetwork = (host: string) => !['127.0.0.1', 'localhost', '::1'].includes(host);
