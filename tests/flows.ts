// The moving audit: real interactions (rail navigation, tabs, opening a post
// and coming back, menus, hover cards, the reply dialog, the search box, the
// palette, scrolling), each recorded frame by frame in the page. What it
// reports is what a person would call a glitch:
//   · stock X showing through for some frames (X's blue, X's typeface, the
//     right sidebar, a page header not yet marked),
//   · things that move after they were drawn (the browser's own layout-shift
//     records, and the column itself moving),
//   · a background that appears and goes within the interaction,
//   · animations that start again on the column or on many posts at once.
// It presses menus open and closes them; it never posts, likes, follows or sends.
//
//   X_MINIMAL_E2E=1 bun run build && bun tests/flows.ts            # every flow
//   bun tests/flows.ts tabs menus                               # some groups
//   SCHEME=light bun tests/flows.ts
import { chromium, type Page } from 'playwright';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { PHOTOS, PROFILE, STATUS } from './targets';

const root = resolve(import.meta.dir, '..');
const ext = resolve(root, '.output-e2e/chrome-mv3');
const scheme = (process.env.SCHEME as 'dark' | 'light') ?? 'dark';
const out = resolve(root, 'tests/audit', `flows-${scheme}`);
mkdirSync(out, { recursive: true });
const only = process.argv.slice(2);
// OFF=1: the same interactions on stock X (no extension). What restarts there
// is X's own doing (its picture and video fades); it is saved and left out of
// the findings of a normal run.
const stock = !!process.env.OFF;
const baseFile = resolve(root, 'tests/audit/flows-stock.json');
const baseline = new Set<string>(!stock && existsSync(baseFile) ? (JSON.parse(readFileSync(baseFile, 'utf8')) as string[]) : []);
const seenRestarts = new Set<string>();

const ctx = await chromium.launchPersistentContext(resolve(root, '.auth/profile'), {
  channel: 'chromium',
  headless: true,
  viewport: { width: 1440, height: 1000 },
  deviceScaleFactor: 2,
  colorScheme: scheme,
  userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36',
  args: stock ? ['--disable-blink-features=AutomationControlled'] : [`--disable-extensions-except=${ext}`, `--load-extension=${ext}`, '--disable-blink-features=AutomationControlled'],
});
const cf = resolve(root, '.auth/cookies.json');
if (existsSync(cf)) {
  const c = JSON.parse(readFileSync(cf, 'utf8')) as Record<string, string>;
  await ctx.addCookies(Object.entries(c).map(([name, value]) => ({ name, value, domain: '.x.com', path: '/', secure: true, httpOnly: name === 'auth_token', sameSite: (name === 'auth_token' ? 'None' : 'Lax') as 'None' | 'Lax' })));
}
const p = ctx.pages()[0] ?? (await ctx.newPage());
// The theme under test, said outright (the page follows X's own display setting otherwise).
if (!stock) {
  await p.goto('https://x.com/home', { waitUntil: 'domcontentloaded', timeout: 45000 });
  await p.evaluate((ground) => {
    localStorage.setItem('rx:test', '1');
    localStorage.setItem('rx:settings', JSON.stringify({ v: 10, enabled: true, ground }));
  }, scheme === 'light' ? 'paper' : 'ink');
  await p.reload({ waitUntil: 'domcontentloaded' });
  await p.waitForTimeout(6000); // the theme switch reloads the page once
  const got = await p.evaluate(() => document.documentElement.getAttribute('data-theme'));
  console.log(`theme: ${got}`);
  if (got !== scheme) console.log(`WARNING: asked for ${scheme}, the page is ${got}`);
}

