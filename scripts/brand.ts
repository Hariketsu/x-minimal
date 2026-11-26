// Draws the X–Minimal mark (an x with a dash laid through it) and
// writes the brand SVGs and the extension's PNG icons from the same numbers.
//   bun scripts/brand.ts            ink tile (default)      TILE=paper bun scripts/brand.ts
import { chromium } from 'playwright';
import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

const root = resolve(import.meta.dir, '..');
const INK = { f: '#ffffff', b: '#0b0b0b', e: 'rgba(255,255,255,.14)' };
const PAPER = { f: '#0b0b0b', b: '#ffffff', e: 'rgba(0,0,0,.16)' };
// an x whose strokes are t thick, cut flat top and bottom
const X = (x0: number, y0: number, x1: number, y1: number, t: number, fill: string) => {
  const W = x1 - x0, H = y1 - y0;
  let w = t;
  for (let i = 0; i < 8; i++) w = (t * Math.hypot(W - w, H)) / H;
  w = +w.toFixed(2);
  return `<g fill="${fill}"><polygon points="${x0},${y0} ${x0 + w},${y0} ${x1},${y1} ${x1 - w},${y1}"/><polygon points="${x1 - w},${y0} ${x1},${y0} ${x0 + w},${y1} ${x0},${y1}"/></g>`;
};
const R = (x: number, y: number, w: number, h: number, fill: string) => `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="${fill}"/>`;
// Two cuts, like type: fine for 48px and up, heavy for 32 and 16.
const glyph = (p: typeof INK, fine: boolean) => (fine ? X(19, 17, 45, 47, 3.6, p.f) + R(12, 30.2, 40, 3.6, p.f) : X(17, 15, 47, 49, 5.8, p.f) + R(9, 29.1, 46, 5.8, p.f));
const mark = (p: typeof INK, fine: boolean, size = 64) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 64 64"><rect width="64" height="64" rx="7" fill="${p.b}"/>${glyph(p, fine)}<rect x=".5" y=".5" width="63" height="63" rx="6.5" fill="none" stroke="${p.e}"/></svg>`;
// "X–MINIMAL" as outlines, so the logo looks the same where no font is loaded (a README image on GitHub):
// scripts/fonts/Inter.ttf at weight 600 and its display optical size, 68px, -1px tracking, baseline at
// (124, 84), drawn once with fontTools.
const WORDMARK =
  'M124.53 84 144.53 55.49V62.01L125.93 34.53H135.95L142.05 43.69Q143.12 45.31 144.16 46.93Q145.19 48.55 146.22 50.17Q147.24 51.79 148.24 53.41H146.16Q147.2 51.79 148.23 50.17Q149.25 48.55 150.32 46.93Q151.38 45.31 152.46 43.69L158.66 34.53H168.44L150.05 61.58V55.3L169.71 84H159.53L151.97 72.78Q151.02 71.35 150.08 69.94Q149.14 68.53 148.22 67.11Q147.3 65.7 146.38 64.29H147.88Q146.96 65.7 146.02 67.11Q145.08 68.53 144.14 69.94Q143.19 71.35 142.2 72.78L134.48 84ZM203.25 60.77V67.78H169.25V60.77ZM206.35 84V34.53H218.99L228.63 60.54Q229.11 61.94 229.77 63.97Q230.42 66 231.12 68.22Q231.82 70.44 232.42 72.44Q233.03 74.44 233.4 75.78H231.25Q231.61 74.44 232.21 72.44Q232.81 70.44 233.5 68.22Q234.19 66 234.84 63.97Q235.49 61.94 235.95 60.54L245.43 34.53H258.1V84H249.47V58.75Q249.47 57.13 249.51 54.99Q249.55 52.85 249.62 50.47Q249.68 48.09 249.75 45.66Q249.81 43.23 249.83 41.01H250.92Q250.14 43.53 249.33 46.09Q248.52 48.66 247.77 51.04Q247.02 53.41 246.38 55.39Q245.73 57.37 245.24 58.75L235.82 84H228.66L219.16 58.75Q218.67 57.37 218 55.39Q217.34 53.41 216.57 51.04Q215.8 48.66 214.97 46.09Q214.13 43.53 213.3 41.01H214.65Q214.69 43.23 214.74 45.66Q214.8 48.09 214.86 50.47Q214.93 52.85 214.97 54.99Q215.01 57.13 215.01 58.75V84ZM274.12 34.53V84H265.32V34.53ZM281.32 84V34.53H290.78L308.17 62.13Q308.88 63.25 309.97 65.11Q311.05 66.98 312.28 69.14Q313.51 71.3 314.61 73.32L313.65 75.47Q313.55 73.38 313.46 70.63Q313.37 67.89 313.33 65.37Q313.29 62.86 313.29 61.5V34.53H322.09V84H312.58L296.92 59.18Q296.1 57.85 294.77 55.64Q293.44 53.43 291.77 50.54Q290.11 47.65 288.24 44.38L289.67 43.07Q289.87 46.79 289.97 49.94Q290.06 53.1 290.09 55.44Q290.12 57.79 290.12 59.14V84ZM338.09 34.53V84H329.29V34.53ZM345.29 84V34.53H357.93L367.57 60.54Q368.05 61.94 368.7 63.97Q369.36 66 370.06 68.22Q370.76 70.44 371.36 72.44Q371.97 74.44 372.34 75.78H370.19Q370.55 74.44 371.15 72.44Q371.74 70.44 372.44 68.22Q373.13 66 373.78 63.97Q374.43 61.94 374.89 60.54L384.37 34.53H397.04V84H388.41V58.75Q388.41 57.13 388.45 54.99Q388.49 52.85 388.56 50.47Q388.62 48.09 388.68 45.66Q388.75 43.23 388.77 41.01H389.86Q389.08 43.53 388.27 46.09Q387.46 48.66 386.71 51.04Q385.96 53.41 385.32 55.39Q384.67 57.37 384.18 58.75L374.76 84H367.6L358.1 58.75Q357.61 57.37 356.94 55.39Q356.28 53.41 355.51 51.04Q354.74 48.66 353.91 46.09Q353.07 43.53 352.23 41.01H353.59Q353.63 43.23 353.68 45.66Q353.74 48.09 353.8 50.47Q353.87 52.85 353.91 54.99Q353.95 57.13 353.95 58.75V84ZM400.58 84 418.25 34.53H429.27L446.87 84H437.2L428.55 58.01Q427.24 53.87 425.82 49.24Q424.39 44.62 422.56 38.3H425.01Q423.15 44.62 421.71 49.24Q420.27 53.87 418.93 58.01L410.01 84ZM411.07 72.19V64.96H436.39V72.19ZM450.41 84V34.53H459.2V76.39H482.13V84Z';
