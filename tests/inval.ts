// Why style is recalculated while scrolling one page: a renderer trace with
// invalidation tracking, summed by what changed (attribute, class, id, pseudo)
// and how much style time followed it.
//   X_MINIMAL_E2E=1 bun run build && bun tests/inval.ts <path>      OFF=1 for stock X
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
await p.evaluate((on) => (localStorage.setItem('rx:test', '1'), localStorage.setItem.bind(localStorage))('rx:settings', JSON.stringify({ v: 10, enabled: on, ground: 'auto' })), !process.env.OFF);
await p.evaluate((exp) => (exp ? localStorage.setItem('rx:exp', exp) : localStorage.removeItem('rx:exp')), process.env.EXP ?? '');
await p.reload({ waitUntil: 'domcontentloaded' });
await p.waitForSelector('main article', { timeout: 25000 }).catch(() => {});
await p.waitForTimeout(3500);
type Ev = { name: string; ph: string; ts: number; dur?: number; args?: { data?: Record<string, unknown>; elementCount?: number; beginData?: Record<string, unknown> } };
const events: Ev[] = [];
cdp.on('Tracing.dataCollected', (d) => events.push(...(d.value as unknown as Ev[])));
const done = new Promise<void>((r) => cdp.on('Tracing.tracingComplete', () => r()));
await cdp.send('Tracing.start', { transferMode: 'ReportEvents', traceConfig: { traceBufferSizeInKb: 800000, includedCategories: process.env.PLAIN ? ['devtools.timeline', 'disabled-by-default-devtools.timeline.stack'] : ['devtools.timeline', 'disabled-by-default-devtools.timeline.invalidationTracking', 'blink'] } });
for (let i = 0; i < Number(process.env.STEPS ?? 40); i++) {
  await p.mouse.wheel(0, 700);
  await p.waitForTimeout(160);
}
if (process.env.EXP?.startsWith('keep:') && process.env.SHOW) console.log(await p.evaluate(() => [...new Set((document.documentElement.dataset.rxKept ?? '').split('\n'))].join('\n')));
await cdp.send('Tracing.end');
await done;
await ctx.close();
if (process.env.SAVE) (await import('node:fs')).writeFileSync(process.env.SAVE, events.filter((e) => /Invalidat|UpdateLayoutTree|ScheduleStyle|StyleSheet|RuleSet|ActiveStyle|Recalc/i.test(e.name)).map((e) => JSON.stringify(e)).join('\n'));
const recalcs = events.filter((e) => e.name === 'UpdateLayoutTree' && e.ph === 'X');
const total = recalcs.reduce((a, e) => a + (e.dur ?? 0), 0) / 1000;
const els = recalcs.reduce((a, e) => a + (e.args?.elementCount ?? 0), 0);
console.log(`${process.env.OFF ? 'stock' : 'margin'} ${path}: ${recalcs.length} recalcs, ${total.toFixed(0)} ms, ${els} elements restyled`);
console.log('largest recalcs (ms, elements):', recalcs.sort((a, b) => (b.dur ?? 0) - (a.dur ?? 0)).slice(0, 8).map((e) => `${((e.dur ?? 0) / 1000).toFixed(1)}/${e.args?.elementCount}`).join('  '));
{
  const b = [0, 0, 0, 0], n = [0, 0, 0, 0];
  for (const e of recalcs) { const c = e.args?.elementCount ?? 0; const i = c > 3000 ? 3 : c > 1000 ? 2 : c > 200 ? 1 : 0; b[i]! += c; n[i]!++; }
  console.log(`by size: ≤200: ${n[0]}×/${b[0]} el · 200–1000: ${n[1]}×/${b[1]} · 1000–3000: ${n[2]}×/${b[2]} · >3000: ${n[3]}×/${b[3]}`);
}
{
  // Who dirtied style before each whole-page recalc: the first schedule after the previous recalc, with its script stack.
  type St = { functionName?: string; url?: string; lineNumber?: number }[];
  const all = events.filter((e) => e.name === 'UpdateLayoutTree' && e.ph === 'X').sort((x, y) => x.ts - y.ts);
  const sch = events.filter((e) => e.name === 'ScheduleStyleRecalculation').sort((x, y) => x.ts - y.ts);
  const who = new Map<string, number>();
  const whoMs = new Map<string, number>();
  let prevEnd = 0;
  for (const r of all) {
    if ((r.args?.elementCount ?? 0) > Number(process.env.BIG ?? 3000)) {
      const first = sch.find((e) => e.ts > prevEnd && e.ts <= r.ts + (r.dur ?? 0));
      const st = ((first?.args?.data as { stackTrace?: St } | undefined)?.stackTrace ?? (r.args?.beginData as { stackTrace?: St } | undefined)?.stackTrace ?? []) as St;
      const key = st.length ? st.slice(0, 4).map((f) => `${f.functionName || '(anon)'}@${(f.url ?? '').split('/').pop()?.slice(0, 22)}:${f.lineNumber}`).join(' < ') : first ? '(no script stack)' : '(nothing scheduled: forced)';
      who.set(key, (who.get(key) ?? 0) + 1);
      whoMs.set(key, (whoMs.get(key) ?? 0) + (r.dur ?? 0) / 1000);
    }
    prevEnd = r.ts + (r.dur ?? 0);
  }
  console.log('— who scheduled the whole-page recalcs —');
  for (const [k, v] of [...who].sort((x, y) => y[1] - x[1]).slice(0, 14)) console.log(String(v).padStart(5), `${Math.round(whoMs.get(k) ?? 0)}ms`.padStart(7), k);
}
const why = new Map<string, number>();
for (const e of events) {
  if (e.name !== 'StyleRecalcInvalidationTracking' && e.name !== 'ScheduleStyleInvalidationTracking') continue;
  const d = e.args?.data ?? {};
  const key = `${e.name === 'ScheduleStyleInvalidationTracking' ? 'sched' : 'recalc'} ${d.reason ?? ''} ${d.changedAttribute ? 'attr=' + d.changedAttribute : ''}${d.changedClass ? 'class=' + d.changedClass : ''}${d.changedId ? 'id=' + d.changedId : ''}${d.changedPseudo ? 'pseudo=' + d.changedPseudo : ''} ${d.extraData ?? ''} on ${d.nodeName ?? ''}`.replace(/\s+/g, ' ');
  why.set(key, (why.get(key) ?? 0) + 1);
}
for (const [k, v] of [...why].sort((a, b) => b[1] - a[1]).slice(0, 28)) console.log(String(v).padStart(7), k.slice(0, 150));
{
  // For each large recalc: the reasons the browser recorded for the elements it marked just before it.
  const all = events.filter((e) => e.name === 'UpdateLayoutTree' && e.ph === 'X').sort((x, y) => x.ts - y.ts);
  const marks = events.filter((e) => e.name === 'StyleRecalcInvalidationTracking' || e.name === 'StyleInvalidatorInvalidationTracking').sort((x, y) => x.ts - y.ts);
  const agg = new Map<string, number>();
  let prevEnd = 0, bigs = 0;
  for (const r of all) {
    if ((r.args?.elementCount ?? 0) > 2500) {
      bigs++;
      const seen = new Map<string, number>();
      for (const e of marks) {
        if (e.ts <= prevEnd || e.ts > r.ts + (r.dur ?? 0)) continue;
        const d = e.args?.data ?? {};
        const k = `${e.name === 'StyleRecalcInvalidationTracking' ? 'recalc' : 'invalidator'} ${d.reason ?? ''} ${d.extraData ?? ''} ${d.subtree ? 'SUBTREE' : ''} ${d.selectorPart ?? ''} ${d.changedAttribute ?? ''}${d.changedClass ?? ''}${d.changedPseudo ?? ''}`.replace(/\s+/g, ' ').trim();
        seen.set(k, (seen.get(k) ?? 0) + 1);
      }
      for (const [k, v] of seen) agg.set(k, (agg.get(k) ?? 0) + v);
    }
    prevEnd = r.ts + (r.dur ?? 0);
  }
  console.log(`— reasons recorded before the ${bigs} recalcs over 2500 elements —`);
  for (const [k, v] of [...agg].sort((x, y) => y[1] - x[1]).slice(0, 22)) console.log(String(v).padStart(7), k.slice(0, 160));
}
{
  // Which change is behind the sets that matched the most elements.
  const bySet = new Map<string, number>();
  for (const e of events) {
    if (e.name !== 'StyleInvalidatorInvalidationTracking') continue;
    const d = e.args?.data ?? {};
    if (!String(d.reason ?? '').includes('matched')) continue;
    for (const id of (Array.isArray(d.invalidationList) ? d.invalidationList : [{ id: d.invalidationSet }]) as { id?: unknown }[]) bySet.set(String(id.id ?? d.invalidationSet), (bySet.get(String(id.id ?? d.invalidationSet)) ?? 0) + 1);
  }
  const src = new Map<string, Map<string, number>>();
  for (const e of events) {
    if (e.name !== 'ScheduleStyleInvalidationTracking') continue;
    const d = e.args?.data ?? {};
    const k = `${d.changedAttribute ? 'attr ' + d.changedAttribute : ''}${d.changedClass ? 'class ' + d.changedClass : ''}${d.changedPseudo ? 'pseudo ' + d.changedPseudo : ''}${d.changedId ? 'id ' + d.changedId : ''} on ${String(d.nodeName ?? '').slice(0, 110)}`;
    const m = src.get(String(d.invalidationSet)) ?? src.set(String(d.invalidationSet), new Map()).get(String(d.invalidationSet))!;
    m.set(k, (m.get(k) ?? 0) + 1);
  }
  console.log('— sets that matched the most elements, and what scheduled them —');
  for (const [id, n] of [...bySet].sort((x, y) => y[1] - x[1]).slice(0, 6)) {
    console.log(String(n).padStart(7), 'set', id);
    for (const [k, v] of [...(src.get(id) ?? new Map<string, number>())].sort((x, y) => y[1] - x[1]).slice(0, 5)) console.log('         ', v, k);
  }
}
console.log('— scheduled by attribute/class change —');
for (const [k, v] of [...why].filter(([k]) => k.startsWith('sched')).sort((a, b) => b[1] - a[1]).slice(0, 40)) console.log(String(v).padStart(7), k.slice(0, 170));
// What was scheduled just before each whole-page recalc.
const big = recalcs.filter((e) => (e.args?.elementCount ?? 0) > 3000).sort((a, b) => a.ts - b.ts);
const sched = events.filter((e) => e.name === 'ScheduleStyleInvalidationTracking').sort((a, b) => a.ts - b.ts);
const before = new Map<string, number>();
let prev = 0;
for (const r of big) {
  const seen = new Set<string>();
  for (const e of sched) {
    if (e.ts <= prev || e.ts > r.ts) continue;
    const d = e.args?.data ?? {};
    seen.add(`${d.changedAttribute ? 'attr=' + d.changedAttribute : ''}${d.changedClass ? 'class=' + d.changedClass : ''}${d.changedPseudo ? 'pseudo=' + d.changedPseudo : ''}${d.changedId ? 'id' : ''} on ${String(d.nodeName ?? '').slice(0, 60)}`);
  }
  prev = r.ts;
  for (const k of seen) before.set(k, (before.get(k) ?? 0) + 1);
}
console.log(`— before the ${big.length} whole-page recalcs —`);
for (const [k, v] of [...before].sort((a, b) => b[1] - a[1]).slice(0, 25)) console.log(String(v).padStart(7), k);

