// The whole-site audit: drives the built extension through every x.com page in
// a signed-in Chromium, screenshots each one, and measures what the eye would
// otherwise have to: gutter drift, X-blue and Chirp leaks, sideways overflow,
// leftover sidebars. Read-only: it navigates and scrolls, never clicks an action.
//
//   X_MINIMAL_E2E=1 bun run build && bun tests/audit.ts            # every page
//   bun tests/audit.ts home chat status                         # some pages
//   SCHEME=light bun tests/audit.ts                             # X's light theme
//
// Sign-in: .auth/cookies.json  {"auth_token":"…","ct0":"…"}  (gitignored), or a
// profile already signed in at .auth/profile. Without either it runs signed out
// and only the public pages mean anything.
// Results: tests/audit/<scheme>/*.png, report.json and index.html (a contact sheet).
import { chromium, type Page } from 'playwright';
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { COMMUNITY, FOLLOWER, PHOTOS, PROFILE, QUIET, STATUS } from './targets';

const root = resolve(import.meta.dir, '..');
const ext = resolve(root, '.output-e2e/chrome-mv3');
const scheme = (process.env.SCHEME as 'dark' | 'light') ?? 'dark';
const out = resolve(root, 'tests/audit', scheme + (process.env.ANON ? '-next' : ''));
// Signed-in screenshots, chat threads included: a folder only you can read.
mkdirSync(resolve(root, 'tests/audit'), { recursive: true, mode: 0o700 });
chmodSync(resolve(root, 'tests/audit'), 0o700);
mkdirSync(out, { recursive: true });
mkdirSync(resolve(root, '.auth/profile'), { recursive: true, mode: 0o700 });
chmodSync(resolve(root, '.auth/profile'), 0o700); // a signed-in browser profile: yours alone

const ME = process.env.ME ?? '';

// name → path. `auth` pages are skipped when signed out.
const PAGES: { name: string; path: string; auth?: boolean; wait?: string; media?: boolean; set?: Record<string, unknown> }[] = [
  { name: 'home', path: 'home', auth: true },
  { name: 'explore', path: 'explore', auth: true },
  { name: 'search', path: 'search?q=typography&src=typed_query', auth: true },
  { name: 'search-latest', path: 'search?q=typography&src=typed_query&f=live', auth: true },
  { name: 'search-people', path: 'search?q=typography&src=typed_query&f=user', auth: true },
  { name: 'notifications', path: 'notifications', auth: true },
  { name: 'mentions', path: 'notifications/mentions', auth: true },
  { name: 'chat', path: 'i/chat', auth: true },
  { name: 'bookmarks', path: 'i/bookmarks', auth: true },
  { name: 'profile', path: PROFILE },
  { name: 'profile-replies', path: `${PROFILE}/with_replies`, auth: true },
  { name: 'profile-media', path: `${PROFILE}/media`, auth: true },
  { name: 'profile-following', path: `${PROFILE}/following`, auth: true },
  { name: 'profile-followers', path: `${PROFILE}/followers`, auth: true },
  // A profile that follows the signed-in account ("follows you" beside the handle). Skipped when not configured.
  ...(FOLLOWER ? [{ name: 'profile-follows', path: FOLLOWER, auth: true }] : []),
  ...(QUIET ? [{ name: 'profile-quiet', path: QUIET, auth: true }] : []),
  { name: 'explore-trending', path: 'explore/tabs/trending', auth: true },
  { name: 'chat-requests', path: 'i/chat/requests', auth: true },
  { name: 'status', path: STATUS },
  { name: 'status-quotes', path: `${STATUS}/quotes`, auth: true },
  // The full-screen viewers. `media` makes the run fail the page if the photo or video is drawn smaller than 200px.
  ...(PHOTOS
    ? [
        { name: 'photos', path: PHOTOS, auth: true },
        { name: 'photo-viewer', path: `${PHOTOS}/photo/1`, auth: true, media: true },
        { name: 'tagged-people', path: `${PHOTOS}/media_tags`, auth: true },
      ]
    : []),
  { name: 'video-viewer', path: `${STATUS}/video/1`, auth: true, media: true },
  { name: 'compose', path: 'compose/post', auth: true },
  { name: 'lists', path: `${ME || PROFILE}/lists`, auth: true },
  { name: 'communities', path: 'i/communities', auth: true },
  { name: 'settings', path: 'settings/account', auth: true },
  { name: 'settings-display', path: 'i/display', auth: true },
  { name: 'grok', path: 'i/grok', auth: true },
  { name: 'premium', path: 'i/premium_sign_up', auth: true },
  // Creator Studio (X's "jetfuel" pages: no test ids, scrambled classes).
  { name: 'creator-studio', path: 'i/jf/creators/studio', auth: true },
  { name: 'creator-inspiration', path: 'i/jf/creators/inspiration/top_posts', auth: true },
  { name: 'creator-academy', path: 'i/jf/creators/creator_academy', auth: true },
  { name: 'jobs', path: 'jobs', auth: true },
  // Edge pages: less visited, each drawn by its own bit of X.
  { name: 'history', path: 'i/history', auth: true },
  { name: 'history-likes', path: 'i/history/likes', auth: true },
  { name: 'analytics', path: 'i/account_analytics', auth: true },
  { name: 'search-media', path: 'search?q=typography&src=typed_query&f=media', auth: true },
  { name: 'search-lists', path: 'search?q=typography&src=typed_query&f=list', auth: true },
  { name: 'search-empty', path: 'search?q=zzqxjvkwpqzzqx%20qqzzxxjjkk&src=typed_query', auth: true },
  { name: 'profile-highlights', path: `${PROFILE}/highlights`, auth: true },
  { name: 'profile-articles', path: `${PROFILE}/articles`, auth: true },
  { name: 'profile-verified-followers', path: `${PROFILE}/verified_followers`, auth: true },
  { name: 'profile-known-followers', path: `${PROFILE}/followers_you_follow`, auth: true },
  { name: 'profile-missing', path: 'zzqxjvkwpq_nouser_x', auth: true },
  { name: 'status-missing', path: 'x/status/1', auth: true },
  { name: 'status-likes', path: `${STATUS}/likes`, auth: true },
  { name: 'status-reposts', path: `${STATUS}/retweets`, auth: true },
  { name: 'trends', path: 'i/trends', auth: true },
  { name: 'explore-news', path: 'explore/tabs/news', auth: true },
  { name: 'explore-sports', path: 'explore/tabs/sports', auth: true },
  { name: 'connect', path: 'i/connect_people', auth: true },
  { name: 'follower-requests', path: 'follower_requests', auth: true },
  { name: 'notifications-verified', path: 'notifications/verified', auth: true },
  { name: 'spaces', path: 'i/spaces/start', auth: true },
  { name: 'money', path: 'i/money', auth: true },
  { name: 'calls', path: 'i/calls', auth: true },
  { name: 'articles-compose', path: 'compose/articles', auth: true },
  { name: 'shortcuts', path: 'i/keyboard_shortcuts', auth: true },
  { name: 'edit-profile', path: 'settings/profile', auth: true },
  { name: 'settings-root', path: 'settings', auth: true },
  { name: 'settings-privacy', path: 'settings/privacy_and_safety', auth: true },
  { name: 'settings-notifications', path: 'settings/notifications', auth: true },
  { name: 'settings-accessibility', path: 'settings/accessibility_display_and_languages', auth: true },
  { name: 'settings-muted', path: 'settings/muted/all', auth: true },
  { name: 'settings-about', path: 'settings/about', auth: true },
  { name: 'settings-password', path: 'settings/password', auth: true },
  { name: 'list-create', path: 'i/lists/create', auth: true },
  ...(COMMUNITY
    ? [
        { name: 'community-page', path: `i/communities/${COMMUNITY}`, auth: true },
        { name: 'community-about', path: `i/communities/${COMMUNITY}/about`, auth: true },
      ]
    : []),
  { name: 'bookmark-folders', path: 'i/bookmarks/all', auth: true },
  { name: 'topics', path: 'i/topics/picker/home', auth: true },
  { name: 'verified-orgs', path: 'i/verified-orgs-signup', auth: true },
  // Tune options, one page each with that option changed (`set` is merged
  // into the stored settings for that page only).
  { name: 'feat-translation', path: 'i/bookmarks', auth: true },
  { name: 'feat-keep-on', path: STATUS, auth: true, set: { keep: true } },
  { name: 'feat-counts-hover', path: 'home', auth: true, set: { counts: 'hover' } },
  { name: 'feat-mono', path: 'home', auth: true, set: { face: 'mono', system: 'mono' } },
  { name: 'feat-xfont', path: STATUS, auth: true, set: { face: 'x' } },
  { name: 'feat-case-x', path: 'explore', auth: true, set: { case: 'x' } },
  { name: 'feat-badges-blue', path: PROFILE, auth: true, set: { badges: 'blue' } },
  { name: 'feat-compact', path: 'home', auth: true, set: { density: 'compact' } },
  { name: 'feat-grok-hidden', path: 'home', auth: true, set: { grok: 'hide' } },
  { name: 'feat-home-tabs', path: 'home', auth: true, set: { homeTabs: 'show' } },
  { name: 'feat-banner', path: PROFILE, auth: true, set: { banner: 'slim' } },
];

