// Aufruf: node tools/logo-gen.cjs icons   (rendert danach auch die PNG-Icons mit Playwright)
// Erzeugt das Rainbow-Radar-Logo: perspektivischer Regenbogen (vorne links → hinten rechts)
// mit klassischem Wettersymbol (Sonne, Wolke, Regentropfen).
const fs = require('fs');
const OUT = process.argv[2] || '.';

const COLORS = ['#ff3b30', '#ff9500', '#ffcc00', '#34c759', '#0a84ff', '#af52de'];
const R_OUT = 1.0, BAND = 0.09;            // Radien in Modelleinheiten
const FLAT = 0.85;                        // Höhe des Bogens relativ zum Halbkreis
const PHI = 0.6;                          // Drehung des Bogens um die senkrechte Achse (rad)
const D = 2.4, F = 330, EYE = 0.32;                   // Kameraabstand, Brennweite
const CX = 256, BASE = 388, WIDTH = 440, HEIGHT = 340;                // Bildmitte x, Bodenlinie y

function proj(r, th) {
  // Halbkreis in senkrechter Ebene, um PHI gedreht: links (th=π) vorne, rechts (th=0) hinten
  const X = r * Math.cos(th) * Math.cos(PHI);
  const Z = r * Math.cos(th) * Math.sin(PHI);
  const Y = r * Math.sin(th) * FLAT; // Bogen flacher als ein Halbkreis
  const s = F / (D + Z); // Z<0 = näher -> größer
  return [X * s, -(Y - EYE) * s]; // Kamera leicht erhöht: hinteres Ende liegt höher
}
// Offset so, dass der Bogen mittig sitzt
function rawPts(r, n = 64) {
  const a = [];
  for (let i = 0; i <= n; i++) { const th = Math.PI - (Math.PI * i) / n; a.push(proj(r, th)); }
  return a;
}
const all = [];
for (let k = 0; k <= COLORS.length; k++) all.push(...rawPts(R_OUT - k * BAND, 16));

const minX = Math.min(...all.map((p) => p[0])), maxX = Math.max(...all.map((p) => p[0]));
const maxY = Math.max(...all.map((p) => p[1]));
const minY = Math.min(...all.map((p) => p[1]));
const SC = Math.min(WIDTH / (maxX - minX), HEIGHT / (maxY - minY));
const dx = CX - ((minX + maxX) / 2) * SC, dy = BASE - maxY * SC;
const f = (p) => `${(p[0] * SC + dx).toFixed(1)} ${(p[1] * SC + dy).toFixed(1)}`;

// Bänder als feine Streifen von außen nach innen. Jeder Streifen reicht bis zum inneren Rand
// und überdeckt den vorherigen vollständig – so entstehen keine Haarlinien an den Grenzen.
// Die Farben bleiben in der Bandmitte rein und gehen nur nahe der Grenzen weich ineinander über.
const STEPS = 10, BLEND = 0.55, PTS = 32;
const hex = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
const RGB = COLORS.map(hex);
const smooth = (x) => x * x * (3 - 2 * x);
function colorAt(u) { // u in [0, COLORS.length): Position quer über die Bänder
  const c = Math.max(0, Math.min(COLORS.length - 1, u - 0.5));
  const k = Math.min(COLORS.length - 2, Math.floor(c)), s = c - k;
  const t = smooth(Math.max(0, Math.min(1, (s - 0.5) / BLEND + 0.5)));
  return `rgb(${RGB[k].map((v, j) => Math.round(v + (RGB[k + 1][j] - v) * t)).join(',')})`;
}
const R_IN = R_OUT - COLORS.length * BAND;
const innerEdge = rawPts(R_IN, PTS).reverse().map(f).join('L');
// Streifengrenzen (in Bandeinheiten u): reine Bandmitte als ein Streifen, Übergänge fein unterteilt
const cuts = [0];
for (let k = 0; k < COLORS.length; k++) {
  const a = k + (k ? BLEND / 2 : 0), b = k + 1 - (k < COLORS.length - 1 ? BLEND / 2 : 0);
  if (a > cuts.at(-1)) cuts.push(a);
  cuts.push(b);
  if (k < COLORS.length - 1) for (let i = 1; i < STEPS; i++) cuts.push(b + (BLEND * i) / STEPS);
}
let bands = '';
for (let i = 0; i < cuts.length - 1; i++) {
  const r = R_OUT - (cuts[i] / COLORS.length) * (R_OUT - R_IN);
  bands += `<path d="M${rawPts(r, PTS).map(f).join('L')}L${innerEdge}Z" fill="${colorAt((cuts[i] + cuts[i + 1]) / 2)}"/>`;
}
const outline = `M${rawPts(R_OUT, PTS).map(f).join('L')}L${innerEdge}Z`;