// ── The recorder, in the page ───────────────────────────────────────────────
function startRec() {
  type Frame = { t: number; side: number; hdr: boolean; colX: number; colW: number; bodyBg: string; leak: string; anim: string; bgs: string; y: number };
  const w = window as unknown as { __fx: { frames: Frame[]; shifts: { v: number; input: boolean; src: string; t: number }[]; stop: boolean; t0: number; po?: PerformanceObserver } };
  w.__fx?.po?.disconnect();
  const fx = (w.__fx = { frames: [] as Frame[], shifts: [] as { v: number; input: boolean; src: string; t: number }[], stop: false, t0: performance.now() });
  const desc = (el: Element | null) => {
    if (!el) return '?';
    const parts: string[] = [];
    for (let e: Element | null = el, i = 0; e && i < 3; e = e.parentElement, i++) {
      let s = e.tagName.toLowerCase();
      const t = e.getAttribute('data-testid');
      if (t) s += `[${t.replace(/\d{4,}/g, '#').slice(0, 28)}]`;
      const r = e.getAttribute('role');
      if (r) s += `[role=${r}]`;
      for (const a of e.getAttributeNames()) if (a.startsWith('data-rx-')) s += `[${a.slice(8)}]`;
      parts.unshift(s);
    }
    return `${parts.join('›')} "${(el.textContent ?? '').trim().slice(0, 24)}"`;
  };
  try {
    const po = new PerformanceObserver((list) => {
      for (const e of list.getEntries() as unknown as { value: number; hadRecentInput: boolean; sources?: { node?: Node; previousRect: DOMRectReadOnly; currentRect: DOMRectReadOnly }[] }[]) {
        const s = (e.sources ?? [])
          .filter((x) => x.node && x.node.nodeType === 1 && !(x.node as Element).closest('x-minimal-ui'))
          .slice(0, 2)
          .map((x) => `${desc(x.node as Element)} ${Math.round(x.previousRect.x)},${Math.round(x.previousRect.y)}→${Math.round(x.currentRect.x)},${Math.round(x.currentRect.y)}`)
          .join(' | ');
        fx.shifts.push({ v: e.value, input: e.hadRecentInput, src: s, t: Math.round(performance.now() - fx.t0) });
      }
    });
    po.observe({ type: 'layout-shift', buffered: false });
    (fx as typeof fx & { po?: PerformanceObserver }).po = po;
  } catch {
    /* no layout-shift support: the frame checks still run */
  }
  const isBlue = (v: string) => {
    const m = v.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)(?:,\s*([\d.]+))?/);
    if (!m) return false;
    const [r, g, b, a] = [+m[1]!, +m[2]!, +m[3]!, m[4] === undefined ? 1 : +m[4]];
    return a > 0.2 && r < 70 && g > 120 && g < 180 && b > 200;
  };
  const html = document.documentElement;
  const wantChirp = html.getAttribute('data-rx-face') === 'x';
  let n = 0;
  const hovered = new WeakMap<Element, number>();
  const tick = () => {
    const col = document.querySelector('[data-testid="primaryColumn"]');
    const cr = col?.getBoundingClientRect();
    const side = document.querySelector<HTMLElement>('[data-testid="sidebarColumn"]');
    const sr = side?.getBoundingClientRect();
    const sideShown = side && sr && sr.width > 0 && getComputedStyle(side).visibility !== 'hidden' && getComputedStyle(side).display !== 'none' ? Math.round(sr.width) : 0;
    // A sticky page header that exists but has not been marked yet.
    const bar = col?.querySelector(':scope > div > div:first-child');
    // (Creator Studio's pages draw their own bar inside the page: there is no sticky header to mark.)
    const hdr = !!bar && !col?.querySelector('.jetfuel-style-root') && !!bar.querySelector('h2, [role="tablist"], [data-testid="app-bar-back"]') && !document.querySelector('[data-rx-header]');
    // Every third frame: X's blue or X's typeface on text that is on screen.
    let leak = '';
    if (n % 3 === 0 && html.hasAttribute('data-rx')) {
      const seen = new Set<Element>();
      let k = 0;
      for (const rootEl of [document.querySelector('main'), document.getElementById('layers'), document.querySelector('[data-testid="xchatEmbedRoute"]')?.shadowRoot ?? null] as (Element | ShadowRoot | null)[]) {
        if (!rootEl) continue;
        const tw = document.createTreeWalker(rootEl, NodeFilter.SHOW_TEXT);
        let node: Node | null;
        while ((node = tw.nextNode()) && k < 500) {
          const el = node.parentElement;
          if (!el || seen.has(el) || !(node.textContent ?? '').trim()) continue;
          seen.add(el);
          const r = el.getBoundingClientRect();
          if (r.width < 2 || r.height < 2 || r.bottom < 0 || r.top > innerHeight) continue;
          k++;
          const cs = getComputedStyle(el);
          if (cs.visibility === 'hidden' || +cs.opacity < 0.05 || !el.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue;
          if (el.closest('[data-testid="tweetText"] a, [data-testid="UserDescription"] a, [data-testid="videoPlayer"], [aria-label="Color options"]')) continue;
          if (isBlue(cs.color)) leak = leak || `X blue on ${desc(el)}`;
          else if (!wantChirp && /chirp/i.test((cs.fontFamily.split(',')[0] ?? '').trim())) leak = leak || `X's typeface on ${desc(el)}`;
          if (leak) break;
        }
        if (leak) break;
      }
    }
    // Animations and transitions under way in the page.
    const now = performance.now();
    for (const a of document.querySelectorAll('main article:hover')) hovered.set(a, now);
    const names = new Map<string, number>();
    for (const a of document.getAnimations()) {
      const t = (a.effect as KeyframeEffect | null)?.target;
      if (!t || t.closest('x-minimal-ui, [role="tab"], [data-rx-pillbtn], [data-testid="videoPlayer"]')) continue;
      // What the pointer is on, or has just left, is meant to change: only the rest counts.
      const art = t.closest('article');
      if (art && (art.matches(':hover') || now - (hovered.get(art) ?? -1e9) < 500)) continue;
      const nm = (a as CSSAnimation).animationName ?? (a as CSSTransition).transitionProperty ?? '';
      if (!nm || nm === 'rx-dots' || nm === 'rx-settle') continue;
      const where = t.matches('[data-testid="primaryColumn"], main') ? 'the column' : t.closest('article') ? 'posts' : t.closest('#layers') ? 'a popup' : 'page';
      const dur = Math.round(Number((a.effect as KeyframeEffect).getTiming().duration) || 0);
      names.set(`${nm} ${dur}ms on ${where}`, (names.get(`${nm} ${dur}ms on ${where}`) ?? 0) + 1);
    }
    // Backgrounds in the page's top bar and tab bar.
    const nav = col?.querySelector('nav:not(article nav), [role="tablist"]:not(article [role="tablist"])'); // the page's own bar, not a photo strip in a post
    const bgs = nav
      ? [nav, ...nav.querySelectorAll('*')]
          .filter((e) => {
            const c = getComputedStyle(e);
            const r = e.getBoundingClientRect();
            return r.width > 8 && r.height > 8 && c.backgroundColor !== 'rgba(0, 0, 0, 0)' && +c.opacity > 0.05 && c.visibility !== 'hidden' && !/[,/] ?0(\.0\d*)?\)$/.test(c.backgroundColor);
          })
          .map((e) => `${e.tagName.toLowerCase()}${e.getAttribute('data-testid') ? `[${e.getAttribute('data-testid')}]` : ''} ${Math.round(e.getBoundingClientRect().width)}x${Math.round(e.getBoundingClientRect().height)}`)
          .join(', ')
      : '';
    fx.frames.push({
      t: Math.round(performance.now() - fx.t0),
      side: sideShown,
      hdr,
      colX: cr ? Math.round(cr.x * 2) / 2 : -1,
      colW: cr ? Math.round(cr.width) : -1,
      bodyBg: getComputedStyle(document.body).backgroundColor,
      leak,
      anim: [...names].map(([k2, v]) => `${k2}×${v}`).join(', '),
      bgs,
      y: Math.round(scrollY),
    });
    n++;
    if (!fx.stop) requestAnimationFrame(tick);
  };
  tick();
}