// Pages whose tabs are pressed once at the end (see tabChecks).
const TABBED = new Set(['bookmarks', 'profile', 'notifications', 'search', 'explore', 'profile-following']);
const only = process.argv.slice(2);
// ANON=1: signed out, which is how to audit X's newer app (results go to tests/audit/<scheme>-next).
const anon = !!process.env.ANON;
const ctx = await chromium.launchPersistentContext(anon ? '' : resolve(root, '.auth/profile'), {
  channel: 'chromium',
  headless: true,
  viewport: { width: Number(process.env.W ?? 1440), height: 1000 },
  deviceScaleFactor: 2,
  colorScheme: scheme,
  userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36',
  args: [`--disable-extensions-except=${ext}`, `--load-extension=${ext}`, '--disable-blink-features=AutomationControlled'],
});

const cookieFile = resolve(root, '.auth/cookies.json');
if (!anon && existsSync(cookieFile)) {
  const c = JSON.parse(readFileSync(cookieFile, 'utf8')) as Record<string, string>;
  await ctx.addCookies(
    Object.entries(c).map(([name, value]) => ({ name, value, domain: '.x.com', path: '/', secure: true, httpOnly: name === 'auth_token', sameSite: (name === 'auth_token' ? 'None' : 'Lax') as 'None' | 'Lax' })),
  );
}
const signedIn = (await ctx.cookies('https://x.com')).some((c) => c.name === 'auth_token');
console.log(signedIn ? 'signed in' : 'SIGNED OUT: only public pages will be audited');

const p = ctx.pages()[0] ?? (await ctx.newPage());
// The theme under test is set before the first page, and waited for: switching
// it reloads the page once, and the first screenshot used to be taken mid-switch.
if (signedIn) {
  await p.goto('https://x.com/home', { waitUntil: 'domcontentloaded', timeout: 45000 });
  await p.evaluate((ground) => {
    localStorage.setItem('rx:test', '1');
    localStorage.setItem('rx:settings', JSON.stringify({ v: 10, enabled: true, ground }));
  }, scheme === 'light' ? 'paper' : 'ink');
  await p.reload({ waitUntil: 'domcontentloaded' });
  await p.waitForTimeout(6000);
  const got = await p.evaluate(() => document.documentElement.getAttribute('data-theme'));
  console.log(`theme: ${got}${got !== scheme ? `  WARNING: asked for ${scheme}` : ''}`);
}
const errors: string[] = [];
p.on('pageerror', (e) => errors.push(e.message));

