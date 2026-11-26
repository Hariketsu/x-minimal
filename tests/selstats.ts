// Which selectors cost the most: a Chrome trace with selector statistics while
// the page scrolls, summed per selector. Run after a build:
//   bun tests/selstats.ts [path] [top N]
import { chromium } from 'playwright';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

const root = resolve(import.meta.dir, '..');
const ext = resolve(root, '.output-e2e/chrome-mv3');
const path = process.argv[2] ?? 'home';
const top = Number(process.argv[3] ?? 45);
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
await p.goto(`https://x.com/${path}`, { waitUntil: 'domcontentloaded' });
await p.evaluate(([on, exp]) => {
  if (exp) localStorage.setItem('rx:exp', exp);
  else localStorage.removeItem('rx:exp');
  const s = JSON.parse(localStorage.getItem('rx:settings') ?? '{}');
  localStorage.setItem('rx:settings', JSON.stringify({ v: 9, ...s, ground: 'auto', enabled: on }));
}, [process.env.EXT !== 'off', process.env.EXP ?? ''] as const);
await p.reload({ waitUntil: 'domcontentloaded' });
await p.waitForSelector('main article', { timeout: 25000 }).catch(() => {});
await p.waitForTimeout(3500);
const cdp = await ctx.newCDPSession(p);
const events: { name: string; dur?: number; ph?: string; args?: { elementCount?: number; beginData?: unknown; selector_stats?: { selector_timings?: { selector: string; 'elapsed (us)': number; match_attempts: number; match_count: number; fast_reject_count: number }[] } } }[] = [];
cdp.on('Tracing.dataCollected', (d) => events.push(...(d.value as typeof events)));
const done = new Promise<void>((r) => cdp.on('Tracing.tracingComplete', () => r()));
await cdp.send('Tracing.start', { traceConfig: { includedCategories: ['disabled-by-default-blink.debug', 'devtools.timeline', 'disabled-by-default-devtools.timeline', ...(process.env.INV ? ['disabled-by-default-devtools.timeline.invalidationTracking'] : [])] } });
await p.mouse.move(720, 500);
for (let i = 0; i < 30; i++) {
  await p.mouse.wheel(0, 700);
  await p.waitForTimeout(110);
}
await cdp.send('Tracing.end');
await done;
await ctx.close();
const sum = new Map<string, { us: number; attempts: number; matches: number; rejects: number }>();
for (const e of events) {
  if (e.name !== 'SelectorStats') continue;
  for (const t of e.args?.selector_stats?.selector_timings ?? []) {
    const s = sum.get(t.selector) ?? { us: 0, attempts: 0, matches: 0, rejects: 0 };
    s.us += t['elapsed (us)'];
    s.attempts += t.match_attempts;
    s.matches += t.match_count;
    s.rejects += t.fast_reject_count;
    sum.set(t.selector, s);
  }
}
const ult = events.filter((e) => e.name === 'UpdateLayoutTree' && e.args?.elementCount !== undefined);
console.log(`style recalcs ${ult.length}, elements restyled ${ult.reduce((a, e) => a + (e.args?.elementCount ?? 0), 0)}, time ${(ult.reduce((a, e) => a + (e.dur ?? 0), 0) / 1000).toFixed(0)} ms`);
if (process.env.INV) {
  const why = new Map<string, number>();
  for (const e of events as unknown as { name: string; args?: { data?: Record<string, unknown> } }[]) {
    if (e.name !== 'ScheduleStyleInvalidationTracking' && e.name !== 'StyleRecalcInvalidationTracking' && e.name !== 'StyleInvalidatorInvalidationTracking') continue;
    const d = e.args?.data ?? {};
    const k = `${e.name.replace('InvalidationTracking', '')} | ${d.reason ?? ''} ${d.invalidatedSelectorId ?? ''} ${d.changedAttribute ?? ''} ${d.changedClass ? 'class' : ''} ${d.changedPseudo ?? ''} ${d.changedId ?? ''} ${d.extraData ?? ''} ${d.selectorPart ?? ''}`.replace(/\s+/g, ' ');
    why.set(k, (why.get(k) ?? 0) + 1);
  }
  // Which change each whole-subtree restyle came from: join on the invalidation set's id.
  const raw = events as unknown as { name: string; args?: { data?: Record<string, unknown> } }[];
  const setWhy = new Map<string, string>();
  for (const e of raw) {
    if (e.name !== 'ScheduleStyleInvalidationTracking') continue;
    const d = e.args?.data ?? {};
    setWhy.set(String(d.invalidationSet), `${d.invalidatedSelectorId ?? ''} ${d.changedAttribute ?? ''}${d.changedClass ?? ''}${d.changedPseudo ?? ''}${d.changedId ?? ''}`.trim());
  }
  const sub = new Map<string, number>();
  for (const e of raw) {
    if (e.name !== 'StyleInvalidatorInvalidationTracking') continue;
    const d = e.args?.data ?? {};
    const what = /subtree/.test(String(d.reason)) ? 'SUBTREE' : /matched/.test(String(d.reason)) ? `match ${d.reason}`.replace('Invalidation set matched ', '') : '';
    if (!what) continue;
    const ids = [String(d.invalidationSet), ...((d.invalidationList as { id: string }[] | undefined) ?? []).map((x) => x.id)];
    const k = `${what} <= ${ids.map((i) => setWhy.get(i)).filter(Boolean).join(' / ') || '?'}`;
    sub.set(k, (sub.get(k) ?? 0) + 1);
  }
  if (process.env.RAW) {
    const one = (n: string, re: RegExp) => raw.filter((e) => e.name === n && re.test(JSON.stringify(e.args?.data))).slice(0, 3).forEach((e) => console.log(n, JSON.stringify(e.args?.data).slice(0, 700)));
    one('ScheduleStyleInvalidationTracking', /style|sibling|Sibling/);
    one('StyleInvalidatorInvalidationTracking', /tagName/);
    one('StyleInvalidatorInvalidationTracking', /subtree/);
  }
  {
    const agg = new Map<string, { n: number; sels: Set<string>; desc: string }>();
    for (const e of raw) {
      if (e.name !== 'StyleInvalidatorInvalidationTracking') continue;
      const d = e.args?.data ?? {};
      if (!/subtree|matched/.test(String(d.reason))) continue;
      const list = (d.invalidationList as Record<string, unknown>[] | undefined) ?? [];
      const id = list.map((x) => x.id).join('+');
      const a = agg.get(id) ?? { n: 0, sels: new Set<string>(), desc: `${String(d.reason).replace('Invalidation set ', '')} ${JSON.stringify(list.map(({ id: _i, ...rest }) => rest)).slice(0, 150)}` };
      a.n++;
      for (const x of (d.selectors as { selector: string }[] | undefined) ?? []) if (!/x-commerce/.test(x.selector) && a.sels.size < 400) a.sels.add(x.selector);
      agg.set(id, a);
    }
    console.log('invalidation sets that restyled the most elements, with the rules behind them:');
    for (const a of [...agg.values()].sort((x, y) => y.n - x.n).slice(0, 8)) {
      console.log(String(a.n).padStart(7), a.desc, `(${a.sels.size} of our selectors)`);
      for (const x of [...a.sels].slice(0, Number(process.env.SELS ?? 12))) console.log('          ', x.slice(0, 170));
    }
  }
  console.log('whole-subtree restyles, by element and cause:');
  for (const [k, n] of [...sub].sort((a, b) => b[1] - a[1]).slice(0, 25)) console.log(String(n).padStart(7), k.slice(0, 200));
  const pick = (re: RegExp) => [...why].filter(([k]) => re.test(k)).reduce((x, [, n]) => x + n, 0);
  console.log(`SUMMARY exp=${process.env.EXP ?? ''} related=${pick(/Related style rule/)} setmatch=${pick(/Invalidation set matched/)} subtree=${pick(/invalidates subtree/)} has=${pick(/Affected by :has/)}`);
  for (const [k, n] of [...why].sort((a, b) => b[1] - a[1]).slice(0, 45)) console.log(String(n).padStart(7), k.slice(0, 200));
}
const rows = [...sum].sort((a, b) => b[1].us - a[1].us);
const total = rows.reduce((a, r) => a + r[1].us, 0);
const xOwn = rows.filter(([q]) => /^(\.r-|\.css-|\.x-|:root:has\(\.x|div$)/.test(q) || /x-commerce/.test(q)).reduce((a, r) => a + r[1].us, 0);
const nEl = ult.reduce((a, e) => a + (e.args?.elementCount ?? 0), 0);
console.log(`per element: ${(total / nEl).toFixed(1)} µs (X's own ${(xOwn / nEl).toFixed(1)}, ours ${((total - xOwn) / nEl).toFixed(1)})`);
const ours = (s: string) => /data-rx|:not\(#rx\)|rx-|data-testid|primaryColumn|aria-label|\[role=|\[dir|:has\(|r-[a-z0-9]{5,}\b.*!|article/.test(s);
console.log(`selector matching total ${(total / 1000).toFixed(0)} ms over ${rows.length} selectors\n   ms  attempts  matches  selector`);
for (const [sel, v] of rows.slice(0, top)) console.log(`${(v.us / 1000).toFixed(1).padStart(6)} ${String(v.attempts).padStart(9)} ${String(v.matches).padStart(8)}  ${sel.slice(0, 190)}`);
writeFileSync(resolve(root, 'tests/audit/selstats.json'), JSON.stringify(rows, null, 1));
void ours;
