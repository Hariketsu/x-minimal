// ⌘K → "check styles" (dev builds): x–minimal checks itself in your own browser.
// Two kinds of finding, sent to the maintainer's receiver like a capture:
//  · leaks: anything on screen still in X's blue or X's own face (Chirp),
//    which is what "this still looks like X" almost always comes down to;
//  · parts: each designed piece (tags, toasts, pills, cards, the counts line,
//    code, translation notes) measured against what it should compute to.
// It reads computed styles only; it never clicks, types or changes anything.

type Part = { name: string; sel: string; want: Record<string, string> };

// Values are CSS; tokens (var(--rx-…)) are resolved on a probe element so
// the comparison is in the same units the browser reports.
const PARTS: Part[] = [
  { name: 'follows-you tag', sel: '[data-rx-follows]', want: { color: 'var(--rx-ink)', 'font-size': '12px' } },
  { name: 'toast', sel: '[data-testid="toast"]', want: { 'background-color': 'var(--rx-elev)' } },
  { name: 'new-posts pill', sel: 'button[data-rx-pillbtn]', want: { 'background-color': 'var(--rx-elev)' } },
  { name: 'new-posts row', sel: 'button[data-rx-newposts]', want: { 'background-color': 'rgba(0, 0, 0, 0)' } },
  { name: 'counts line', sel: 'main article:not([data-rx-focal]) [role="group"][data-rx-ledger]', want: { 'align-items': 'center' } },
  { name: 'quote', sel: 'article [data-rx-quote]', want: { 'background-color': 'rgba(0, 0, 0, 0)', 'border-top-width': '0px' } },
  { name: 'translation note', sel: '[data-rx-trnote]', want: { color: 'var(--rx-ink-3)' } },
  { name: 'code block', sel: '[data-rx-pre]', want: { 'font-family': 'var(--rx-mono)' } },
  { name: 'hover card', sel: '[data-testid="HoverCard"] > div', want: { 'background-color': 'var(--rx-elev)' } },
  { name: 'post text', sel: 'main article [data-testid="tweetText"]:not([data-rx-coded]):not([data-rx-quote] *)', want: { 'font-family': 'var(--rx-read)', color: 'var(--rx-ink)' } },
  { name: 'meta line', sel: 'article [data-rx-meta]', want: { color: 'var(--rx-ink-3)' } },
];

const SKIP = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'LINK', 'META', 'TEMPLATE', 'X-MINIMAL-UI', 'svg', 'path', 'g', 'circle', 'IMG', 'VIDEO']);