// Runs in the page. Everything it reports is something a person would see.
function measure() {
  const html = document.documentElement;
  const vis = (el: Element) => {
    const r = el.getBoundingClientRect();
    if (r.width < 1 || r.height < 1 || r.bottom < 0 || r.top > innerHeight) return false;
    const cs = getComputedStyle(el);
    // (checkVisibility also sees an ancestor at opacity 0: a header title not yet revealed.)
    return cs.visibility !== 'hidden' && cs.display !== 'none' && +cs.opacity > 0.05 && el.checkVisibility({ opacityProperty: true, visibilityProperty: true });
  };
  const ownText = (el: Element) => [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent!.trim().length > 0);
  const desc = (el: Element) => {
    let s = el.tagName.toLowerCase();
    const t = el.getAttribute('data-testid');
    if (t) s += `[${t.replace(/\d{4,}/g, '#')}]`;
    const r = el.getAttribute('role');
    if (r) s += `[role=${r}]`;
    for (const a of el.getAttributeNames()) if (a.startsWith('data-rx-')) s += `[${a.slice(5)}]`;
    return s;
  };
  const path = (el: Element) => {
    const parts: string[] = [];
    for (let e: Element | null = el, i = 0; e && i < 4; e = e.parentElement, i++) parts.unshift(desc(e));
    return `${parts.join('›')} "${(el.textContent ?? '').trim().slice(0, 28)}"`;
  };
  const isBlue = (v: string) => {
    const m = v.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)(?:,\s*([\d.]+))?/);
    if (!m) return false;
    const [r, g, b, a] = [+m[1]!, +m[2]!, +m[3]!, m[4] === undefined ? 1 : +m[4]];
    return a > 0.05 && r < 70 && g > 120 && g < 180 && b > 200;
  };

  const main = document.querySelector('[data-testid="primaryColumn"]') ?? document.querySelector('main');
  const mainRect = main?.getBoundingClientRect();
  const lefts = new Map<number, { n: number; where: string }>();
  const blue = new Map<string, number>();
  const chirp = new Map<string, number>();
  let n = 0;
  for (const el of document.querySelectorAll<HTMLElement>('main *, #layers *, header[role="banner"] *')) {
    if (++n > 8000) break;
    if (el.closest('x-minimal-ui, [data-testid="icon-verified"], svg, video')) continue;
    if (!vis(el)) continue;
    const cs = getComputedStyle(el);
    const text = ownText(el);
    for (const prop of ['color', 'background-color', 'border-top-color'] as const) {
      if (prop === 'color' && !text) continue;
      if (prop === 'border-top-color' && parseFloat(cs.borderTopWidth) === 0) continue;
      // (A fill that is painted over by a layer of x–minimal's own is not seen: Creator Studio's chips keep X's fill underneath so the script can read which one is chosen.)
      if (prop === 'background-color' && cs.backgroundImage !== 'none') continue;
      if (isBlue(cs.getPropertyValue(prop))) blue.set(`${prop} ${path(el)}`, (blue.get(`${prop} ${path(el)}`) ?? 0) + 1);
    }
    if (text && /chirp|-apple-system|segoe|helvetica|arial/i.test((cs.fontFamily.split(',')[0] ?? '').trim())) chirp.set(path(el), (chirp.get(path(el)) ?? 0) + 1);
    // Left edges of text that starts a line inside the column.
    if (text && main?.contains(el) && mainRect) {
      const range = document.createRange();
      range.selectNodeContents(el);
      const rr = range.getClientRects()[0];
      // Only text that starts a line: not the second tab of a row, and not a
      // link or mention with words to its left.
      const tab = el.closest('[role="tab"]');
      const laterTab = !!tab && [...document.querySelectorAll('[role="tab"]')].some((t) => t !== tab && Math.abs(t.getBoundingClientRect().top - tab.getBoundingClientRect().top) < 4 && t.getBoundingClientRect().left < tab.getBoundingClientRect().left);
      const before = rr ? document.elementFromPoint(rr.left - 5, rr.top + rr.height / 2) : null;
      let midLine = !!before && before !== el && !before.contains(el) && !!ownText(before as HTMLElement);
      // …or an earlier sibling (of it or of a near ancestor) on the same line.
      for (let a: Element | null = el, i = 0; rr && a && i < 5 && !midLine; a = a.parentElement, i++) {
        for (let sib = a.previousElementSibling; sib && !midLine; sib = sib.previousElementSibling) {
          const sr = sib.getBoundingClientRect();
          if (sr.width > 2 && sr.right <= rr.left + 1 && sr.bottom > rr.top + 2 && sr.top < rr.bottom - 2 && (sib.textContent ?? '').trim()) midLine = true;
        }
      }
      if (rr && rr.width > 2 && !laterTab && !midLine) {
        const x = Math.round((rr.left - mainRect.left) * 2) / 2;
        if (x >= 0 && x < 140) {
          const l = lefts.get(x) ?? { n: 0, where: path(el) };
          l.n++;
          lefts.set(x, l);
        }
      }
    }
  }
  // Two hairlines a few pixels apart: a divider drawn twice (X's own
  // separator next to x–minimal's, a border next to a rule).
  const rules: [number, string][] = [];
  for (const el of document.querySelectorAll<HTMLElement>('main [data-testid="cellInnerDiv"], main [data-testid="cellInnerDiv"] *')) {
    const r = el.getBoundingClientRect();
    if (r.width < 300 || r.bottom < 0 || r.top > innerHeight || el.closest('[data-rx-quote], [data-testid="tweetPhoto"], [data-testid="card.wrapper"], [role="tablist"], [data-testid="videoPlayer"], [data-testid="videoComponent"], video, svg')) continue;
    const cs = getComputedStyle(el);
    const seen = (c: string) => c !== 'rgba(0, 0, 0, 0)' && c !== 'transparent';
    if (r.height > 0 && r.height <= 2 && seen(cs.backgroundColor)) rules.push([Math.round(r.top), path(el)]);
    if (parseFloat(cs.borderBottomWidth) > 0 && seen(cs.borderBottomColor)) rules.push([Math.round(r.bottom), path(el)]);
    if (parseFloat(cs.borderTopWidth) > 0 && seen(cs.borderTopColor)) rules.push([Math.round(r.top), path(el)]);
    for (const ps of ['::before', '::after'] as const) {
      const pc = getComputedStyle(el, ps);
      if (pc.content !== 'none' && pc.display !== 'none' && parseFloat(pc.height) <= 2 && parseFloat(pc.width) > 200 && seen(pc.backgroundColor)) rules.push([Math.round(ps === '::after' ? r.bottom : r.top), `${path(el)}${ps}`]);
    }
  }
  rules.sort((x, y) => x[0] - y[0]);
  const doubled: string[] = [];
  for (let i = 1; i < rules.length; i++) {
    const gap = rules[i]![0] - rules[i - 1]![0];
    if (gap >= 2 && gap <= 14) doubled.push(`${gap}px apart at y=${rules[i]![0]}: ${rules[i - 1]![1]} | ${rules[i]![1]}`);
  }

  // Gutters: the edges most text sits on. Drift: an edge 0.5–5px off a gutter.
  const edges = [...lefts].sort((a, b) => b[1].n - a[1].n);
  const gutters = edges.filter(([, v]) => v.n >= 3).slice(0, 4).map(([x]) => x);
  const drift = edges.filter(([x]) => !gutters.includes(x) && gutters.some((g) => Math.abs(g - x) > 0 && Math.abs(g - x) <= 5)).map(([x, v]) => `${x}px ×${v.n} ${v.where}`);

  // Collisions: an icon drawn on top of text, or two pieces of text on top of
  // each other. This is what a person sees first and the measurements above miss.
  const texts: { r: DOMRect; el: Element }[] = [];
  const icons: { r: DOMRect; el: Element }[] = [];
  let m = 0;
  for (const el of document.querySelectorAll<HTMLElement>('main *, #layers *')) {
    if (++m > 9000) break;
    if (el.closest('x-minimal-ui') || !vis(el)) continue;
    if (el.tagName === 'svg') {
      const r = el.getBoundingClientRect();
      if (r.width <= 40 && r.height <= 40 && !el.closest('[data-testid="icon-verified"]')) icons.push({ r, el });
      continue;
    }
    if (el.closest('svg') || !ownText(el)) continue;
    const range = document.createRange();
    range.selectNodeContents(el);
    for (const r of range.getClientRects()) if (r.width > 3 && r.height > 3) texts.push({ r, el });
    if (el instanceof HTMLInputElement && (el.value || el.placeholder)) {
      const r = el.getBoundingClientRect();
      const pl = parseFloat(getComputedStyle(el).paddingLeft);
      texts.push({ r: new DOMRect(r.left + pl, r.top + r.height / 2 - 7, 40, 14), el });
    }
  }
  for (const el of document.querySelectorAll<HTMLInputElement>('main input, #layers input')) {
    if (!vis(el) || !(el.value || el.placeholder)) continue;
    const r = el.getBoundingClientRect();
    const pl = parseFloat(getComputedStyle(el).paddingLeft);
    texts.push({ r: new DOMRect(r.left + pl, r.top + r.height / 2 - 7, 40, 14), el });
  }
  // Only what is really on top at its own center counts: text cut off by a
  // clamp, or lying behind a dialog, is not something anyone sees.
  const shown = (x: { r: DOMRect; el: Element }) => {
    const at = document.elementFromPoint(x.r.left + x.r.width / 2, x.r.top + x.r.height / 2);
    return !!at && (at === x.el || x.el.contains(at) || at.contains(x.el));
  };
  for (const list of [texts, icons]) for (let i = list.length - 1; i >= 0; i--) if (!shown(list[i]!)) list.splice(i, 1);
  const hit = (a: DOMRect, b: DOMRect) => Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left)) * Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top));
  const overlap: string[] = [];
  for (const i of icons) for (const t of texts) if (!t.el.contains(i.el) && !i.el.contains(t.el) && hit(i.r, t.r) > 14) overlap.push(`icon over text ${path(t.el)}`);
  for (let a = 0; a < texts.length && overlap.length < 20; a++)
    for (let b = a + 1; b < texts.length; b++) {
      const A = texts[a]!;
      const B = texts[b]!;
      if (A.el === B.el || A.el.contains(B.el) || B.el.contains(A.el)) continue;
      if (hit(A.r, B.r) > 30) overlap.push(`text over text ${path(A.el)} / ${path(B.el)}`);
    }

  // Baselines: two pieces of text side by side on one line should sit on the
  // same baseline. Each visible text leaf gets a zero-size probe at its end
  // (the probe's top is the baseline); neighbors whose baselines differ by
  // 0.4–5px are reported (half a pixel is one device pixel on a 2x screen). This is the name-sags-below-the-handle defect.
  const leaves: { el: Element; r: DOMRect; base: number }[] = [];
  for (const t of texts) {
    if (t.el instanceof HTMLInputElement || leaves.some((l) => l.el === t.el) || leaves.length > 700) continue;
    const probe = document.createElement('span');
    probe.style.cssText = 'display:inline-block;width:0;height:0;padding:0;margin:0;border:0';
    // Placed right after the text itself (not appended to the element, which
    // in a flex container would make the probe a flex item, not inline).
    const tn = [...t.el.childNodes].reverse().find((n) => n.nodeType === 3 && n.textContent!.trim());
    if (!tn) continue;
    const at = document.createRange();
    at.selectNodeContents(tn);
    at.collapse(false);
    at.insertNode(probe);
    const base = probe.getBoundingClientRect().top;
    probe.remove();
    t.el.normalize();
    leaves.push({ el: t.el, r: t.r, base });
  }
  const baseline: string[] = [];
  // Text cut off at the side by a clipping ancestor (an action row wider than
  // its column, say) and not on purpose (no ellipsis anywhere on the way up).
  for (const t of texts) {
    if (overlap.length >= 20 || t.r.width < 8) continue;
    let ell = false;
    for (let e: Element | null = t.el; e && e !== document.body; e = e.parentElement) {
      const cs = getComputedStyle(e);
      if (cs.textOverflow === 'ellipsis' || cs.webkitLineClamp !== 'none') ell = true;
      if (e === t.el || cs.overflowX === 'visible') continue;
      const r = e.getBoundingClientRect();
      if (r.width < 40) break;
      if (!ell && cs.overflowX !== 'auto' && cs.overflowX !== 'scroll' && (t.r.right > r.right + 3 || t.r.left < r.left - 3) && t.r.left < r.right && t.r.right > r.left) overlap.push(`clipped at the side ${path(t.el)}`);
      break;
    }
  }
  const sizes: string[] = [];
  leaves.sort((a, b) => a.r.top - b.r.top || a.r.left - b.r.left);
  for (let a = 0; a < leaves.length; a++)
    for (let b = a + 1; b < leaves.length && leaves[b]!.r.top - leaves[a]!.r.top < 12; b++) {
      const A = leaves[a]!;
      const B = leaves[b]!;
      if (A.el.contains(B.el) || B.el.contains(A.el)) continue;
      const overlapY = Math.min(A.r.bottom, B.r.bottom) - Math.max(A.r.top, B.r.top);
      if (overlapY < Math.min(A.r.height, B.r.height) * 0.6) continue; // not the same line
      const gap = Math.max(A.r.left, B.r.left) - Math.min(A.r.right, B.r.right);
      if (gap < -2 || gap > 28) continue; // not neighbors
      let anc: Element | null = A.el;
      for (let i = 0; i < 6 && anc && !anc.contains(B.el); i++) anc = anc.parentElement;
      if (!anc || !anc.contains(B.el)) continue; // not one group
      const d = Math.abs(A.base - B.base);
      if (d >= 0.4 && d <= 5) baseline.push(`${d.toFixed(1)}px  ${path(A.el)}  |  ${path(B.el)}`);
      // Same baseline but different sizes reads as a sag: reported separately.
      const fa = parseFloat(getComputedStyle(A.el).fontSize);
      const fb = parseFloat(getComputedStyle(B.el).fontSize);
      // (A page title beside its @handle is a name-and-handle pair, as on a post: two sizes by design.)
      const pair = !!A.el.closest('[data-rx-ptitle]') && !!B.el.closest('[data-rx-ptitle]');
      if (!pair && d < 0.4 && Math.abs(fa - fb) >= 0.75 && Math.abs(fa - fb) <= 3) sizes.push(`${fa}px vs ${fb}px  ${path(A.el)}  |  ${path(B.el)}`);
    }

  const aside = document.querySelector('[data-testid="sidebarColumn"], main ~ aside');
  return {
    rx: html.hasAttribute('data-rx'),
    app: html.dataset.rxApp ?? null,
    route: html.dataset.rxRoute ?? null,
    url: location.pathname,
    title: document.title,
    articles: document.querySelectorAll('main article').length,
    overflowX: html.scrollWidth - innerWidth,
    sidebar: !!aside && vis(aside),
    column: mainRect ? { left: Math.round(mainRect.left), width: Math.round(mainRect.width) } : null,
    mediaH: Math.max(0, ...[...document.querySelectorAll('#layers [aria-modal="true"] :is(img, video)')].map((e) => Math.round(e.getBoundingClientRect().height))),
    gutters,
    edges: edges.slice(0, 10).map(([x, v]) => `${x}px ×${v.n}`),
    drift: drift.slice(0, 12),
    doubled: doubled.slice(0, 6),
    overlap: [...new Set(overlap)].slice(0, 12),
    baseline: [...new Set(baseline)].slice(0, 14),
    sizes: [...new Set(sizes)].slice(0, 14),
    blue: [...blue].sort((a, b) => b[1] - a[1]).slice(0, 12).map(([k, v]) => `${v}× ${k}`),
    chirp: [...chirp].sort((a, b) => b[1] - a[1]).slice(0, 12).map(([k, v]) => `${v}× ${k}`),
  };
}

