// Where the time goes while scrolling one page with x–minimal on: a CPU profile
// of the scripted scroll, summed by function (self time), showing the
// extension's own functions and the renderer's style/layout buckets.
//   X_MINIMAL_E2E=1 bun run build && bun tests/prof.ts <path>
import { chromium } from 'playwright';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { PROFILE } from './targets';

const root = resolve(import.meta.dir, '..');
const ext = resolve(root, '.output-e2e/chrome-mv3');
const path = process.argv[2] ?? PROFILE;
const ctx = await chromium.launchPersistentContext(resolve(root, '.auth/profile'), {
  channel: 'chromium', headless: true, viewport: { width: 1440, height: 1000 }, colorScheme: 'dark',
  userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36',
  args: [`--disable-extensions-except=${ext}`, `--load-extension=${ext}`, '--disable-blink-features=AutomationControlled'],
});
const cf = resolve(root, '.auth/cookies.json');
if (existsSync(cf)) {
  const c = JSON.parse(readFileSync(cf, 'utf8')) as Record<string, string>;
  await ctx.addCookies(Object.entries(c).map(([name, value]) => ({ name, value, domain: '.x.com', path: '/', secure: true, httpOnly: name === 'auth_token', sameSite: (name === 'auth_token' ? 'None' : 'Lax') as 'None' | 'Lax' })));
}
const p = ctx.pages()[0] ?? (await ctx.newPage());
const cdp = await ctx.newCDPSession(p);
await p.goto(`https://x.com/${path}`, { waitUntil: 'domcontentloaded', timeout: 45000 });
await p.evaluate(() => (localStorage.setItem('rx:test', '1'), localStorage.setItem.bind(localStorage))('rx:settings', JSON.stringify({ v: 10, enabled: true, ground: 'auto' })));
await p.reload({ waitUntil: 'domcontentloaded' });
await p.waitForSelector('main article', { timeout: 25000 }).catch(() => {});
await p.waitForTimeout(3500);
await cdp.send('Profiler.enable');
await cdp.send('Profiler.setSamplingInterval', { interval: 200 });
await cdp.send('Profiler.start');
for (let i = 0; i < 40; i++) {
  await p.mouse.wheel(0, 700);
  await p.waitForTimeout(160);
}
const { profile } = await cdp.send('Profiler.stop');
await ctx.close();
const dt = profile.timeDeltas ?? [];
const self = new Map<number, number>();
(profile.samples ?? []).forEach((id, i) => self.set(id, (self.get(id) ?? 0) + (dt[i] ?? 0)));
const by = new Map<string, number>();
let ours = 0;
for (const n of profile.nodes) {
  const t = (self.get(n.id) ?? 0) / 1000;
  if (!t) continue;
  const f = n.callFrame;
  const mine = f.url.startsWith('chrome-extension://');
  if (mine) ours += t;
  const key = `${mine ? 'RX ' : '   '}${f.functionName || '(anonymous)'} ${f.url.split('/').pop()?.slice(0, 30) ?? ''}:${f.lineNumber}`;
  by.set(key, (by.get(key) ?? 0) + t);
}
// Native calls (getBoundingClientRect, scrollY, querySelectorAll) carry the
// forced style and layout they trigger: charge them to whoever called them.
const parent = new Map<number, (typeof profile.nodes)[number]>();
for (const n of profile.nodes) for (const c of n.children ?? []) parent.set(c, n);
const forced = new Map<string, number>();
for (const n of profile.nodes) {
  const t = (self.get(n.id) ?? 0) / 1000;
  if (!t || n.callFrame.url || !/getBoundingClientRect|pageYOffset|scrollY|querySelector|offset|client|getComputedStyle|scrollTop|matches|closest/.test(n.callFrame.functionName)) continue;
  let a = parent.get(n.id);
  while (a && !a.callFrame.url) a = parent.get(a.id);
  const f = a?.callFrame;
  const key = `${f?.url.startsWith('chrome-extension://') ? 'RX ' : '   '}${n.callFrame.functionName} ← ${f?.functionName || '(anonymous)'} ${f?.url.split('/').pop()?.slice(0, 26) ?? '?'}:${f?.lineNumber}`;
  forced.set(key, (forced.get(key) ?? 0) + t);
}
console.log('— native reads by caller —');
for (const [k, v] of [...forced].sort((x, y) => y[1] - x[1]).slice(0, 14)) console.log(`${v.toFixed(1).padStart(8)} ms  ${k}`);
console.log(`extension self time: ${ours.toFixed(0)} ms`);
for (const [k, v] of [...by].filter(([k]) => k.startsWith('RX')).sort((a, b) => b[1] - a[1]).slice(0, 25)) console.log(`${v.toFixed(1).padStart(8)} ms  ${k}`);
console.log('— everything —');
for (const [k, v] of [...by].sort((a, b) => b[1] - a[1]).slice(0, 12)) console.log(`${v.toFixed(1).padStart(8)} ms  ${k}`);