function stopRec(opts: { scrolls?: boolean; wide?: boolean }) {
  type Frame = { t: number; side: number; hdr: boolean; colX: number; colW: number; bodyBg: string; leak: string; anim: string; bgs: string; y: number };
  const w = window as unknown as { __fx?: { frames: Frame[]; shifts: { v: number; input: boolean; src: string; t: number }[]; stop: boolean; po?: PerformanceObserver } };
  const fx = w.__fx;
  if (!fx) return ['(the recorder was lost: the page reloaded)'];
  fx.stop = true;
  fx.po?.disconnect();
  const f = fx.frames;
  const bad: string[] = [];
  const count = (pred: (x: Frame) => boolean) => f.filter(pred).length;
  const side = count((x) => x.side > 0);
  if (side) bad.push(`X's sidebar showed for ${side} frame${side === 1 ? '' : 's'}`);
  const hdr = count((x) => x.hdr);
  if (hdr > 1) bad.push(`the page header was unstyled for ${hdr} frames`);
  const leaks = new Map<string, number>();
  for (const x of f) if (x.leak) leaks.set(x.leak, (leaks.get(x.leak) ?? 0) + 1);
  for (const [k, v] of [...leaks].slice(0, 3)) bad.push(`${k} (${v} sample${v === 1 ? '' : 's'})`);
  // The column moving sideways or changing width once it is there.
  const xs = [...new Set(f.filter((x) => x.colX >= 0).map((x) => `${x.colX}/${x.colW}`))];
  if (xs.length > 1 && !opts.wide) bad.push(`the column moved or resized: ${xs.slice(0, 4).join(' → ')}`);
  const bg = [...new Set(f.map((x) => x.bodyBg))];
  if (bg.length > 1) bad.push(`the page background changed: ${bg.join(' → ')}`);
  // A tab-bar background present in some frames but not at the start or end.
  const steady = new Set([...(f[0]?.bgs ?? '').split(', '), ...(f[f.length - 1]?.bgs ?? '').split(', ')]);
  const flash = new Set<string>();
  for (const x of f) for (const b of x.bgs.split(', ')) if (b && !steady.has(b)) flash.add(b);
  for (const b of [...flash].slice(0, 2)) bad.push(`flashes in the tab bar: ${b}`);
  const anims = new Set<string>();
  for (const x of f)
    for (const a of x.anim.split(', ')) {
      const m = a.match(/^(.*)×(\d+)$/);
      if (m && (m[1]!.endsWith('the column') || (+m[2]! >= 4 && m[1]!.endsWith('posts')))) anims.add(m[1]!);
    }
  for (const a of anims) bad.push(`restarts: ${a}`);
  // Layout shifts the browser recorded. Ones in the first 500ms after a press
  // are flagged by the browser as expected; they are listed only when large.
  let sum = 0;
  const srcs = new Map<string, number>();
  for (const s of fx.shifts) {
    if (opts.scrolls) continue;
    if (s.input && s.v < 0.05) continue;
    sum += s.v;
    if (s.src) srcs.set(s.src, (srcs.get(s.src) ?? 0) + s.v);
  }
  if (sum > 0.01) bad.push(`things moved after they were drawn (shift ${sum.toFixed(3)}): ${[...srcs].sort((a, b) => b[1] - a[1]).slice(0, 2).map(([k]) => k).join(' ; ') || 'source not given'}`);
  return bad;
}