// What only shows under the pointer. Hovers the first few posts in view and
// checks that the verbs (reply, repost, like …) come up inside the post, on
// top, and clear of its text; then that no tooltip merely repeats a verb.
// Hover only: nothing is clicked.
async function hoverChecks(p: Page): Promise<string[]> {
  const bad: string[] = [];
  const n = await p.evaluate(() => {
    let i = 0;
    for (const a of document.querySelectorAll<HTMLElement>('main article:not([data-rx-focal])')) {
      const r = a.getBoundingClientRect();
      if (r.top < 60 || r.top > innerHeight - 120 || !a.querySelector('[role="group"]')) continue;
      a.setAttribute('data-audit-art', String(i++));
      if (i >= 4) break;
    }
    return i;
  });
  for (let i = 0; i < n; i++) {
    const art = p.locator(`article[data-audit-art="${i}"]`);
    const spot = art.locator('[data-testid="User-Name"]').first();
    if (!(await spot.count())) continue;
    await spot.hover({ timeout: 4000 }).catch(() => {});
    await p.waitForTimeout(450);
    const found = await p.evaluate((i) => {
      const a = document.querySelector(`article[data-audit-art="${i}"]`)!;
      const g = a.querySelector<HTMLElement>('[role="group"]')!;
      const ar = a.getBoundingClientRect();
      const what = `"${(a.querySelector('[data-testid="tweetText"]')?.textContent ?? a.textContent ?? '').trim().slice(0, 30)}"`;
      const out: string[] = [];
      // Something else is under the pointer (a dialog over the page, a sticky bar): nothing to judge.
      if (!a.matches(':hover')) return [];
      const verbs = [...g.querySelectorAll<HTMLElement>('button, a[role="link"], [role="button"]')].filter((b) => b.getBoundingClientRect().width > 4);
      if (!verbs.length) return [`no verbs drawn on hover ${what}`];
      const texts = [...a.querySelectorAll<HTMLElement>('[data-testid="User-Name"] span, [data-testid="tweetText"], time')].filter((t) => !g.contains(t) && !t.closest('[role="link"][tabindex]'));
      for (const b of verbs) {
        const r = b.getBoundingClientRect();
        const cs = getComputedStyle(b);
        let op = 1;
        for (let e: Element | null = b; e && e !== a; e = e.parentElement) op *= +getComputedStyle(e).opacity;
        const name = b.getAttribute('data-testid') ?? b.getAttribute('aria-label')?.slice(0, 20) ?? 'verb';
        if (op < 0.5 || cs.visibility === 'hidden') out.push(`${name} invisible on hover ${what}`);
        else if (r.top < ar.top - 1 || r.bottom > ar.bottom + 1 || r.left < ar.left - 1 || r.right > ar.right + 1) out.push(`${name} outside its post by ${Math.round(Math.max(ar.top - r.top, r.bottom - ar.bottom, ar.left - r.left, r.right - ar.right))}px ${what}`);
        else {
          const at = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
          if (at && !b.contains(at) && !at.contains(b) && !g.contains(at)) out.push(`${name} covered by something ${what}`);
          for (const t of texts) {
            const range = document.createRange();
            range.selectNodeContents(t);
            for (const tr of range.getClientRects()) {
              const w = Math.min(r.right, tr.right) - Math.max(r.left, tr.left);
              const h = Math.min(r.bottom, tr.bottom) - Math.max(r.top, tr.top);
              if (w > 3 && h > 3) out.push(`${name} drawn over text "${(t.textContent ?? '').trim().slice(0, 20)}" ${what}`);
            }
          }
        }
      }
      return [...new Set(out)].slice(0, 3);
    }, i);
    bad.push(...found);
    if (i === 0) {
      const like = art.locator('[role="group"] [data-testid="like"], [role="group"] [data-testid="unlike"]').first();
      if (await like.count()) {
        await like.hover({ timeout: 3000 }).catch(() => {});
        await p.waitForTimeout(900);
        const tip = await p.evaluate(() => [...document.querySelectorAll<HTMLElement>('[role="tooltip"]')].filter((t) => getComputedStyle(t).display !== 'none' && t.getBoundingClientRect().width > 2).map((t) => t.textContent?.trim() ?? ''));
        for (const t of tip) bad.push(`tooltip "${t}" on a verb that already says it`);
      }
    }
  }
  await p.mouse.move(2, 2);
  await p.evaluate(() => document.querySelectorAll('[data-audit-art]').forEach((a) => a.removeAttribute('data-audit-art')));
  return bad;
}

