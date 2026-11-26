// What x–minimal costs: the same scripted scroll on the same pages with the
// extension off and on, and the renderer's own accounting for each (style recalc,
// layout, script, total main-thread time), plus dropped frames and long tasks.
// The number that matters is the last column: on ÷ off. Read-only.
//
//   X_MINIMAL_E2E=1 bun run build && bun tests/perf.ts            # home, status, profile, search
//   bun tests/perf.ts home                                      # one page
//   ROUNDS=3 bun tests/perf.ts
import { chromium, type CDPSession, type Page } from 'playwright';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { PROFILE, STATUS } from './targets';

const root = resolve(import.meta.dir, '..');
const ext = resolve(root, '.output-e2e/chrome-mv3');
const ROUNDS = Number(process.env.ROUNDS ?? 2);
const STEPS = Number(process.env.STEPS ?? 40);

const PAGES: Record<string, string> = {
  home: 'home',
  status: STATUS,
  profile: PROFILE,
  search: 'search?q=typography&src=typed_query',
  notifications: 'notifications',
};
const only = process.argv.slice(2);
const names = only.length ? only : ['home', 'status', 'profile', 'search'];

mkdirSync(resolve(root, '.auth/profile'), { recursive: true });
const ctx = await chromium.launchPersistentContext(resolve(root, '.auth/profile'), {
  channel: 'chromium',
  headless: true,
  viewport: { width: 1440, height: 1000 },
  colorScheme: 'dark',
  userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36',
  args: [`--disable-extensions-except=${ext}`, `--load-extension=${ext}`, '--disable-blink-features=AutomationControlled'],
});
const cookieFile = resolve(root, '.auth/cookies.json');
if (existsSync(cookieFile)) {
  const c = JSON.parse(readFileSync(cookieFile, 'utf8')) as Record<string, string>;
  await ctx.addCookies(Object.entries(c).map(([name, value]) => ({ name, value, domain: '.x.com', path: '/', secure: true, httpOnly: name === 'auth_token', sameSite: (name === 'auth_token' ? 'None' : 'Lax') as 'None' | 'Lax' })));
}
const p = ctx.pages()[0] ?? (await ctx.newPage());
const cdp: CDPSession = await ctx.newCDPSession(p);
await cdp.send('Performance.enable');

type M = Record<string, number>;
async function metrics(): Promise<M> {
  const { metrics } = await cdp.send('Performance.getMetrics');
  return Object.fromEntries(metrics.map((m) => [m.name, m.value]));
}

async function setEnabled(page: Page, on: boolean) {
  await page.evaluate((exp) => (exp ? localStorage.setItem('rx:exp', exp) : localStorage.removeItem('rx:exp')), process.env.EXP ?? '');
  await page.evaluate((on) => {
    const s = JSON.parse(localStorage.getItem('rx:settings') ?? '{}');
    localStorage.setItem('rx:test', '1');
    localStorage.setItem('rx:settings', JSON.stringify({ v: 10, ...s, ground: 'auto', enabled: on }));
  }, on);
}

type Run = { posts: number; style: number; layout: number; script: number; task: number; styles: number; layouts: number; slow: number; worst: number; long: number; nodes: number };

