// First run: a brand-new browser profile with the extension, signed in, opening x.com once.
import { chromium } from 'playwright';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
const root = resolve(import.meta.dir, '..');
const ext = resolve(root, process.env.EXT_DIR ?? '.output-e2e/chrome-mv3'); // EXT_DIR=.output/chrome-mv3 tests the release build
const ctx = await chromium.launchPersistentContext('', {
  channel: 'chromium', headless: true, viewport: { width: 1440, height: 1000 }, colorScheme: 'light',
  userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36',
  args: ['--disable-blink-features=AutomationControlled', `--disable-extensions-except=${ext}`, `--load-extension=${ext}`],
});
const c = JSON.parse(readFileSync(`${root}/.auth/cookies.json`, 'utf8')) as Record<string, string>;
await ctx.addCookies(Object.entries(c).map(([name, value]) => ({ name, value, domain: '.x.com', path: '/', secure: true, httpOnly: name === 'auth_token', sameSite: (name === 'auth_token' ? 'None' : 'Lax') as 'None' | 'Lax' })));
const p = ctx.pages()[0] ?? (await ctx.newPage());
let navs = 0;
p.on('framenavigated', (f) => { if (f === p.mainFrame()) navs++; });
// STALE=1: the page still holds a copy of the settings from an earlier install that was switched off.
if (process.env.STALE) await ctx.addInitScript(() => { if (!sessionStorage.getItem('stale')) { sessionStorage.setItem('stale', '1'); localStorage.setItem('rx:settings', JSON.stringify({ v: 10, enabled: false })); } });
await p.goto('https://x.com/home', { waitUntil: 'domcontentloaded' });
for (const t of [1500, 3000, 6000, 10000]) {
  await p.waitForTimeout(t === 1500 ? 1500 : t - (t === 3000 ? 1500 : t === 6000 ? 3000 : 6000));
  const s = await p.evaluate(() => ({
    rx: document.documentElement.hasAttribute('data-rx'), theme: document.documentElement.getAttribute('data-theme'), route: document.documentElement.getAttribute('data-rx-route'),
    ui: !!document.querySelector('x-minimal-ui'), sidebar: Math.round(document.querySelector('[data-testid="sidebarColumn"]')?.getBoundingClientRect().width ?? -1),
    font: getComputedStyle(document.querySelector('[data-testid="tweetText"]') ?? document.body).fontFamily.slice(0, 20), bg: getComputedStyle(document.body).backgroundColor,
    night: document.cookie.match(/night_mode=(\d)/)?.[1] ?? null,
    bodyInline: document.body.getAttribute('style')?.slice(0, 60), htmlInline: document.documentElement.getAttribute('style')?.slice(0, 90), tok: getComputedStyle(document.documentElement).getPropertyValue('--rx-bg'), ink: getComputedStyle(document.documentElement).getPropertyValue('--rx-ink'), ss: sessionStorage.getItem('rx:ground'), cookies: document.cookie.split('; ').map((c) => c.split('=')[0]).join(','),
  })).catch((e) => String(e).slice(0, 80));
  console.log(t, navs, JSON.stringify(s));
}
await p.screenshot({ path: process.argv[2] ?? '/tmp/fresh.png' });
await ctx.close();
