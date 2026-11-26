// Receives page outlines from a dev build's "send page structure" (X_MINIMAL_DEV=1) and writes them to
// captures/. Run: bun scripts/receiver.ts  (port 3471)
//
// It listens on this machine only; HOST=0.0.0.0 opens it to your network (for a browser on another computer).
// Either way every upload must carry the key in .auth/dev-token (scripts/dev-token.ts), which a dev build reads
// when it is built, so no other page or machine can write here. Uploads stop at 4 MB as they arrive, and the
// folder stops taking more at 500 files or 200 MB.
import { mkdirSync, readdirSync, statSync } from 'node:fs';
import { devToken, onNetwork, sameToken } from './dev-token.ts';

const dir = new URL('../captures/', import.meta.url).pathname;
mkdirSync(dir, { recursive: true, mode: 0o700 });
const host = process.env.HOST ?? '127.0.0.1';
const token = devToken();
const MAX_BODY = 4_000_000, MAX_FILES = 500, MAX_TOTAL = 200_000_000;

function full() {
  const files = readdirSync(dir);
  if (files.length >= MAX_FILES) return true;
  let total = 0;
  for (const f of files) total += statSync(dir + f).size;
  return total >= MAX_TOTAL;
}

Bun.serve({
  hostname: host,
  port: Number(process.env.PORT ?? 3471),
  maxRequestBodySize: MAX_BODY,
  async fetch(req) {
    if (req.method !== 'POST' || new URL(req.url).pathname !== '/capture') return new Response('x–minimal receiver: a dev build posts captures to /capture\n', { status: 404 });
    if (!sameToken(req.headers.get('x-rx-token'), token)) return new Response('no key', { status: 401 });
    if (Number(req.headers.get('content-length') ?? 0) > MAX_BODY) return new Response('too large', { status: 413 });
    if (full()) return new Response('captures/ is full: clear it, then send again', { status: 507 });
    // Read as it arrives, and stop at the limit rather than after holding the whole body.
    const chunks: Uint8Array[] = [];
    let size = 0;
    const reader = req.body?.getReader();
    while (reader) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > MAX_BODY) {
        await reader.cancel();
        return new Response('too large', { status: 413 });
      }
      chunks.push(value);
    }
    const name = (req.headers.get('x-rx-name') ?? 'page').replace(/[^a-z0-9-]/gi, '').slice(0, 40) || 'page';
    const file = `${dir}${new Date().toISOString().replace(/[:.]/g, '-')}-${name}.txt`;
    await Bun.write(file, new Blob(chunks));
    console.log('saved', file, size);
    return new Response('ok');
  },
});
console.log(`x–minimal receiver on ${host}:${process.env.PORT ?? 3471}${onNetwork(host) ? ' (open to your network; uploads need the key in .auth/dev-token)' : ''}`);