async function run(path: string, on: boolean): Promise<Run> {
  await p.goto(`https://x.com/${path}`, { waitUntil: 'domcontentloaded', timeout: 45000 });
  await setEnabled(p, on);
  await p.reload({ waitUntil: 'domcontentloaded' });
  await p.waitForSelector('main article, main [data-testid="cellInnerDiv"]', { timeout: 25000 }).catch(() => {});
  await p.waitForTimeout(3500);
  const isOn = await p.evaluate(() => document.documentElement.hasAttribute('data-rx'));
  if (isOn !== on) console.log(`  (warning: wanted x–minimal ${on ? 'on' : 'off'}, page says ${isOn ? 'on' : 'off'})`);
  // Frame and long-task bookkeeping, in the page.
  await p.evaluate(() => {
    const w = window as unknown as { __f: number[]; __l: number; __stop: boolean };
    w.__f = [];
    w.__l = 0;
    w.__stop = false;
    let last = performance.now();
    const tick = (t: number) => {
      w.__f.push(t - last);
      last = t;
      if (!w.__stop) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
    // How many posts the scroll passes: x–minimal makes posts shorter, so the
    // same distance holds more of them, and the cost per post is the fair figure.
    const ids = new Set<string>();
    (window as unknown as { __ids: Set<string> }).__ids = ids;
    const grab = () => {
      for (const t of document.querySelectorAll('main article a[href*="/status/"] time')) ids.add(t.closest('a')!.getAttribute('href')!);
      if (!w.__stop) setTimeout(grab, 150);
    };
    grab();
    new PerformanceObserver((list) => (w.__l += list.getEntries().reduce((a, e) => a + e.duration, 0))).observe({ entryTypes: ['longtask'] });
  });
  const a = await metrics();
  await p.mouse.move(720, 500);
  for (let i = 0; i < STEPS; i++) {
    await p.mouse.wheel(0, 700);
    await p.waitForTimeout(110);
  }
  await p.waitForTimeout(600);
  const b = await metrics();
  const f = await p.evaluate(() => {
    const w = window as unknown as { __f: number[]; __l: number; __stop: boolean };
    w.__stop = true;
    return { frames: w.__f, long: w.__l, nodes: document.querySelectorAll('*').length, posts: (window as unknown as { __ids: Set<string> }).__ids.size };
  });
  const d = (k: string) => ((b[k] ?? 0) - (a[k] ?? 0)) * 1000;
  return {
    posts: f.posts,
    style: d('RecalcStyleDuration'),
    layout: d('LayoutDuration'),
    script: d('ScriptDuration'),
    task: d('TaskDuration'),
    styles: (b.RecalcStyleCount ?? 0) - (a.RecalcStyleCount ?? 0),
    layouts: (b.LayoutCount ?? 0) - (a.LayoutCount ?? 0),
    slow: f.frames.filter((x) => x > 34).length,
    worst: Math.max(0, ...f.frames),
    long: f.long,
    nodes: f.nodes,
  };
}

const med = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor((xs.length - 1) / 2)]!;
const out: Record<string, { off: Run; on: Run }> = {};
console.log(`scroll of ${STEPS} steps, median of ${ROUNDS} rounds; times in ms of main thread\n`);
console.log('page          mode  style  layout  script   task  recalcs  slow-frames  worst  longtask  posts');
for (const name of names) {
  const path = PAGES[name];
  if (!path) continue;
  const runs: { off: Run[]; on: Run[] } = { off: [], on: [] };
  for (let r = 0; r < ROUNDS; r++) {
    runs.off.push(await run(path, false));
    runs.on.push(await run(path, true));
  }
  const pick = (rs: Run[]): Run => Object.fromEntries((Object.keys(rs[0]!) as (keyof Run)[]).map((k) => [k, med(rs.map((x) => x[k]))])) as Run;
  const off = pick(runs.off);
  const on = pick(runs.on);
  out[name] = { off, on };
  for (const [mode, r] of [['off', off], ['on', on]] as const)
    console.log(`${name.padEnd(13)} ${mode.padEnd(4)} ${r.style.toFixed(0).padStart(6)} ${r.layout.toFixed(0).padStart(7)} ${r.script.toFixed(0).padStart(7)} ${r.task.toFixed(0).padStart(6)} ${String(r.styles).padStart(8)} ${String(r.slow).padStart(12)} ${r.worst.toFixed(0).padStart(6)} ${r.long.toFixed(0).padStart(9)} ${String(r.posts).padStart(6)}`);
  console.log(`${''.padEnd(13)} on÷off  style ×${(on.style / off.style).toFixed(2)}  layout ×${(on.layout / off.layout).toFixed(2)}  script ×${(on.script / off.script).toFixed(2)}  task ×${(on.task / off.task).toFixed(2)}   per post: task ×${(on.task / on.posts / (off.task / off.posts)).toFixed(2)}  style ×${(on.style / on.posts / (off.style / off.posts)).toFixed(2)}\n`);
}
// Leave the profile with x–minimal on.
await setEnabled(p, true);
await ctx.close();
mkdirSync(resolve(root, 'tests/audit'), { recursive: true });
writeFileSync(resolve(root, 'tests/audit/perf.json'), JSON.stringify(out, null, 2));