// ── Helpers ─────────────────────────────────────────────────────────────────
const results: { group: string; name: string; bad: string[]; shot?: string }[] = [];
const want = (g: string) => !only.length || only.includes(g);
async function settle(ms = 2500) {
  await p.waitForSelector('main article, main [data-testid="cellInnerDiv"], main section, main h2', { timeout: 20000 }).catch(() => {});
  await p.waitForTimeout(ms);
}
async function go(path: string) {
  await p.goto(`https://x.com/${path}`, { waitUntil: 'domcontentloaded', timeout: 45000 });
  await settle(3000);
}
async function press(x: number, y: number) {
  await p.mouse.move(x, y, { steps: 5 });
  await p.waitForTimeout(200);
  await p.mouse.down();
  await p.waitForTimeout(120);
  await p.mouse.up();
}
/** One recorded interaction. `act` does the pressing; false means it could not be done here. */
async function flow(group: string, name: string, act: () => Promise<boolean | void>, opts: { wait?: number; scrolls?: boolean; wide?: boolean; shot?: boolean; after?: () => Promise<string[]> } = {}) {
  if (!want(group)) return;
  try {
    await p.evaluate(startRec);
    await p.evaluate(() => {
      for (const e of document.querySelectorAll('[data-fx-old]')) e.removeAttribute('data-fx-old');
      for (const e of document.querySelectorAll('#layers [role="menu"], #layers [data-testid="HoverCard"], #layers [role="dialog"], [role="listbox"]')) e.setAttribute('data-fx-old', '');
    });
    await p.waitForTimeout(250);
    const did = await act();
    if (did === false) {
      await p.evaluate(() => ((window as unknown as { __fx: { stop: boolean } }).__fx.stop = true)).catch(() => {});
      results.push({ group, name, bad: ['(not possible on this page: skipped)'] });
      console.log(`${group.padEnd(8)} ${name.padEnd(38)} skipped`);
      return;
    }
    await p.waitForTimeout(opts.wait ?? 1800);
    let bad = await p.evaluate(stopRec, { scrolls: !!opts.scrolls, wide: !!opts.wide });
    for (const b of bad) if (b.startsWith('restarts: ')) seenRestarts.add(b);
    // Stock X does these too (see OFF=1): not ours.
    bad = bad.filter((b) => !baseline.has(b));
    if (opts.after) bad.push(...(await opts.after()));
    let shot: string | undefined;
    if (opts.shot || bad.length) {
      shot = `${group}-${name.replace(/[^a-z0-9]+/gi, '-')}.png`;
      await p.screenshot({ path: `${out}/${shot}` });
    }
    results.push({ group, name, bad, shot });
    console.log(`${group.padEnd(8)} ${name.padEnd(38)} ${bad.length ? '✗ ' + bad.length : '✓'}`);
  } catch (e) {
    results.push({ group, name, bad: [`FAILED ${(e as Error).message.split('\n')[0]}`] });
    console.log(`${group.padEnd(8)} ${name.padEnd(38)} FAILED ${(e as Error).message.split('\n')[0]}`);
  }
}
/** What a popup (menu, hover card, dialog) looks like once open: stock leftovers in it. */
async function popupCheck(sel: string, same = false): Promise<string[]> {
  return p.evaluate(([sel, same]) => {
    const el = [...document.querySelectorAll<HTMLElement>(sel)].find((e) => {
      const b = e.getBoundingClientRect();
      if ((!same && e.hasAttribute('data-fx-old')) || b.width < 20 || b.height < 20 || !e.checkVisibility({ opacityProperty: true, visibilityProperty: true })) return false;
      const at = document.elementFromPoint(b.left + b.width / 2, b.top + Math.min(b.height / 2, 40));
      return !!at && (e.contains(at) || at.contains(e));
    });
    if (!el) return [`nothing opened (${sel})`];
    const out: string[] = [];
    const r = el.getBoundingClientRect();
    if (r.left < 0 || r.right > innerWidth + 1 || r.top < 0 || r.bottom > innerHeight + 1) out.push(`the popup runs off the window (${Math.round(r.left)},${Math.round(r.top)} to ${Math.round(r.right)},${Math.round(r.bottom)})`);
    const blue = (v: string) => {
      const m = v.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)(?:,\s*([\d.]+))?/);
      return !!m && (m[4] === undefined || +m[4] > 0.2) && +m[1]! < 70 && +m[2]! > 120 && +m[2]! < 180 && +m[3]! > 200;
    };
    const wantChirp = document.documentElement.getAttribute('data-rx-face') === 'x';
    let n = 0;
    for (const e of el.querySelectorAll<HTMLElement>('*')) {
      if (++n > 1500) break;
      const b = e.getBoundingClientRect();
      if (b.width < 2 || b.height < 2) continue;
      const cs = getComputedStyle(e);
      const own = [...e.childNodes].some((c) => c.nodeType === 3 && c.textContent!.trim());
      const what = `${e.tagName.toLowerCase()}${e.getAttribute('data-testid') ? `[${e.getAttribute('data-testid')}]` : ''} "${(e.textContent ?? '').trim().slice(0, 22)}"`;
      if (own && blue(cs.color)) out.push(`X blue text in the popup: ${what}`);
      if (blue(cs.backgroundColor) && !e.closest('[aria-label="Color options"]')) out.push(`X blue fill in the popup: ${what}`);
      if (own && !wantChirp && /chirp/i.test((cs.fontFamily.split(',')[0] ?? '').trim())) out.push(`X's typeface in the popup: ${what}`);
      if (own && parseFloat(cs.fontSize) >= 17 && parseFloat(cs.fontWeight) >= 700 && !e.closest('h1, h2, [role="heading"]')) out.push(`heavy stock text in the popup (${cs.fontSize}/${cs.fontWeight}): ${what}`);
    }
    return [...new Set(out)].slice(0, 5);
  }, [sel, same] as const);
}
const railBox = (label: string) =>
  p.evaluate((label) => {
    const sr = document.querySelector('x-minimal-ui')?.shadowRoot;
    const a = sr && [...sr.querySelectorAll<HTMLElement>('a, button')].find((e) => (e.textContent ?? '').trim().toLowerCase().startsWith(label));
    const r = a?.getBoundingClientRect();
    return r && r.width > 0 ? { x: r.x + Math.min(20, r.width / 2), y: r.y + r.height / 2 } : null;
  }, label);