// Bodenlinie (Enden) für weiches Ausblenden und Tiefenschattierung
const L = rawPts(R_OUT)[0], R = rawPts(R_OUT).at(-1);
const T = (p) => [p[0] * SC + dx, p[1] * SC + dy];
const [lx, ly] = T(L), [rx, ry] = T(R);
const ang = Math.atan2(ry - ly, rx - lx);
const nx = Math.sin(ang), ny = -Math.cos(ang); // Normale nach oben
const mx = (lx + rx) / 2, my = (ly + ry) / 2;
const inner = rawPts(R_OUT - COLORS.length * BAND).map(T);
const ix = inner.reduce((a, p) => a + p[0], 0) / inner.length;
const defs = `
  <linearGradient id="fade" gradientUnits="userSpaceOnUse" x1="${(mx + nx * 70).toFixed(1)}" y1="${(my + ny * 70).toFixed(1)}" x2="${mx.toFixed(1)}" y2="${my.toFixed(1)}">
    <stop offset="0" stop-color="#fff"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></linearGradient>
  <mask id="m" maskUnits="userSpaceOnUse" x="0" y="0" width="512" height="512"><rect width="512" height="512" fill="url(#fade)"/></mask>
  <linearGradient id="depth" gradientUnits="userSpaceOnUse" x1="${lx.toFixed(1)}" y1="0" x2="${rx.toFixed(1)}" y2="0">
    <stop offset="0.35" stop-color="#0a1430" stop-opacity="0"/><stop offset="1" stop-color="#0a1430" stop-opacity=".38"/></linearGradient>`;
bands = `<g mask="url(#m)">${bands}<path d="${outline}" fill="url(#depth)"/></g>`;
const SYM_X = ix, SYM_Y = Math.max(...inner.map((p) => p[1])) - 12;

// Wettersymbol: Sonne hinter Wolke, darunter drei Tropfen – gleiche Farben (Systemfarben der
// Bänder) und leichte Schattierung wie der Regenbogen, scharf gezeichnet.
const symDefs = `
  <radialGradient id="sunG" cx="0.4" cy="0.38" r="0.7"><stop offset="0" stop-color="#ffe066"/><stop offset="1" stop-color="#ffb800"/></radialGradient>
  <linearGradient id="cloudG" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#ffffff"/><stop offset="1" stop-color="#cfd8e8"/></linearGradient>
  <linearGradient id="dropG" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#5eb2ff"/><stop offset="1" stop-color="#0a84ff"/></linearGradient>`;
const sym = `
<g>
 <g transform="translate(${SYM_X.toFixed(1)} ${SYM_Y.toFixed(1)}) scale(0.66)">
  <g transform="translate(-48 -48) scale(1.22) translate(38 40)">
    <g stroke="#ffcc00" stroke-width="11" stroke-linecap="round">
      <path d="M-38 -102v-14M-82 -84l-10 -10M-100 -40h-14M6 -84l10 -10"/>
    </g>
    <circle cx="-38" cy="-40" r="40" fill="url(#sunG)"/>
  </g>
  <path d="M-62 34h120a40 40 0 0 0 2-80a54 54 0 0 0-102-8a44 44 0 0 0-20 88z" fill="url(#cloudG)"/>
  <g fill="url(#dropG)">
    <path d="M-36 52c0 0-12 15-12 23a12 12 0 0 0 24 0c0-8-12-23-12-23z"/>
    <path d="M2 52c0 0-12 15-12 23a12 12 0 0 0 24 0c0-8-12-23-12-23z"/>
    <path d="M40 52c0 0-12 15-12 23a12 12 0 0 0 24 0c0-8-12-23-12-23z"/>
  </g>
 </g>
</g>`;

