// ⌘K → "measure lag": ten seconds of numbers while you use X as usual.
// Our own time per step, and every slow browser frame (over 50ms) split into
// script by source (x–minimal vs X), style + layout, and how long it blocked.
// Nothing leaves the browser except through the receiver, like a capture.

type Stat = { n: number; t: number; max: number };
const stats = new Map<string, Stat>();
let on = false;

export function timed<T>(name: string, fn: () => T): T {
  if (!on) return fn();
  const t0 = performance.now();
  try {
    return fn();
  } finally {
    const d = performance.now() - t0;
    const st = stats.get(name) ?? { n: 0, t: 0, max: 0 };
    st.n++;
    st.t += d;
    st.max = Math.max(st.max, d);
    stats.set(name, st);
  }
}

type Frame = { dur: number; block: number; style: number; scripts: { src: string; inv: string; dur: number; forced: number }[] };

export async function measure(seconds = 10): Promise<string> {
  stats.clear();
  const frames: Frame[] = [];
  let po: PerformanceObserver | null = null;
  try {
    po = new PerformanceObserver((list) => {
      for (const e of list.getEntries() as unknown as {
        duration: number;
        blockingDuration: number;
        startTime: number;
        styleAndLayoutStart: number;
        scripts: { sourceURL: string; invoker: string; duration: number; forcedStyleAndLayoutDuration: number }[];
      }[]) {
        frames.push({
          dur: e.duration,
          block: e.blockingDuration,
          style: e.styleAndLayoutStart ? e.startTime + e.duration - e.styleAndLayoutStart : 0,
          scripts: (e.scripts ?? []).map((sc) => ({
            src: /^chrome-extension|^moz-extension/.test(sc.sourceURL) ? 'margin' : sc.sourceURL.replace(/^https?:\/\/([^/]+).*/, '$1') || '?',
            inv: sc.invoker.slice(0, 60),
            dur: sc.duration,
            forced: sc.forcedStyleAndLayoutDuration,
          })),
        });
      }
    });
    po.observe({ type: 'long-animation-frame', buffered: false });
  } catch {
    po = null;
  }
  on = true;
  await new Promise((r) => setTimeout(r, seconds * 1000));
  on = false;
  po?.disconnect();

  const r = (n: number) => Math.round(n * 10) / 10;
  const lines: string[] = [`x-minimal lag report · ${seconds}s · ${location.pathname.replace(/\d{6,}/g, '#')} · ${innerWidth}x${innerHeight}`, ''];
  lines.push(`slow frames (>50ms): ${frames.length}${po ? '' : ' (long-animation-frame not supported here)'}`);
  if (frames.length) {
    const sum = (f: (x: Frame) => number) => r(frames.reduce((a, x) => a + f(x), 0));
    lines.push(`  total ${sum((x) => x.dur)}ms · blocking ${sum((x) => x.block)}ms · style+layout ${sum((x) => x.style)}ms`);
    const bySrc = new Map<string, { t: number; forced: number }>();
    for (const f of frames) for (const sc of f.scripts) {
      const b = bySrc.get(sc.src) ?? { t: 0, forced: 0 };
      b.t += sc.dur;
      b.forced += sc.forced;
      bySrc.set(sc.src, b);
    }
    lines.push('  script by source:');
    for (const [k, v] of [...bySrc].sort((a, b) => b[1].t - a[1].t)) lines.push(`    ${k}: ${r(v.t)}ms (forced style/layout ${r(v.forced)}ms)`);
    lines.push('  worst frames:');
    for (const f of [...frames].sort((a, b) => b.dur - a.dur).slice(0, 12)) {
      lines.push(`    ${r(f.dur)}ms · style+layout ${r(f.style)} · ${f.scripts.map((sc) => `${sc.src}:${sc.inv}=${r(sc.dur)}`).join(' | ')}`);
    }
  }
  lines.push('', 'x-minimal steps (count · total · max):');
  for (const [k, v] of [...stats].sort((a, b) => b[1].t - a[1].t)) lines.push(`  ${k}: ${v.n} · ${r(v.t)}ms · ${r(v.max)}ms`);
  lines.push('', `dom: ${document.getElementsByTagName('*').length} elements · ${document.querySelectorAll('main article').length} posts`);
  return lines.join('\n');
}