// ── Flows ───────────────────────────────────────────────────────────────────
// Rail: every destination, pressed from the one before it.
if (want('nav')) {
  await go('home');
  for (const dest of ['explore', 'notifications', 'chat', 'bookmarks', 'profile', 'home']) {
    await flow('nav', `rail → ${dest}`, async () => {
      const b = await railBox(dest);
      if (!b) return false;
      await press(b.x, b.y);
    }, { wait: 3200, wide: dest === 'chat' || dest === 'bookmarks' }); // chat is a wider page, by design
    await p.waitForTimeout(600);
  }
  // Open a post from the feed, then the browser's back.
  await go('home');
  await flow('nav', 'open a post', async () => {
    const t = p.locator('main article [data-testid="tweetText"]').first();
    const b = await t.boundingBox();
    if (!b) return false;
    await press(b.x + 6, b.y + 6);
  }, { wait: 3200 });
  await flow('nav', 'back to the feed', async () => {
    await p.goBack({ waitUntil: 'domcontentloaded' });
  }, { wait: 3000 });
  await go(PROFILE);
  await flow('nav', 'profile → following list', async () => {
    const a = p.locator(`main a[href$="/following"]`).first();
    const b = await a.boundingBox();
    if (!b) return false;
    await press(b.x + b.width / 2, b.y + b.height / 2);
  }, { wait: 3000 });
  await flow('nav', 'back to the profile', async () => {
    await p.goBack({ waitUntil: 'domcontentloaded' });
  }, { wait: 3000 });
}

