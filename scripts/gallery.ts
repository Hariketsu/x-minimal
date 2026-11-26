// Serves the audit's contact sheets (tests/audit) so they can be read in a browser while x–minimal is being worked
// on. Run: bun scripts/gallery.ts  (port 3470), then open the link it prints.
//
// The sheets are screenshots of your signed-in X, chat threads included, so every request needs the gallery's own
// key (.auth/gallery-token, which no build carries): the printed link sets it in a cookie once. It listens on this
// machine only and answers only to its own address there, so no other process or web page can read it;
// HOST=0.0.0.0 opens it to your network, still behind the key.
import { normalize, resolve, sep } from 'node:path';
import { devToken, onNetwork, sameToken } from './dev-token.ts';

const root = resolve(import.meta.dir, '../tests/audit');
const host = process.env.HOST ?? '127.0.0.1';
const port = Number(process.env.PORT ?? 3470);
const network = onNetwork(host);
const token = devToken('gallery-token');
const LOCAL = new Set([`localhost:${port}`, `127.0.0.1:${port}`, `[::1]:${port}`]);
const cookie = (req: Request) => /(?:^|;\s*)gk=([^;]+)/.exec(req.headers.get('cookie') ?? '')?.[1];

Bun.serve({
  hostname: host,
  port,
  async fetch(req) {
    // On this machine, only requests addressed to it (a page that rebinds its own name to 127.0.0.1 is turned away).
    if (!network && !LOCAL.has(req.headers.get('host') ?? '')) return new Response('wrong host', { status: 421 });
    const url = new URL(req.url);
    const key = url.searchParams.get('key');
    if (key && sameToken(key, token)) {
      url.searchParams.delete('key');
      return new Response(null, { status: 302, headers: { location: url.pathname + url.search, 'set-cookie': `gk=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=2592000` } });
    }
    if (!sameToken(cookie(req), token)) return new Response('this gallery needs its key: open the link the gallery printed when it started', { status: 401 });
    const p = decodeURIComponent(url.pathname);
    if (p === '/') return Response.redirect('/dark/index.html');
    const file = normalize(resolve(root, '.' + p));
    if (file !== root && !file.startsWith(root + sep)) return new Response('no', { status: 403 });
    const f = Bun.file(file);
    return (await f.exists()) ? new Response(f, { headers: { 'cache-control': 'no-store' } }) : new Response('not found', { status: 404 });
  },
});
console.log(`gallery: http://${network ? '<this machine>' : 'localhost'}:${port}/?key=${token}`);