// Changing tabs: a real, slow press on the tab that is not current, with every
// frame recorded. Reported: a tab label that moves, a background that shows
// in the tab bar for a few frames, and animations that start again on the
// column or on many posts at once (each reads as the page twitching).
async function tabChecks(p: Page): Promise<string[]> {
  // From the top of the page: the hover checks before this may have scrolled it.
  await p.evaluate(() => scrollTo(0, 0));
  await p.mouse.move(2, 2);
  await p.waitForTimeout(900);
  const tab = p.locator('main [role="tab"][aria-selected="false"]').first();
  if (!(await tab.count())) return [];
  const box = await tab.boundingBox();
  if (!box) return [];
  const wanted = ((await tab.textContent()) ?? '').trim();
  await p.evaluate(() => {
    const w = window as unknown as { __tabs: { pos: string; bg: string; anim: string }[]; __tabStop: boolean };
    w.__tabs = [];
    w.__tabStop = false;
    const tick = () => {
      const tabs = [...document.querySelectorAll<HTMLElement>('main [role="tab"]')];
      const pos = tabs
        .map((t) => {
          const sp = [...t.querySelectorAll('span')].find((x) => x.childElementCount === 0 && x.textContent?.trim()) ?? t;
          const r = document.createRange();
          r.selectNodeContents(sp);
          const b = r.getBoundingClientRect();
          return `${(sp.textContent ?? '').trim().slice(0, 12)}@${b.x.toFixed(1)},${b.y.toFixed(1)}`;
        })
        .join(' ');
      const nav = document.querySelector('main nav:not(article nav), main [role="tablist"]:not(article [role="tablist"])');
      const bg = nav
        ? [nav, ...nav.querySelectorAll('*')]
            .filter((e) => {
              const c = getComputedStyle(e);
              const r = e.getBoundingClientRect();
              return r.width > 8 && r.height > 8 && c.backgroundColor !== 'rgba(0, 0, 0, 0)' && +c.opacity > 0.05 && c.visibility !== 'hidden' && !/, 0(\.0\d*)?\)$|\/ 0(\.0\d*)?\)$/.test(c.backgroundColor);
            })
            .map((e) => `${e.tagName.toLowerCase()}${e.getAttribute('data-testid') ? `[${e.getAttribute('data-testid')}]` : ''} ${Math.round(e.getBoundingClientRect().width)}x${Math.round(e.getBoundingClientRect().height)}`)
            .join(', ')
        : '';
      const names = new Map<string, number>();
      for (const a of document.getAnimations()) {
        const t = (a.effect as KeyframeEffect | null)?.target;
        if (!t || !t.closest('main') || t.closest('[role="tab"], [data-rx-pillbtn]')) continue;
        const n = (a as CSSAnimation).animationName ?? (a as CSSTransition).transitionProperty ?? '';
        if (!n || n === 'rx-dots' || n === 'rx-settle') continue; // loaders, and explore's rows easing in as they arrive (by design)
        const where = t.matches('[data-testid="primaryColumn"], main') ? 'the column' : t.closest('article') ? 'posts' : 'page';
        names.set(`${n} on ${where}`, (names.get(`${n} on ${where}`) ?? 0) + 1);
      }
      w.__tabs.push({ pos, bg, anim: [...names].map(([k, v]) => `${k}×${v}`).join(', ') });
      if (!w.__tabStop) requestAnimationFrame(tick);
    };
    tick();
  });
  await p.waitForTimeout(300);
  await p.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 5 });
  await p.waitForTimeout(250);
  await p.mouse.down();
  await p.waitForTimeout(250);
  await p.mouse.up();
  await p.waitForTimeout(1800);
  const bad = await p.evaluate((wanted) => {
    const w = window as unknown as { __tabs: { pos: string; bg: string; anim: string }[]; __tabStop: boolean };
    w.__tabStop = true;
    const f = w.__tabs;
    const out: string[] = [];
    // A check that did not press anything must not pass silently.
    const now = [...document.querySelectorAll('main [role="tab"][aria-selected="true"]')].map((t) => (t.textContent ?? '').trim());
    if (!now.includes(wanted)) out.push(`the press did not change the tab to "${wanted.slice(0, 20)}" (check not run)`);
    const label = (pos: string) => new Map(pos.split(' ').map((x) => x.split('@') as [string, string]));
    const first = label(f[0]?.pos ?? '');
    const moved = new Set<string>();
    for (const fr of f)
      for (const [k, v] of label(fr.pos)) {
        const a = first.get(k)?.split(',').map(Number);
        const b = v.split(',').map(Number);
        if (a && (Math.abs(a[0]! - b[0]!) > 0.4 || Math.abs(a[1]! - b[1]!) > 0.4)) moved.add(`tab "${k}" moved ${(b[0]! - a[0]!).toFixed(1)},${(b[1]! - a[1]!).toFixed(1)}px`);
      }
    out.push(...moved);
    // A background seen in some frames but neither at the start nor at the end: a flash.
    const steady = new Set([...(f[0]?.bg ?? '').split(', '), ...(f[f.length - 1]?.bg ?? '').split(', ')]);
    const flash = new Set<string>();
    for (const fr of f) for (const b of fr.bg.split(', ')) if (b && !steady.has(b)) flash.add(b);
    for (const b of flash) out.push(`flashes in the tab bar: ${b}`);
    const anims = new Set<string>();
    for (const fr of f)
      for (const a of fr.anim.split(', ')) {
        const m = a.match(/^(.*)×(\d+)$/);
        if (m && (m[1]!.endsWith('the column') || +m[2]! >= 4)) anims.add(m[1]!);
      }
    for (const a of anims) out.push(`starts again on the tab change: ${a}`);
    return out.slice(0, 6);
  }, wanted);
  await p.mouse.move(2, 2);
  return bad;
}

