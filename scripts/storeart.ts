// The Chrome Web Store art: five 1280×800 images, the 440×280 promo tile and
// the 1400×560 marquee, written to docs/store/ (the README shows the same images).
//
// Pure black, solid white type, fine grid lines with a cross where they meet,
// and the product itself in its own colors. Every picture is a real capture
// from tests/storeshots.ts, and each crop is a whole part of the page: a
// profile header, a sidebar, an action row, the palette, a post.
//
// Sharpness: each image is laid out at twice its size, where every capture
// lands one pixel per pixel (a 2x capture at CSS scale 1, a 3x capture at CSS
// scale 1.5), then reduced once to the store's size with Lanczos and a light
// sharpen. Type comes out even and crisp, as a Mac would draw it, instead of
// the uneven stems of Linux's 1x rasterizer.
//
//   X_MINIMAL_E2E=1 bun run build
//   bun tests/storeshots.ts && DSF=3 bun tests/storeshots.ts
//   bun scripts/storeart.ts
import { chromium } from 'playwright';
import sharp from 'sharp';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const root = resolve(import.meta.dir, '..');
const shots = resolve(root, 'tests/store');
const out = resolve(root, 'docs/store');
const readme = resolve(root, 'docs/readme'); // the same five at 2x, for retina screens on GitHub
mkdirSync(out, { recursive: true });
mkdirSync(readme, { recursive: true });

type Box = { x: number; y: number; width: number; height: number };
type Scale = 1 | 1.5;
// CSS scale 1 draws from the 2x captures, CSS scale 1.5 from the 3x ones.
const sets: Record<Scale, Record<string, Record<string, Box | null>>> = {
  1: JSON.parse(readFileSync(`${shots}/boxes.json`, 'utf8')),
  1.5: JSON.parse(readFileSync(`${shots}/boxes@3x.json`, 'utf8')),
};
const box = (scale: Scale, shot: string, part: string): Box => {
  const b = sets[scale][shot]?.[part];
  if (!b) throw new Error(`no ${part} box in ${shot} at ${scale}x: run tests/storeshots.ts again`);
  return b;
};
const src = (scale: Scale, shot: string) => pathToFileURL(`${shots}/${shot}${scale === 1.5 ? '@3x' : ''}.png`).href;
const font = pathToFileURL(resolve(root, 'scripts/fonts/Inter.ttf')).href;

const glyph = (size: number) =>
  `<svg width="${size}" height="${size}" viewBox="0 0 64 64"><g fill="#fff"><polygon points="19,17 23.43,17 45,47 40.57,47"/><polygon points="40.57,17 45,17 23.43,47 19,47"/></g><rect x="12" y="30.2" width="40" height="3.6" fill="#fff"/></svg>`;
const tileMark = (size: number) =>
  `<div style="width:${size}px;height:${size}px;border-radius:${Math.round(size * 0.22)}px;background:#000;box-shadow:inset 0 0 0 1px #333;display:flex;align-items:center;justify-content:center">${glyph(size)}</div>`;

const CSS = `
@font-face { font-family: Inter; src: url(${font}) format('truetype'); font-weight: 100 900; }
* { box-sizing: border-box; margin: 0; }
html, body { background: #000; color: #fff; }
body { position: relative; overflow: hidden; font-family: Inter; font-optical-sizing: auto; -webkit-font-smoothing: antialiased; font-feature-settings: 'cv11' 1, 'ss03' 1; }
.h { position: absolute; left: 0; right: 0; height: 1px; background: #262626; }
.v { position: absolute; bottom: 0; width: 1px; background: #262626; }
.x { position: absolute; width: 15px; height: 15px; transform: translate(-7px, -7px); }
.x::before, .x::after { content: ''; position: absolute; background: #9a9a9a; }
.x::before { left: 7px; top: 0; width: 1px; height: 15px; }
.x::after { top: 7px; left: 0; height: 1px; width: 15px; }
h1 { font-weight: 600; letter-spacing: -0.05em; line-height: 1.02; color: #fff; }
.sub { color: #a1a1a1; font-size: 21px; line-height: 1.5; letter-spacing: -0.012em; }
.sub b { color: #fff; font-weight: 500; }
.label { position: absolute; font-size: 14px; font-weight: 500; color: #a1a1a1; letter-spacing: -0.005em; white-space: nowrap; }
.label.on { color: #fff; }
.pic { position: absolute; overflow: hidden; }
.pic img { position: absolute; left: 0; top: 0; }
.pic.framed { border-radius: 12px; box-shadow: inset 0 0 0 1px #2e2e2e; }
.pic.framed::after { content: ''; position: absolute; inset: 0; z-index: 3; border-radius: 12px; box-shadow: inset 0 0 0 1px #2e2e2e; pointer-events: none; }
.pic.white { border-radius: 12px; }
.bar { position: absolute; left: 0; right: 0; top: 0; height: 36px; display: flex; gap: 7px; align-items: center; padding: 0 14px; border-bottom: 1px solid #222; background: #000; z-index: 2; }
.bar i { width: 10px; height: 10px; border-radius: 50%; border: 1px solid #3a3a3a; }
.bar span { position: absolute; left: 50%; transform: translateX(-50%); font-size: 12.5px; color: #8a8a8a; }
.key { display: inline-flex; align-items: center; justify-content: center; width: 72px; height: 72px; border-radius: 14px; font-size: 32px; font-weight: 500; color: #fff; background: #000; box-shadow: inset 0 0 0 1px #3a3a3a, inset 0 -3px 0 #262626; }
`;