const logo = (p: typeof INK, text: string) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="600" height="120" viewBox="0 0 600 120"><g transform="translate(0 12) scale(1.5)">${mark(p, true).replace(/^<svg[^>]*>|<\/svg>$/g, '')}</g><path fill="${text}" d="${WORDMARK}"/></svg>`;

const tile = process.env.TILE === 'paper' ? PAPER : INK;
const out = (name: string, svg: string) => writeFileSync(resolve(root, 'brand', name), svg + '\n');
out('mark.svg', mark(INK, true));
out('mark-small.svg', mark(INK, false));
out('mark-paper.svg', mark(PAPER, true));
out('mark-paper-small.svg', mark(PAPER, false));
out('logo-on-paper.svg', logo(INK, '#0b0b0b'));
out('logo-on-ink.svg', logo(INK, '#f1f1ee'));
// The README's logo: mark and wordmark on their own black card, so it reads the same on GitHub's light and dark
// themes, whatever the viewer's system is set to (a <picture> switch follows the system, not GitHub's theme).
out(
  'logo.svg',
  `<svg xmlns="http://www.w3.org/2000/svg" width="564" height="152" viewBox="0 0 564 152"><rect x=".5" y=".5" width="563" height="151" rx="16" fill="#0b0b0b" stroke="rgba(255,255,255,.14)"/><g transform="translate(40 16)">${logo(INK, '#f1f1ee').replace(/^<svg[^>]*>|<\/svg>$/g, '')}</g></svg>`,
);

const b = await chromium.launch();
const page = await b.newPage({ deviceScaleFactor: 1 });
for (const size of [16, 32, 48, 128]) {
  await page.setViewportSize({ width: size, height: size });
  await page.setContent(`<body style="margin:0;background:transparent">${mark(tile, size >= 48, size)}</body>`);
  await page.screenshot({ path: resolve(root, 'public/icon', `${size}.png`), omitBackground: true, clip: { x: 0, y: 0, width: size, height: size } });
}
await b.close();
console.log('brand files and icons written');