export function checkStyles(ctx: { app: string | null; route: string }): string {
  const out: string[] = [`x-minimal style check · ${location.pathname.replace(/\d{6,}/g, '#')} · app=${ctx.app} route=${ctx.route}`, ''];

  // ── Parts ──
  const probe = document.createElement('div');
  probe.style.cssText = 'position:absolute;visibility:hidden;pointer-events:none';
  document.body.append(probe);
  const resolve = (prop: string, v: string) => {
    if (!v.includes('var(')) return v;
    probe.style.setProperty(prop, v);
    return getComputedStyle(probe).getPropertyValue(prop);
  };
  out.push('── parts ──');
  for (const p of PARTS) {
    const els = [...document.querySelectorAll<HTMLElement>(p.sel)].filter(visible);
    if (!els.length) {
      out.push(`  ·  ${p.name}: not on this page`);
      continue;
    }
    const bad: string[] = [];
    for (const el of els.slice(0, 6)) {
      const cs = getComputedStyle(el);
      for (const [prop, v] of Object.entries(p.want)) {
        const want = norm(resolve(prop, v));
        const got = norm(cs.getPropertyValue(prop));
        if (prop === 'font-family' ? first(got) !== first(want) : got !== want) bad.push(`${prop}: ${got} (want ${want}) at ${path(el)}`);
      }
    }
    out.push(bad.length ? `  ✗  ${p.name}:\n${[...new Set(bad)].map((b) => `       ${b}`).join('\n')}` : `  ✓  ${p.name} (${els.length})`);
  }
  probe.remove();

  // ── Leaks ──
  const blue = new Map<string, { n: number; where: string; props: Set<string> }>();
  const chirp = new Map<string, { n: number; where: string }>();
  const roots = [document.querySelector('main'), document.getElementById('layers'), document.querySelector('header[role="banner"]')].filter(Boolean) as Element[];
  let seen = 0;
  for (const root of roots) {
    for (const el of root.querySelectorAll<HTMLElement>('*')) {
      if (SKIP.has(el.tagName) || ++seen > 6000) continue;
      if (el.closest('[data-testid="icon-verified"]') || el.matches('[data-testid="icon-verified"] *')) continue; // badges are X blue on purpose
      if (!visible(el)) continue;
      const cs = getComputedStyle(el);
      const key = sig(el);
      for (const prop of ['color', 'background-color', 'border-top-color', 'border-bottom-color'] as const) {
        if (prop === 'color' && !ownText(el)) continue;
        if (prop.startsWith('border') && parseFloat(cs.getPropertyValue(prop.replace('color', 'width'))) === 0) continue;
        if (isXBlue(cs.getPropertyValue(prop))) {
          const b = blue.get(key) ?? { n: 0, where: path(el), props: new Set<string>() };
          b.n++;
          b.props.add(prop);
          blue.set(key, b);
        }
      }
      if (ownText(el) && /chirp/i.test(first(cs.fontFamily))) {
        const c = chirp.get(key) ?? { n: 0, where: path(el) };
        c.n++;
        chirp.set(key, c);
      }
    }
  }
  // ── Lines: every visible horizontal border in the column, by who draws it ──
  const lines = new Map<string, { n: number; where: string; side: string }>();
  for (const el of document.querySelectorAll<HTMLElement>('[data-testid="primaryColumn"] *, #layers *')) {
    if (SKIP.has(el.tagName) || !visible(el)) continue;
    const cs = getComputedStyle(el);
    for (const side of ['top', 'bottom'] as const) {
      const w = parseFloat(cs.getPropertyValue(`border-${side}-width`));
      const c = cs.getPropertyValue(`border-${side}-color`);
      if (w > 0 && cs.getPropertyValue(`border-${side}-style`) !== 'none' && !/rgba\(.*,\s*0\)|transparent/.test(c) && el.getBoundingClientRect().width > 120) {
        const key = `${sig(el)} [${side}]`;
        const l = lines.get(key) ?? { n: 0, where: path(el), side };
        l.n++;
        lines.set(key, l);
      }
    }
  }
  out.push('', `── lines drawn (${lines.size}) ──`);
  for (const [k, v] of [...lines].sort((a, b) => b[1].n - a[1].n).slice(0, 30)) out.push(`  ${v.n}× ${k}\n       at ${v.where}`);

  out.push('', `── X blue still showing (${blue.size}) ──`);
  for (const [k, v] of [...blue].sort((a, b) => b[1].n - a[1].n).slice(0, 25)) out.push(`  ${v.n}× ${k} [${[...v.props].join(', ')}]\n       at ${v.where}`);
  out.push('', `── X's face (Chirp) still showing (${chirp.size}) ──`);
  for (const [k, v] of [...chirp].sort((a, b) => b[1].n - a[1].n).slice(0, 25)) out.push(`  ${v.n}× ${k}\n       at ${v.where}`);
  return out.join('\n');
}

function visible(el: Element) {
  const r = el.getBoundingClientRect();
  return r.width > 0 && r.height > 0 && r.bottom > 0 && r.top < innerHeight * 3;
}
function ownText(el: Element) {
  for (const n of el.childNodes) if (n.nodeType === 3 && n.textContent!.trim()) return true;
  return false;
}
function norm(v: string) {
  return v.trim().replace(/\s+/g, ' ').replace(/"/g, "'");
}
function first(fam: string) {
  return (fam.split(',')[0] ?? '').trim().replace(/['"]/g, '').toLowerCase();
}
// X's brand blue and its tints: rgb(29,155,240), (29,161,242), (26,140,216)…
function isXBlue(v: string) {
  const m = v.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)(?:,\s*([\d.]+))?/);
  if (!m) return false;
  const [r, g, b, a] = [+m[1]!, +m[2]!, +m[3]!, m[4] === undefined ? 1 : +m[4]];
  return a > 0.05 && r < 70 && g > 120 && g < 180 && b > 200;
}
// A short, stable description: tag, testid, role, our marks, and the nearest
// ancestor with a testid, so repeats group together.
function sig(el: Element) {
  const own = desc(el);
  const anc = el.parentElement?.closest('[data-testid]');
  return anc ? `${own} in ${desc(anc)}` : own;
}
function desc(el: Element) {
  let s = el.tagName.toLowerCase();
  const t = el.getAttribute('data-testid');
  if (t) s += `[testid=${t.replace(/\d{4,}/g, '#')}]`;
  const r = el.getAttribute('role');
  if (r) s += `[role=${r}]`;
  for (const a of el.getAttributeNames()) if (a.startsWith('data-rx-')) s += `[${a}]`;
  return s;
}
function path(el: Element) {
  const parts: string[] = [];
  for (let e: Element | null = el, i = 0; e && i < 5; e = e.parentElement, i++) parts.unshift(desc(e));
  const tx = (el.textContent ?? '').trim().slice(0, 30);
  return `${parts.join(' › ')}${tx ? ` "${tx}"` : ''}`;
}