type Row = ReturnType<typeof measure> & { name: string; path: string; shots: string[]; errors: string[]; hover?: string[]; tabs?: string[] };
const rows: Row[] = [];

for (const pg of PAGES) {
  if (only.length && !only.includes(pg.name)) continue;
  if (pg.auth && !signedIn) continue;
  errors.length = 0;
  try {
    // Settings for this page: the defaults, plus whatever the page asks for.
    if (p.url().startsWith('https://x.com')) await p.evaluate(([set, ground]) => {
      localStorage.setItem('rx:test', '1');
      localStorage.setItem('rx:settings', JSON.stringify({ v: 10, enabled: true, ground, ...(set as object) }));
    }, [pg.set ?? {}, scheme === 'light' ? 'paper' : 'ink'] as const);
    await p.goto(`https://x.com/${pg.path}`, { waitUntil: 'domcontentloaded', timeout: 45000 });
    await p.waitForSelector('main article, main [data-testid="cellInnerDiv"], main section, main h2', { timeout: 20000 }).catch(() => {});
    await p.waitForTimeout(Number(process.env.SETTLE ?? 3500));
    const shots = [`${pg.name}.png`];
    await p.screenshot({ path: `${out}/${pg.name}.png` });
    const m = await p.evaluate(measure);
    const hover = m.articles ? await hoverChecks(p) : [];
    if (m.articles > 1) {
      await p.evaluate(() => scrollTo(0, 900));
      await p.waitForTimeout(1200);
      await p.screenshot({ path: `${out}/${pg.name}-2.png` });
      shots.push(`${pg.name}-2.png`);
    }
    const tabs = TABBED.has(pg.name) ? await tabChecks(p).catch(() => []) : [];
    rows.push({ name: pg.name, path: pg.path, shots, errors: [...errors], hover, tabs, ...m });
    const flags = [tabs.length && `TABS ${tabs.length}`, hover.length && `HOVER ${hover.length}`, m.baseline.length && `BASELINE ${m.baseline.length}`, m.sizes.length && `sizes ${m.sizes.length}`, pg.media && m.mediaH < 200 && `MEDIA ${m.mediaH}px tall`, m.overlap.length && `OVERLAP ${m.overlap.length}`, m.doubled?.length && `DOUBLE-LINE ${m.doubled.length}`, m.drift.length && `drift ${m.drift.length}`, m.blue.length && `blue ${m.blue.length}`, m.chirp.length && `face ${m.chirp.length}`, m.overflowX > 0 && `overflow ${m.overflowX}`, m.sidebar && 'sidebar'].filter(Boolean);
    console.log(`${pg.name.padEnd(20)} app=${m.app} route=${m.route} ${m.url}  ${flags.length ? '✗ ' + flags.join(', ') : '✓'}`);
  } catch (e) {
    console.log(`${pg.name.padEnd(20)} FAILED ${(e as Error).message.split('\n')[0]}`);
  }
}
// Chat thread states: the open conversation, a hovered message's actions, the
// reaction picker, the message menu and the reply bar. Opens popups only;
// nothing is sent or reacted to. THREAD=0 skips it.
if (signedIn && process.env.THREAD !== '0' && (!only.length || only.includes('chat-thread'))) {
  try {
    await p.goto('https://x.com/i/chat', { waitUntil: 'domcontentloaded', timeout: 45000 });
    await p.waitForTimeout(7000);
    const item = p.locator('[data-testid^="dm-conversation-item"] a').first();
    if (await item.count()) {
      await item.click();
      await p.waitForTimeout(4000);
      const shots: string[] = [];
      const snap = async (n: string) => {
        await p.waitForTimeout(1200);
        await p.screenshot({ path: `${out}/chat-${n}.png` });
        shots.push(`chat-${n}.png`);
      };
      await snap('thread');
      const msg = p.locator('[data-testid^="message-text"]').first();
      for (const [n, btn] of [['hover', ''], ['react', 'message-reaction-button'], ['menu', 'message-overflow-button'], ['reply', 'message-reply-button']] as const) {
        await p.keyboard.press('Escape');
        await msg.hover();
        if (btn) await p.locator(`[data-testid^="${btn}"]`).first().click({ timeout: 5000 }).catch(() => {});
        await snap(n);
      }
      await p.keyboard.press('Escape');
      const m = await p.evaluate(measure);
      rows.push({ name: 'chat-thread', path: 'i/chat/…', shots, errors: [], ...m });
      console.log(`${'chat-thread'.padEnd(20)} ${shots.length} states`);
    }
  } catch (e) {
    console.log(`chat-thread          FAILED ${(e as Error).message.split('\n')[0]}`);
  }
}
await ctx.close();