const bg = `<defs>${defs}${symDefs}<linearGradient id="bg" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#14254d"/><stop offset="1" stop-color="#0a1430"/></linearGradient></defs>`;
// Motiv (Bogen bis zum Ausblenden unten, Wettersymbol) mittig ins Icon setzen. Im runden Icon
// (Android, maskable) ist es kleiner, aber größer als die sichere Zone (Kreis mit 40 % der
// Kantenlänge als Radius): Bei engen Masken werden die Bogenenden seitlich angeschnitten.
const top0 = Math.min(...all.map((p) => p[1])) * SC + dy, bot0 = Math.max(BASE - 30, SYM_Y + 90 * 0.66);
const CY = (top0 + bot0) / 2;
const SCALE_ANY = 1.41;   // Motiv darf an den Enden über den Rand laufen
const SCALE_MASK = 1.02;
const svg = (rx, scale) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512" width="512" height="512">
${bg}<rect width="512" height="512" rx="${rx}" fill="url(#bg)"/><g transform="translate(256 256) scale(${scale.toFixed(3)}) translate(${-CX} ${(-CY).toFixed(1)})">${bands}${sym}</g></svg>
`;
fs.writeFileSync(`${OUT}/favicon.svg`, svg(112, SCALE_ANY));
fs.writeFileSync(`${OUT}/logo-maskable.svg`, svg(0, SCALE_MASK));
// iOS (apple-touch-icon): volle Fläche ohne Transparenz – iOS rundet selbst ab und füllt
// transparente Ecken sonst schwarz. Motiv wie im runden Icon (SCALE_ANY), nur ohne Eckenradius.
const appleSvg = svg(0, SCALE_ANY);
console.log('ok', 'Skalierung', SCALE_ANY, 'maskable', SCALE_MASK.toFixed(3));

// Variante ohne Hintergrund für die App selbst (Willkommensbildschirm): inline eingebunden,
// Tiefenschattierung läuft in die Seitenfarbe (--bg), Wolkenfarben per CSS-Variablen.
{
  const top = Math.min(...all.map((p) => p[1])) * SC + dy;
  const symBottom = SYM_Y + 90 * 0.66;
  const vb = [CX - WIDTH / 2 - 8, Math.floor(top - 8), WIDTH + 16, Math.ceil(Math.max(BASE, symBottom) + 8 - (top - 8))];
  let mark = `<svg class="logo-mark" xmlns="http://www.w3.org/2000/svg" viewBox="${vb.join(' ')}" role="img" aria-label="Rainbow Radar">
<defs>${defs}${symDefs}</defs>${bands}${sym}</svg>`;
  mark = mark
    .replace(/<stop offset="1" stop-color="#0a1430" stop-opacity=".38"\/>/, '<stop offset="1" style="stop-color:var(--bg)" stop-opacity=".45"/>')
    .replace('<stop offset="0" stop-color="#ffffff"/><stop offset="1" stop-color="#cfd8e8"/>',
      '<stop offset="0" style="stop-color:var(--logo-cloud-1, #fff)"/><stop offset="1" style="stop-color:var(--logo-cloud-2, #cfd8e8)"/>')
    .replace(/id="(\w+)"/g, 'id="lm-$1"').replace(/url\(#(\w+)\)/g, 'url(#lm-$1)')
    .replace(/\s*\n\s*/g, ' ');
  fs.writeFileSync(`${OUT}/../js/logo-mark.js`,
    `// Erzeugt von tools/logo-gen.cjs – nicht von Hand ändern.\nexport const LOGO_MARK = \`${mark}\`;\n`);
}

// PNG-Icons aus den SVGs: abgerundete Variante mit Transparenz, maskable und iOS ohne (volle Fläche).
(async () => {
  const { chromium } = require('playwright');
  const browser = await chromium.launch();
  const page = await browser.newPage();
  const shots = [['favicon.svg', 512, 'icon-512.png'], ['favicon.svg', 192, 'icon-192.png'],
    [appleSvg, 180, 'apple-touch-icon.png'], ['favicon.svg', 32, 'favicon-32.png'],
    ['logo-maskable.svg', 512, 'icon-maskable-512.png'], ['logo-maskable.svg', 192, 'icon-maskable-192.png']];
  for (const [src, size, out] of shots) {
    await page.setViewportSize({ width: size, height: size });
    const opaque = src === appleSvg || src.includes('maskable');
    const data = Buffer.from(src === appleSvg ? src : fs.readFileSync(`${OUT}/${src}`)).toString('base64');
    await page.setContent(`<style>html,body{margin:0;background:transparent}img{display:block;width:${size}px;height:${size}px}</style><img src="data:image/svg+xml;base64,${data}">`);
    await page.locator('img').evaluate((img) => img.decode());
    await page.screenshot({ path: `${OUT}/${out}`, omitBackground: !opaque });
  }
  await browser.close();
})();