/**
 * A crop of a capture placed at (left, top), one pixel per pixel. `pad`
 * adds black space around it; `bar` puts a plain window bar on top.
 */
function pic(o: { scale: Scale; shot: string; crop: Box; left: number; top: number; framed?: boolean; white?: boolean; bar?: string; pad?: number }) {
  const s = o.scale;
  const pad = o.pad ?? 0;
  const barH = o.bar ? 36 : 0;
  const w = o.crop.width * s + pad * 2;
  const h = o.crop.height * s + pad * 2 + barH;
  // Laid out at 2x, a capture 2·scale times the CSS size lands one pixel per pixel.
  const img = `<img src="${src(s, o.shot)}" style="width:${1440 * s}px;transform:translate(${-o.crop.x * s + pad}px,${-o.crop.y * s + pad + barH}px)">`;
  return `<div class="pic${o.framed ? ' framed' : ''}${o.white ? ' white' : ''}" style="left:${o.left}px;top:${o.top}px;width:${w}px;height:${h}px;background:${o.white ? '#fff' : '#000'}">${o.bar ? `<div class="bar"><i></i><i></i><i></i><span>${o.bar}</span></div>` : ''}${img}</div>`;
}
const size = (scale: Scale, crop: Box, pad = 0, bar = false) => ({ w: crop.width * scale + pad * 2, h: crop.height * scale + pad * 2 + (bar ? 36 : 0) });

/** Grid lines (an x may be [x, from] to start lower down) and a cross wherever two meet. */
function grid(xs: (number | [number, number])[], ys: number[]) {
  const vx = xs.map((x) => (Array.isArray(x) ? x : [x, 0]));
  const crosses = vx.flatMap(([x, from]) => ys.filter((y) => y >= from).map((y) => [x, y]));
  return [
    ...vx.map(([x, from]) => `<div class="v" style="left:${x}px;top:${from}px"></div>`),
    ...ys.map((y) => `<div class="h" style="top:${y}px"></div>`),
    ...crosses.map(([x, y]) => `<div class="x" style="left:${x}px;top:${y}px"></div>`),
  ].join('');
}

const page = (w: number, h: number, body: string) =>
  `<!doctype html><html><head><meta charset="utf-8"><style>${CSS} html, body { width:${w}px; height:${h}px; }</style></head><body>${body}</body></html>`;
const centered = (top: number, inner: string) => `<div style="position:absolute;left:0;right:0;top:${top}px;display:flex;flex-direction:column;align-items:center;text-align:center;gap:16px">${inner}</div>`;
const column = (left: number, width: number, inner: string) => `<div style="position:absolute;left:${left}px;top:0;bottom:0;width:${width}px;display:flex;flex-direction:column;justify-content:center;gap:22px">${inner}</div>`;

// 1 · X, minus the noise: a profile's whole header, with the rail beside it.
const tabs1 = box(1, 'profile-dark', 'tabs');
const rail1 = box(1, 'profile-dark', 'rail');
// Down to the end of the first post's words, so every line in the window is whole.
const text1 = box(1, 'profile-dark', 'text');
const heroCrop: Box = { x: 140, y: 0, width: 960, height: Math.max(text1.y + text1.height, rail1.y + rail1.height) + 8 };
const heroTop = 222;
const img1 = page(
  1280,
  800,
  `${grid([[160, heroTop], [1120, heroTop]], [heroTop])}
   ${centered(56, `<h1 style="font-size:72px">X, minus the noise.</h1><p class="sub">One quiet column for x.com, set in your system’s own type.</p>`)}
   ${pic({ scale: 1, shot: 'profile-dark', crop: heroCrop, left: 160, top: heroTop, framed: true, bar: 'x.com/NASA' })}`,
);

