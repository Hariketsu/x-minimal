// What the sheets cost per element, without the noise of a live scroll: on a
// loaded page, hide and show <body> so the browser must style every element
// from nothing, twenty times, with x–minimal's sheets on and then switched off in
// the same page (same DOM, same marks). Prints µs of style time per element.
//   X_MINIMAL_E2E=1 bun run build && bun tests/stylebench.ts [page…]     EXP=plain|nogeneric|drop:<re>
import { chromium } from 'playwright';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { PROFILE, STATUS } from './targets';

const root = resolve(import.meta.dir, '..');
const ext = resolve(root, '.output-e2e/chrome-mv3');
const PAGES: Record<string, string> = { home: 'home', status: STATUS, profile: PROFILE, search: 'search?q=typography&src=typed_query', notifications: 'notifications' };
const names = process.argv.slice(2).length ? process.argv.slice(2) : ['status', 'home'];
const exps = (process.env.EXP ?? '').split(',');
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
await cdp.send('Performance.enable');
const styleMs = async () => ((await cdp.send('Performance.getMetrics')).metrics.find((m) => m.name === 'RecalcStyleDuration')?.value ?? 0) * 1000;

async function bench(on: boolean): Promise<{ us: number; n: number; rules: number }> {
  const info = await p.evaluate((on) => {
    let rules = 0;
    for (const st of document.querySelectorAll<HTMLStyleElement>('#x-minimal-sheets style')) {
      if (st.dataset.was === undefined) st.dataset.was = st.media;
      st.media = on ? st.dataset.was : 'not all';
      if (st.media !== 'not all') rules += st.sheet?.cssRules.length ?? 0;
    }
    void getComputedStyle(document.body).color;
    return { n: document.querySelectorAll('*').length, rules };
  }, on);
  const a = await styleMs();
  const N = 20;
  await p.evaluate((N) => {
    const probe = document.querySelector('main') ?? document.body;
    for (let i = 0; i < N; i++) {
      document.body.style.display = 'none';
      void getComputedStyle(probe).color;
      document.body.style.display = '';
      void getComputedStyle(probe).color;
      // every element, not only the probe's ancestors
      void (document.body.lastElementChild && getComputedStyle(document.body.lastElementChild).color);
    }
  }, N);
  const b = await styleMs();
  return { us: ((b - a) * 1000) / N / info.n, n: info.n, rules: info.rules };
}

console.log('page      exp          elements  rules   on µs/el  off µs/el   ours µs/el');
for (const name of names) {
  for (const exp of exps) {
    await p.goto(`https://x.com/${PAGES[name] ?? name}`, { waitUntil: 'domcontentloaded', timeout: 45000 });
    await p.evaluate((exp) => {
      if (exp) localStorage.setItem('rx:exp', exp);
      else localStorage.removeItem('rx:exp');
      const s = JSON.parse(localStorage.getItem('rx:settings') ?? '{}');
      localStorage.setItem('rx:settings', JSON.stringify({ v: 9, ...s, ground: 'auto', enabled: true }));
    }, exp);
    await p.reload({ waitUntil: 'domcontentloaded' });
    await p.waitForSelector('main article, main [data-testid="cellInnerDiv"]', { timeout: 25000 }).catch(() => {});
    await p.waitForTimeout(3000);
    await p.mouse.move(720, 500);
    for (let i = 0; i < 6; i++) {
      await p.mouse.wheel(0, 700);
      await p.waitForTimeout(250);
    }
    await p.waitForTimeout(1500);
    const rs: { on: number; off: number }[] = [];
    let n = 0;
    let rules = 0;
    for (let k = 0; k < 3; k++) {
      const on = await bench(true);
      const off = await bench(false);
      rs.push({ on: on.us, off: off.us });
      n = on.n;
      rules = on.rules;
    }
    await bench(true);
    const med = (xs: number[]) => [...xs].sort((a, b) => a - b)[1]!;
    const on = med(rs.map((r) => r.on));
    const off = med(rs.map((r) => r.off));
    console.log(`${name.padEnd(9)} ${(exp || '(shipping)').slice(0, 12).padEnd(12)} ${String(n).padStart(8)} ${String(rules).padStart(6)} ${on.toFixed(2).padStart(10)} ${off.toFixed(2).padStart(10)} ${(on - off).toFixed(2).padStart(12)}`);
  }
}
await p.evaluate(() => localStorage.removeItem('rx:exp'));
await ctx.close();
