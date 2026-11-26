// Drives the built extension on live (logged-out) x.com pages in Chromium and
// writes screenshots to tests/screenshots. Run: X_MINIMAL_E2E=1 bun run build && bun tests/shots.ts
import { chromium, type Page } from 'playwright';
import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { PROFILE, STATUS } from './targets';

const ext = resolve(import.meta.dir, '../.output-e2e/chrome-mv3');
const out = resolve(import.meta.dir, 'screenshots');
mkdirSync(out, { recursive: true });

const ctx = await chromium.launchPersistentContext('', {
  channel: 'chromium',
  headless: true,
  viewport: { width: 1440, height: 1000 },
  deviceScaleFactor: 2,
  colorScheme: (process.env.SCHEME as 'dark' | 'light') ?? 'dark',
  userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36',
  args: [`--disable-extensions-except=${ext}`, `--load-extension=${ext}`, '--disable-blink-features=AutomationControlled'],
});

async function settle(p: Page) {
  await p.waitForSelector('main article', { timeout: 30000 }).catch(() => {});
  await p.waitForTimeout(3500);
}

async function report(p: Page, name: string) {
  const r = await p.evaluate(() => ({
    rx: document.documentElement.hasAttribute('data-rx'),
    route: document.documentElement.dataset.rxRoute,
    theme: document.documentElement.dataset.theme,
    fonts: getComputedStyle(document.body).fontFamily.slice(0, 60),
    focal: document.querySelectorAll('[data-rx-focal]').length,
    op: document.querySelectorAll('[data-rx-op]').length,
    hidden: document.querySelectorAll('[data-rx-hide]').length,
    aside: document.querySelectorAll('[data-rx-aside]').length,
    bodyFont: getComputedStyle(document.querySelector('article [dir="auto"]') ?? document.body).fontFamily.slice(0, 40),
  }));
  console.log(name, JSON.stringify(r));
}

const p = ctx.pages()[0] ?? (await ctx.newPage());
p.on('pageerror', (e) => console.log('pageerror', e.message));

for (const [name, path] of [
  ['profile', PROFILE],
  ['status', STATUS],
] as const) {
  await p.goto(`https://x.com/${path}`, { waitUntil: 'domcontentloaded' });
  await settle(p);
  await report(p, name);
  await p.screenshot({ path: `${out}/${name}-auto.png` });
  await p.evaluate(() => scrollTo(0, 980));
  await p.waitForTimeout(1500);
  await p.mouse.move(800, 500);
  await p.waitForTimeout(500);
  await p.screenshot({ path: `${out}/${name}-auto-2.png` });
  const head = p.locator('main article .x-middot-group').nth(1);
  if (await head.count()) await head.screenshot({ path: `${out}/${name}-header-zoom.png` }).catch(() => {});
}

// Paper, set the way the palette would.
await p.evaluate(() => {
  const s = JSON.parse(localStorage.getItem('rx:settings') ?? '{}');
  localStorage.setItem('rx:settings', JSON.stringify({ ...s, ground: 'paper' }));
});
await p.reload({ waitUntil: 'domcontentloaded' });
await settle(p);
await report(p, 'status-paper');
await p.screenshot({ path: `${out}/status-paper.png` });

await p.goto(`https://x.com/${PROFILE}`, { waitUntil: 'domcontentloaded' });
await settle(p);
await p.screenshot({ path: `${out}/profile-paper.png` });
await p.mouse.move(700, 760);
await p.waitForTimeout(600);
await p.screenshot({ path: `${out}/profile-paper-hover.png` });

await p.evaluate(() => {
  const s = JSON.parse(localStorage.getItem('rx:settings') ?? '{}');
  localStorage.setItem('rx:settings', JSON.stringify({ ...s, banner: 'off' }));
});
await p.reload({ waitUntil: 'domcontentloaded' });
await settle(p);
await p.screenshot({ path: `${out}/profile-paper-nobanner.png` });
await p.evaluate(() => {
  const s = JSON.parse(localStorage.getItem('rx:settings') ?? '{}');
  localStorage.setItem('rx:settings', JSON.stringify({ ...s, banner: 'slim' }));
});
await p.keyboard.press('Control+k');
await p.waitForTimeout(400);
await p.screenshot({ path: `${out}/palette.png` });
await p.keyboard.press('Escape');

// x–minimal off, for the before/after.
await p.evaluate(() => {
  const s = JSON.parse(localStorage.getItem('rx:settings') ?? '{}');
  localStorage.setItem('rx:settings', JSON.stringify({ ...s, enabled: false, ground: 'auto' }));
});
await p.goto(`https://x.com/${STATUS}`, { waitUntil: 'domcontentloaded' });
await settle(p);
await p.screenshot({ path: `${out}/status-off.png` });

await ctx.close();