// 2 · A sidebar of words: X's icon sidebar and x–minimal's rail, each whole.
const nav = box(1, 'profile-stock', 'nav');
const rail = box(1, 'profile-dark', 'rail');
const navCrop: Box = { x: nav.x - 8, y: nav.y, width: nav.width + 16, height: nav.height };
const railCrop: Box = { x: rail.x - 8, y: rail.y, width: rail.width + 16, height: rail.height };
const navTop = (800 - nav.height) / 2 + 14;
const img2 = page(
  1280,
  800,
  `${grid([560, 896], [])}
   ${column(80, 440, `<h1 style="font-size:64px">A sidebar<br>of words.</h1><p class="sub">X’s icon sidebar, set as<br>a short list you can read.</p>`)}
   <div class="label" style="left:${728 - navCrop.width / 2}px;top:${navTop - 34}px">Stock X</div>
   ${pic({ scale: 1, shot: 'profile-stock', crop: navCrop, left: Math.round(728 - navCrop.width / 2), top: Math.round(navTop) })}
   <div class="label on" style="left:${1056 - railCrop.width / 2}px;top:${navTop - 34}px">x–minimal</div>
   ${pic({ scale: 1, shot: 'profile-dark', crop: railCrop, left: Math.round(1056 - railCrop.width / 2), top: Math.round(navTop) })}`,
);

// 3 · Actions you can read: the two action rows at one and a half times their
// size, set as a table. Both rows start on one vertical line (their first
// glyph, not their box), and each label sits on its row's own baseline.
const R3: Scale = 1.5;
const gs = box(R3, 'post-stock', 'group');
const gi = box(R3, 'post-stock', 'icon0');
const gc = box(R3, 'post-stock', 'count0');
const ga = box(R3, 'post-dark', 'actions');
const gac = box(R3, 'post-dark', 'count0');
// A count's baseline: its glyph box's bottom less the descent (≈ 0.24 em at 13px).
const baseline = (c: Box) => c.y + c.height - 0.24 * 13;
const stockRow: Box = { x: gi.x, y: gs.y + 2, width: gs.x + gs.width - gi.x, height: gs.height - 2 }; // below X's divider
const minRow: Box = { x: ga.x, y: ga.y - 4, width: ga.width + 2, height: ga.height + 8 };
const colX = 320; // where both rows' first glyph sits
const labelX = 112;
const LABEL = 17; // label size, px; Inter's baseline sits 0.8633 em below the top of a 1.0 line box
const rowTop = (cellTop: number, cellH: number, crop: Box) => Math.round(cellTop + (cellH - crop.height * R3) / 2);
const cell1 = 272;
const cell2 = 504;
const cellH = 232;
const top1 = rowTop(cell1, cellH, stockRow);
const top2 = rowTop(cell2, cellH, minRow);
const base1 = top1 + (baseline(gc) - stockRow.y) * R3;
const base2 = top2 + (baseline(gac) - minRow.y) * R3;
const label = (text: string, on: boolean, base: number) =>
  `<div class="label${on ? ' on' : ''}" style="left:${labelX}px;top:${(base - 0.8633 * LABEL).toFixed(2)}px;font-size:${LABEL}px;line-height:1">${text}</div>`;
const img3 = page(
  1280,
  800,
  `${grid([64, [288, cell1], 1216], [cell1, cell2, cell2 + cellH])}
   ${centered(92, `<h1 style="font-size:72px">Actions you can read.</h1><p class="sub">Reply, repost, like and save, with the counts beside them.</p>`)}
   ${label('Stock X', false, base1)}
   ${pic({ scale: R3, shot: 'post-stock', crop: stockRow, left: colX, top: top1 })}
   ${label('x–minimal', true, base2)}
   ${pic({ scale: R3, shot: 'post-dark', crop: minRow, left: colX, top: top2 })}`,
);

// 4 · Everything, one keystroke away: the palette, people coming back as you type.
const pal = box(1, 'palette-dark', 'pal');
const img4 = page(
  1280,
  800,
  `${grid([576], [])}
   ${column(80, 440, `<h1 style="font-size:64px">Everything,<br>one keystroke<br>away.</h1><p class="sub">Jump to any page, find people, write a post or change a setting.</p><div style="display:flex;gap:12px;margin-top:16px"><span class="key">⌘</span><span class="key">K</span></div>`)}
   ${pic({ scale: 1, shot: 'palette-dark', crop: pal, left: Math.round(576 + (640 - pal.width) / 2), top: Math.round(400 - pal.height / 2) })}`,
);