// Tabs: every tab of each tabbed page, in order, then back to the first.
if (want('tabs')) {
  for (const [page, path] of [['profile', PROFILE], ['notifications', 'notifications'], ['search', 'search?q=typography&src=typed_query'], ['explore', 'explore'], ['history', 'i/history'], ['following', `${PROFILE}/following`]] as const) {
    await go(path);
    const count = await p.locator('main [role="tab"]').count();
    for (let i = 1; i <= Math.min(count, 6); i++) {
      const idx = i % count; // 1, 2, … then 0 again
      const label = ((await p.locator('main [role="tab"]').nth(idx).textContent().catch(() => '')) ?? '').trim().toLowerCase().slice(0, 18);
      await flow('tabs', `${page}: ${label || `tab ${idx}`}`, async () => {
        await p.evaluate(() => scrollTo(0, 0));
        await p.waitForTimeout(300);
        const b = await p.locator('main [role="tab"]').nth(idx).boundingBox();
        if (!b) return false;
        await press(b.x + b.width / 2, b.y + b.height / 2);
      }, { wait: 2600, after: async () => p.evaluate((idx) => (document.querySelectorAll('main [role="tab"]')[idx]?.getAttribute('aria-selected') === 'true' ? [] : ['the press did not change the tab (check not run)']), idx) });
    }
  }
}

// Things that open over the page.
if (want('menus')) {
  await go('home');
  const firstPost = 'main article';
  await flow('menus', 'post ⋯ menu', async () => {
    const b = await p.locator(`${firstPost} [data-testid="caret"]`).first().boundingBox();
    if (!b) return false;
    await press(b.x + b.width / 2, b.y + b.height / 2);
  }, { wait: 1500, shot: true, after: () => popupCheck('#layers [role="menu"]') });
  await p.keyboard.press('Escape');
  await p.waitForTimeout(600);
  // The verbs live on the line under a post: that line is brought on screen and the post hovered.
  const verb = async (sel: string) => {
    const art = p.locator(firstPost).first();
    await art.locator('[role="group"]').first().evaluate((g) => g.scrollIntoView({ block: 'center' }));
    await p.waitForTimeout(500);
    const g = await art.locator('[role="group"]').first().boundingBox();
    if (!g) return null;
    await p.mouse.move(g.x + 4, g.y + g.height / 2, { steps: 4 });
    await p.waitForTimeout(600);
    const b = await art.locator(`[role="group"] ${sel}`).first().boundingBox();
    return b && b.width >= 4 && b.y > 0 && b.y < 1000 ? b : null;
  };
  for (const [name, sel] of [['repost menu', '[data-testid="retweet"]'], ['share menu', '[aria-label="Share post"]']] as const) {
    await flow('menus', name, async () => {
      const b = await verb(sel);
      if (!b) return false;
      await press(b.x + b.width / 2, b.y + b.height / 2);
    }, { wait: 1500, shot: true, after: () => popupCheck('#layers [role="menu"]') });
    await p.keyboard.press('Escape');
    await p.waitForTimeout(600);
  }
  await flow('menus', 'hover card', async () => {
    await p.evaluate(() => scrollTo(0, 0));
    await p.mouse.move(2, 2);
    await p.waitForTimeout(500);
    const b = await p.locator(`${firstPost} [data-testid="User-Name"] a`).first().boundingBox();
    if (!b) return false;
    await p.mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps: 6 });
  }, { wait: 2600, shot: true, after: () => popupCheck('#layers [data-testid="HoverCard"]') });
  await p.mouse.move(2, 2);
  await p.waitForTimeout(900);
  await flow('menus', 'reply dialog', async () => {
    const b = await verb('[data-testid="reply"]');
    if (!b) return false;
    await press(b.x + b.width / 2, b.y + b.height / 2);
  }, { wait: 2200, shot: true, after: () => popupCheck('#layers [aria-modal="true"][role="dialog"]') });
  await p.keyboard.press('Escape');
  await p.waitForTimeout(900);
  await flow('menus', 'new post sheet', async () => {
    await p.keyboard.press('n');
  }, { wait: 2000, shot: true, after: () => popupCheck('#layers [aria-modal="true"][role="dialog"]') });
  await p.keyboard.press('Escape');
  await p.waitForTimeout(900);
  await flow('menus', 'palette', async () => {
    await p.keyboard.press('Control+k');
  }, { wait: 1200, shot: true });
  await p.keyboard.press('Escape');
  await p.waitForTimeout(500);
  await go('explore');
  await flow('menus', 'search suggestions', async () => {
    const b = await p.locator('main input[data-testid="SearchBox_Search_Input"], main form[role="search"] input').first().boundingBox();
    if (!b) return false;
    await press(b.x + 40, b.y + b.height / 2);
    await p.keyboard.type('typog', { delay: 90 });
  }, { wait: 2500, shot: true, after: () => popupCheck('[role="listbox"]') });
  await p.keyboard.press('Escape');
  await go(STATUS);
  await flow('menus', 'opened post ⋯ menu', async () => {
    const b = await p.locator('main article[data-rx-focal] [data-testid="caret"], main article [data-testid="caret"]').first().boundingBox();
    if (!b) return false;
    await press(b.x + b.width / 2, b.y + b.height / 2);
  }, { wait: 1500, shot: true, after: () => popupCheck('#layers [role="menu"]') });
  await p.keyboard.press('Escape');
  await go(PROFILE);
  await flow('menus', 'profile ⋯ menu', async () => {
    const b = await p.locator('main [data-testid="userActions"]').first().boundingBox();
    if (!b) return false;
    await press(b.x + b.width / 2, b.y + b.height / 2);
  }, { wait: 1500, shot: true, after: () => popupCheck('#layers [role="menu"]') });
  await p.keyboard.press('Escape');
}