// A partial run updates its pages and keeps the rest of the last report.
if (existsSync(`${out}/report.json`)) {
  const before = JSON.parse(readFileSync(`${out}/report.json`, 'utf8')) as Row[];
  const fresh = new Set(rows.map((r) => r.name));
  const order = before.map((r) => r.name);
  const merged = [...before.filter((r) => !fresh.has(r.name)), ...rows];
  merged.sort((a, b) => (order.indexOf(a.name) + 1 || 999) - (order.indexOf(b.name) + 1 || 999));
  rows.splice(0, rows.length, ...merged);
}
writeFileSync(`${out}/report.json`, JSON.stringify(rows, null, 2));
const esc = (s: string) => s.replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c]!);
writeFileSync(
  `${out}/index.html`,
  `<!doctype html><meta charset=utf8><title>x–minimal audit · ${scheme}</title>
<style>body{font:13px/1.5 ui-monospace,monospace;background:#111;color:#ccc;margin:24px}h2{font-size:14px;color:#fff;margin:40px 0 8px}img{width:48%;border:1px solid #333}pre{white-space:pre-wrap;color:#e88}.ok{color:#8c8}a{color:#ccc}</style>
<p>${rows.map((r) => `<a href="#${r.name}">${r.name}</a>`).join(' · ')}</p>
${rows
  .map((r) => {
    const bad = [...(r.tabs ?? []).map((d) => `TABS ${d}`), ...(r.hover ?? []).map((d) => `HOVER ${d}`), ...(r.baseline ?? []).map((d) => `BASELINE ${d}`), ...(r.sizes ?? []).map((d) => `sizes  ${d}`), ...(r.overlap ?? []).map((d) => `OVERLAP ${d}`), ...(r.doubled ?? []).map((d) => `DOUBLE-LINE ${d}`), ...r.drift.map((d) => `drift  ${d}`), ...r.blue.map((d) => `blue   ${d}`), ...r.chirp.map((d) => `face   ${d}`), r.overflowX > 0 ? `overflow-x ${r.overflowX}px` : '', r.sidebar ? 'sidebar visible' : '', ...r.errors.map((e) => `error  ${e}`)].filter(Boolean);
    return `<h2 id="${r.name}">${r.name} · /${esc(r.path)} · app=${r.app} route=${r.route} · gutters ${r.gutters.join(', ')}</h2>${r.shots.map((s) => `<a href="${s}"><img src="${s}"></a>`).join(' ')}${bad.length ? `<pre>${esc(bad.join('\n'))}</pre>` : '<p class=ok>✓ clean</p>'}`;
  })
  .join('\n')}`,
);
// The defects a person sees first, spelled out, so a run cannot be skimmed past.
for (const r of rows) {
  const loud = [...(r.tabs ?? []).map((d) => `TABS ${d}`), ...(r.hover ?? []).map((d) => `HOVER ${d}`), ...(r.baseline ?? []).map((d) => `BASELINE ${d}`), ...(r.overlap ?? []).map((d) => `OVERLAP ${d}`), ...(r.doubled ?? []).map((d) => `DOUBLE-LINE ${d}`)];
  if (loud.length) console.log(`\n${r.name}\n  ${loud.join('\n  ')}`);
}
console.log(`\n${rows.length} pages → ${out}/index.html`);