// 5 · Dark, light, or auto: the setting itself, and the same post in each look.
const theme = box(1, 'tune-dark', 'theme');
const art = box(1, 'profile-dark', 'article');
const txt = box(1, 'profile-dark', 'text');
const postCrop: Box = { x: art.x + 8, y: art.y, width: txt.x + txt.width - art.x + 8, height: txt.y + txt.height - art.y + 10 };
const themeCrop: Box = { x: theme.x, y: theme.y, width: theme.width, height: theme.height };
const pw = postCrop.width;
const gap = 32;
const cardsLeft = Math.round((1280 - (pw * 2 + gap)) / 2);
const cardsTop = 484;
const img5 = page(
  1280,
  800,
  `${grid([[cardsLeft, cardsTop], [cardsLeft + pw + gap / 2, cardsTop], [cardsLeft + pw * 2 + gap, cardsTop]], [cardsTop])}
   ${centered(128, `<h1 style="font-size:72px">Dark, light, or auto.</h1><p class="sub">Auto follows your system through the day.</p>`)}
   ${pic({ scale: 1, shot: 'tune-dark', crop: themeCrop, left: Math.round(640 - themeCrop.width / 2), top: 332, framed: true })}
   ${pic({ scale: 1, shot: 'profile-dark', crop: postCrop, left: cardsLeft, top: cardsTop + 24, framed: true })}
   ${pic({ scale: 1, shot: 'profile-light', crop: postCrop, left: cardsLeft + pw + gap, top: cardsTop + 24, white: true })}
   <div class="label on" style="left:${cardsLeft}px;top:${cardsTop + 24 + postCrop.height + 16}px">dark</div>
   <div class="label on" style="left:${cardsLeft + pw + gap}px;top:${cardsTop + 24 + postCrop.height + 16}px">light</div>`,
);

// The promo tile and the marquee: the mark, and the headline with the product.
const tile = page(
  440,
  280,
  `${grid([158, 282], [78, 202])}
   <div style="position:absolute;left:158px;top:78px;width:124px;height:124px;display:flex;align-items:center;justify-content:center">${glyph(120)}</div>
   <div style="position:absolute;left:0;right:0;bottom:26px;text-align:center;font-size:15px;font-weight:500;letter-spacing:-0.01em">x–minimal</div>`,
);
const colCrop: Box = { x: 380, y: 0, width: 680, height: tabs1.y + tabs1.height + 1 };
const mq = size(1, colCrop, 0, true);
const mqTop = Math.round((560 - mq.h) / 2);
const marquee = page(
  1400,
  560,
  `${grid([[660, 0], [660 + mq.w, 0]], [mqTop, mqTop + mq.h])}
   ${column(96, 500, `${tileMark(56)}<h1 style="font-size:76px">X, minus<br>the noise.</h1><p class="sub">x–minimal for Chrome</p>`)}
   ${pic({ scale: 1, shot: 'profile-dark', crop: colCrop, left: 660, top: mqTop, framed: true, bar: 'x.com/NASA' })}`,
);

const pages: Record<string, { w: number; h: number; html: string }> = {
  '1-hero': { w: 1280, h: 800, html: img1 },
  '2-sidebar': { w: 1280, h: 800, html: img2 },
  '3-actions': { w: 1280, h: 800, html: img3 },
  '4-palette': { w: 1280, h: 800, html: img4 },
  '5-themes': { w: 1280, h: 800, html: img5 },
  'promo-tile-440x280': { w: 440, h: 280, html: tile },
  'marquee-1400x560': { w: 1400, h: 560, html: marquee },
};

const b = await chromium.launch({ channel: 'chromium' });
for (const [name, pg] of Object.entries(pages)) {
  const file = `${shots}/art-${name}.html`;
  writeFileSync(file, pg.html);
  const p = await b.newPage({ viewport: { width: pg.w, height: pg.h }, deviceScaleFactor: 2 });
  await p.goto(pathToFileURL(file).href);
  await p.evaluate(() => document.fonts.ready);
  await p.waitForTimeout(250);
  const big = await p.screenshot({ type: 'png' });
  await sharp(big).resize(pg.w, pg.h, { kernel: 'lanczos3' }).sharpen({ sigma: 0.5, m1: 0.6, m2: 1.2 }).png({ compressionLevel: 9 }).toFile(`${out}/${name}.png`);
  if (/^\d/.test(name)) await sharp(big).png({ compressionLevel: 9 }).toFile(`${readme}/${name}.png`);
  await p.close();
  console.log(`docs/store/${name}.png ${pg.w}×${pg.h}`);
}
await b.close();