// The photo and video viewer: open, next, close.
if (want('viewer') && PHOTOS) {
  await go(PHOTOS);
  await flow('viewer', 'open a photo', async () => {
    const b = await p.locator('main article [data-testid="tweetPhoto"]').first().boundingBox();
    if (!b) return false;
    await press(b.x + b.width / 2, b.y + b.height / 2);
  }, { wait: 2500, shot: true, after: () => popupCheck('#layers [aria-modal="true"]') });
  await flow('viewer', 'next photo', async () => {
    await p.keyboard.press('ArrowRight');
  }, { wait: 1500, shot: true });
  await flow('viewer', 'close the viewer', async () => {
    await p.keyboard.press('Escape');
  }, { wait: 2000 });
  await go(`${STATUS}/video/1`);
  await flow('viewer', 'close the video viewer', async () => {
    await p.keyboard.press('Escape');
  }, { wait: 2500 });
}

// Settings: from section to section.
if (want('settings')) {
  await go('settings/account');
  const links = await p.evaluate(() => [...new Set([...document.querySelectorAll<HTMLAnchorElement>('main a[href^="/settings/"]')].map((a) => a.getAttribute('href')!))].slice(0, 6));
  // (Monetization leaves for another app of X's, Creator Studio, which x–minimal does not style.)
  for (const href of links.filter((h) => !/monetization/.test(h)).slice(1, 6)) {
    if (!(await p.locator(`main a[href="${href}"]`).count())) await go('settings/account');
    await flow('settings', href.replace('/settings/', ''), async () => {
      const link = p.locator(`main a[href="${href}"]`).first();
      if (!(await link.count())) return false;
      const b = await link.boundingBox();
      if (!b) return false;
      await press(b.x + 30, b.y + b.height / 2);
    }, { wait: 2400, shot: true });
  }
}

// Chat: open a conversation, then back to the list, then the requests page.
if (want('chat')) {
  await go('i/chat');
  await p.waitForTimeout(3000);
  await flow('chat', 'open a conversation', async () => {
    const b = await p.locator('[data-testid^="dm-conversation-item"] a').first().boundingBox();
    if (!b) return false;
    await press(b.x + 80, b.y + b.height / 2);
  }, { wait: 3500, wide: true, shot: true });
  await flow('chat', 'hover a message', async () => {
    const b = await p.locator('[data-testid^="message-text"]').first().boundingBox();
    if (!b) return false;
    await p.mouse.move(b.x + 10, b.y + b.height / 2, { steps: 5 });
  }, { wait: 1500, wide: true, shot: true });
  await flow('chat', 'search chats', async () => {
    const b = await p.locator('[data-testid="dm-inbox-panel"] input').first().boundingBox();
    if (!b) return false;
    await press(b.x + 30, b.y + b.height / 2);
    await p.keyboard.type('a', { delay: 80 });
  }, { wait: 2500, wide: true, shot: true });
  await p.keyboard.press('Escape');
  await go('i/chat/requests');
  await flow('chat', 'requests → other', async () => {
    const b = await p.locator('[data-testid="dm-message-requests-other-button"]').first().boundingBox();
    if (!b) return false;
    await press(b.x + b.width / 2, b.y + b.height / 2);
  }, { wait: 2500, wide: true, shot: true });
}

