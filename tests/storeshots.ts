// Captures for the store art (scripts/storeart.ts): the built test copy, signed
// in, at 1440×900 and 2x, plus boxes.json with where each part sits (CSS px),
// so the cards can crop and zoom into real pixels instead of shrinking pages.
//
// x–minimal sets X in the system's own sans (San Francisco on a Mac). Linux has
// no such face, so the capture browser gets a private fontconfig that answers
// system-ui (which Chromium resolves through the desktop's default, Noto Sans)
// with Inter (scripts/fonts, OFL), the nearest open match.
//
// DSF=3 makes a 3x set (name@3x.png) for the parts the art shows at one and
// a half times their size; scripts/storeart.ts lays out at 2x and reduces once.
//
//   X_MINIMAL_E2E=1 bun run build && bun tests/storeshots.ts && DSF=3 bun tests/storeshots.ts   → tests/store/
import { chromium, type Page } from 'playwright';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

const root = resolve(import.meta.dir, '..');
const ext = resolve(root, '.output-e2e/chrome-mv3');
const DSF = Number(process.env.DSF ?? 2);
const suffix = DSF === 2 ? '' : `@${DSF}x`;
const out = resolve(root, 'tests/store');
const fc = resolve(out, 'fontconfig');
mkdirSync(`${fc}/cache`, { recursive: true });
writeFileSync(
  `${fc}/fonts.conf`,
  `<?xml version="1.0"?><!DOCTYPE fontconfig SYSTEM "fonts.dtd"><fontconfig>
  <include ignore_missing="yes">/etc/fonts/fonts.conf</include>
  <dir>${resolve(root, 'scripts/fonts')}</dir>
  <cachedir>${fc}/cache</cachedir>
  <alias binding="strong"><family>system-ui</family><prefer><family>Inter</family></prefer></alias>
  <match target="pattern"><test name="family"><string>Noto Sans</string></test><edit name="family" mode="prepend" binding="strong"><string>Inter</string></edit></match>
</fontconfig>`,
);

const ctx = await chromium.launchPersistentContext('', {
  channel: 'chromium',
  headless: true,
  viewport: { width: 1440, height: 900 },
  deviceScaleFactor: DSF,
  colorScheme: 'dark',
  userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Safari/537.36',
  args: ['--disable-blink-features=AutomationControlled', `--disable-extensions-except=${ext}`, `--load-extension=${ext}`],
  env: { ...process.env, FONTCONFIG_FILE: `${fc}/fonts.conf` },
});
const c = JSON.parse(readFileSync(`${root}/.auth/cookies.json`, 'utf8')) as Record<string, string>;
await ctx.addCookies(Object.entries(c).map(([name, value]) => ({ name, value, domain: '.x.com', path: '/', secure: true, httpOnly: name === 'auth_token', sameSite: (name === 'auth_token' ? 'None' : 'Lax') as 'None' | 'Lax' })));
const p: Page = ctx.pages()[0] ?? (await ctx.newPage());
// Most people who see the store page are on a Mac, and the art draws ⌘ K keys: the page is told it runs on a Mac,
// so the rail and the palette show ⌘k rather than this machine's ctrl k.
await (await ctx.newCDPSession(p)).send('Emulation.setUserAgentOverride', {
  userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Safari/537.36',
  platform: 'MacIntel',
});

// The pages shown are a public institution's, never a person's or the signed-in account's.
const WHO = process.env.SHOT_PROFILE ?? 'NASA';
type Box = { x: number; y: number; width: number; height: number };
const boxes: Record<string, Record<string, Box | null>> = {};

async function hideTheAccount() {
  // Stock X shows the signed-in account at the foot of its sidebar, its handle
  // in X's "you aren't verified yet" pitch, who it follows ("followed by …"),
  // local trends, and real people in "You might like": none of it is ours to publish.
  await p.addStyleTag({ content: '[data-testid="SideNav_AccountSwitcher_Button"]{visibility:hidden!important}' });
  await p.evaluate(() => {
    const col = document.querySelector('[data-testid="primaryColumn"]');
    for (const el of col?.querySelectorAll('*') ?? []) {
      if (!/verified yet/.test(el.textContent ?? '') || [...el.children].some((c) => /verified yet/.test(c.textContent ?? ''))) continue;
      let box: Element = el;
      while (box.parentElement && !box.parentElement.querySelector('[data-testid="UserName"], [role="tablist"]')) box = box.parentElement;
      (box as HTMLElement).style.display = 'none';
    }
    for (const a of document.querySelectorAll<HTMLElement>('a[href*="followers_you_follow"]')) (a.parentElement ?? a).style.display = 'none';
    const trends = document.querySelector('[aria-label="Timeline: Trending now"]')?.closest('section')?.parentElement as HTMLElement | null;
    if (trends) trends.style.display = 'none';
    for (const h of document.querySelectorAll<HTMLElement>('[data-testid="sidebarColumn"] h2, [data-testid="sidebarColumn"] [role="heading"]')) {
      if (!/you might like|who to follow/i.test(h.textContent ?? '')) continue;
      let box: HTMLElement | null = h;
      while (box && box.parentElement && getComputedStyle(box).borderTopWidth === '0px') box = box.parentElement;
      if (box) box.style.display = 'none';
    }
  });
}