// The composer's own pages: the sheet, drafts and back, the scheduler, the GIF picker.
if (want('compose')) {
  await go('home');
  await flow('compose', 'open the sheet', async () => {
    await p.keyboard.press('n');
  }, { wait: 2000, after: () => popupCheck('#layers [aria-modal="true"][role="dialog"]') });
  for (const [name, sel, check] of [
    ['drafts', '#layers [data-testid="unsentButton"]', '#layers [aria-modal="true"][role="dialog"]'], // the same dialog, redrawn
    ['back from drafts', '#layers [data-testid="app-bar-back"]', '#layers [aria-modal="true"][role="dialog"]'],
    ['who can reply', '#layers button[aria-label$="can reply"]', '#layers [data-testid="HoverCard"]'],
  ] as const) {
    await flow('compose', name, async () => {
      const b = await p.locator(sel).first().boundingBox();
      if (!b) return false;
      await press(b.x + b.width / 2, b.y + b.height / 2);
    }, { wait: 2000, shot: true, after: () => popupCheck(check, name !== 'who can reply') });
    if (name === 'who can reply') await p.keyboard.press('Escape');
    await p.waitForTimeout(500);
  }
  for (const [name, sel] of [['emoji picker', '#layers [aria-label="Add emoji"]'], ['schedule', '#layers [data-testid="scheduleOption"]']] as const) {
    await flow('compose', name, async () => {
      const b = await p.locator(sel).first().boundingBox();
      if (!b) return false;
      await press(b.x + b.width / 2, b.y + b.height / 2);
    }, { wait: 2500, shot: true });
    if (name === 'schedule') await p.locator('#layers [data-testid="app-bar-close"]').first().click({ timeout: 3000 }).catch(() => {});
    else await p.keyboard.press('Escape');
    await p.waitForTimeout(900);
  }
  await p.keyboard.press('Escape');
  await p.waitForTimeout(800);
}

// Creator Studio: into a tool and back, then its tabs and filter chips.
if (want('studio')) {
  await go('i/jf/creators/studio');
  const byText = async (t: string) => {
    const b = await p.locator('.jetfuel-style-root button, .jetfuel-style-root [data-rx-jf^="chip"]').filter({ hasText: new RegExp(`^\\s*${t}`, 'i') }).first().boundingBox().catch(() => null);
    return b;
  };
  await flow('studio', 'hub → inspiration', async () => {
    const b = await byText('inspiration');
    if (!b) return false;
    await press(b.x + 80, b.y + b.height / 2);
  }, { wait: 4500, shot: true });
  for (const t of ['last 7d', 'most replies', 'last 24h']) {
    await flow('studio', `inspiration: ${t}`, async () => {
      const b = await byText(t);
      if (!b) return false;
      await press(b.x + b.width / 2, b.y + b.height / 2);
    }, { wait: 3500, shot: true, after: async () => p.evaluate((t) => ([...document.querySelectorAll('.jetfuel-style-root [data-rx-jf$=" on"]')].some((e) => (e.textContent ?? '').trim().toLowerCase().startsWith(t)) ? [] : [`"${t}" is not shown as the chosen one after pressing it`]), t) });
  }
  await flow('studio', 'back to the hub', async () => {
    const b = await p.locator('.jetfuel-style-root .jf-nav').first().boundingBox();
    if (!b) return false;
    await press(b.x + b.width / 2, b.y + b.height / 2);
  }, { wait: 3500, shot: true });
}

// Scrolling: down through the feed and straight back up.
if (want('scroll')) {
  for (const [page, path] of [['home', 'home'], ['profile', PROFILE], ['post', STATUS]] as const) {
    await go(path);
    await p.mouse.move(720, 500);
    await flow('scroll', `${page}: down`, async () => {
      for (let i = 0; i < 10; i++) {
        await p.mouse.wheel(0, 600);
        await p.waitForTimeout(140);
      }
    }, { wait: 1500, scrolls: true });
    await flow('scroll', `${page}: back up`, async () => {
      for (let i = 0; i < 10; i++) {
        await p.mouse.wheel(0, -700);
        await p.waitForTimeout(140);
      }
    }, { wait: 1500, scrolls: true });
  }
}

await ctx.close();
if (stock) {
  // (Added to what earlier stock runs found: a run of some groups must not forget the others.)
  if (existsSync(baseFile)) for (const b of JSON.parse(readFileSync(baseFile, 'utf8')) as string[]) seenRestarts.add(b);
  writeFileSync(baseFile, JSON.stringify([...seenRestarts].sort(), null, 2));
  console.log(`\nstock X restarts on its own (saved as the baseline):\n  ${[...seenRestarts].sort().join('\n  ') || '(none)'}`);
  process.exit(0);
}
writeFileSync(`${out}/report.json`, JSON.stringify(results, null, 2));
const failed = results.filter((r) => r.bad.length && !r.bad[0]!.startsWith('(not possible'));
console.log(`\n${results.length} interactions, ${failed.length} with findings → ${out}/report.json`);
for (const r of failed) console.log(`\n${r.group} · ${r.name}${r.shot ? `  (${r.shot})` : ''}\n  ${r.bad.join('\n  ')}`);