async function measure(): Promise<Record<string, Box | null>> {
  return p.evaluate(() => {
    const r = (el: Element | null | undefined) => {
      if (!el) return null;
      const b = el.getBoundingClientRect();
      return b.width && b.height ? { x: Math.round(b.x), y: Math.round(b.y), width: Math.round(b.width), height: Math.round(b.height) } : null;
    };
    const ui = document.querySelector('x-minimal-ui')?.shadowRoot;
    const pal = ui?.querySelector('.pal');
    const focal = document.querySelector('article[data-rx-focal]');
    return {
      column: r(document.querySelector('[data-testid="primaryColumn"]')),
      article: r(document.querySelector('main article')),
      header: r(document.querySelector('[data-testid="UserName"]')?.closest('[data-testid="primaryColumn"] > div > div > div')),
      name: r(document.querySelector('[data-testid="UserName"]')),
      tabs: r(document.querySelector('[data-testid="primaryColumn"] [role="tablist"]')),
      focal: r(focal),
      actions: r(focal?.querySelector('[role="group"]')),
      group: r(document.querySelector('main article [role="group"]')),
      icon0: r(document.querySelector('main article [role="group"] svg')),
      // The first count's glyph box: its baseline is bottom − 0.2421875 × font size (Inter's descent).
      count0: (() => {
        const n = document.querySelector('main article [role="group"] [data-testid="app-text-transition-container"]');
        if (!n) return null;
        const range = document.createRange();
        range.selectNodeContents(n);
        return r(range as unknown as Element);
      })(),
      date: r(document.querySelector('main article a[href*="/status/"] time')?.closest('div')),
      rail: r(ui?.querySelector('.rail')),
      nav: r(document.querySelector('header[role="banner"] nav[role="navigation"]')),
      text: r(document.querySelector('main article [data-testid="tweetText"]')),
      theme: r(
        [...(pal?.querySelectorAll<HTMLElement>('*') ?? [])]
          .filter((e) => /^theme/.test(e.textContent?.trim() ?? '') && e.getBoundingClientRect().width > 400 && e.getBoundingClientRect().height > 30)
          .sort((a, b) => a.getBoundingClientRect().height - b.getBoundingClientRect().height)[0],
      ),
      pal: pal && !(pal as HTMLElement).hidden ? r(pal) : null,
    };
  });
}

async function shot(name: string, path: string, set: Record<string, unknown>, after?: () => Promise<void>) {
  // X draws light or dark from its own night_mode cookie (0 light, 2 dark).
  await ctx.addCookies([{ name: 'night_mode', value: set.ground === 'paper' ? '0' : '2', domain: '.x.com', path: '/', secure: true, sameSite: 'Lax' }]);
  await p.goto('https://x.com/' + path, { waitUntil: 'domcontentloaded' });
  await p.evaluate((s) => {
    localStorage.setItem('rx:settings', JSON.stringify({ v: 10, enabled: true, ...s }));
    localStorage.setItem('rx:test', '1');
  }, set);
  await p.goto('https://x.com/' + path, { waitUntil: 'domcontentloaded' });
  await p.waitForSelector('main article', { timeout: 30000 }).catch(() => {});
  await p.waitForTimeout(6000);
  await p.waitForSelector('main article', { timeout: 30000 }).catch(() => {});
  await p.evaluate(() => document.fonts.ready);
  await p.waitForTimeout(2500);
  await hideTheAccount();
  await p.mouse.move(1439, 899); // no hover state anywhere
  await p.waitForTimeout(300);
  await after?.();
  boxes[name] = await measure();
  await p.screenshot({ path: `${out}/${name}${suffix}.png` });
  console.log(name, await p.evaluate(() => [document.documentElement.hasAttribute('data-rx') ? 'on' : 'off', document.documentElement.dataset.theme].join(' ')));
}

const openUi = (act: string) => p.evaluate((a) => (document.querySelector('x-minimal-ui') as HTMLElement).shadowRoot!.querySelector<HTMLElement>(`[data-act="${a}"]`)!.click(), act);

await shot('profile-dark', WHO, { ground: 'ink' });
const status = await p.evaluate(() => document.querySelector('main article a[href*="/status/"] time')?.closest('a')?.getAttribute('href')?.replace(/^\//, '') ?? '');
await shot('profile-stock', WHO, { ground: 'ink', enabled: false });
if (status) {
  await shot('post-dark', status, { ground: 'ink' });
  await shot('post-light', status, { ground: 'paper' });
  await shot('post-stock', status, { ground: 'ink', enabled: false });
}
await shot('profile-light', WHO, { ground: 'paper' });
await shot('tune-dark', WHO, { ground: 'ink' }, async () => {
  await openUi('tune');
  await p.waitForTimeout(700);
});
await shot('palette-dark', WHO, { ground: 'ink' }, async () => {
  await p.keyboard.press('Control+k');
  await p.waitForTimeout(400);
  await p.keyboard.type('nasa', { delay: 60 });
  await p.waitForTimeout(2500); // people come back from X's own search
});
writeFileSync(`${out}/boxes${suffix}.json`, JSON.stringify(boxes, null, 2));
await ctx.close();
