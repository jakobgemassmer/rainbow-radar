// Startseite: das Regenradar des DWD über der gespeicherten Karte, als Film von 90 Minuten zurück bis
// 90 Minuten voraus (Vorhersage des DWD), wie beim ersten Start der App. Die Bilder kommen vom
// eigenen Server (/zugang/radar, cloudflare/router.js). Zuerst erscheint das neueste, die übrigen folgen; wer weniger Bewegung oder
// Datensparen eingestellt hat, sieht nur das neueste. Rechnung und Farben wie in der App.
import { toGrid, unpack, coverageDist, distAt } from '../../js/dwd-grid.js';
import { DWD_COVERAGE } from '../../js/dwd-coverage.js';
import { enc, rateToDbz, paintSmooth } from '../../js/radar-tiles.js';
import { DWD_GRID } from '../../js/config/sources.js';

/** Ausschnitt der Kartenbilder (karte-hoch/breit-*.webp): Kachel x/y der Zoomstufe z liegt bei left/top und ist size px groß;
 *  w × h: Bild in px, scale: so fein wird der Regen gezeichnet */
const MAPS = {
  hoch: { z: 6, x: 33, y: 22, left: 9.265106201171875, top: 379.027099609375, size: 215.62429809570312, w: 390, h: 844, scale: 1.25 },
  breit: { z: 6, x: 33, y: 21, left: 524.8883056640625, top: 243.02703857421875, size: 320.6954345703125, w: 1600, h: 1000, scale: 0.75 },
};
const STEP_S = 600, SPAN_S = 5400;       // Abstand der Bilder, Länge des Films in beide Richtungen
const LOADS = 3;                         // so viele Bilder zugleich laden
const GRID_S = 300, TRIES = 6;           // neuestes Bild: in 5-Minuten-Schritten zurück suchen
const FRAME_MS = 420, HOLD_MS = 1800, DRAW_MS = 40;
const EDGE_KM = 30;                      // zum Rand des Radargebiets hin ausblenden
const MM_H = 0.01 * 12;                  // Wert des DWD (1/100 mm in 5 min) -> mm/h
const BOX = { top: 0, left: 0, bottom: DWD_GRID.h - 1, right: DWD_GRID.w - 1 };

const canvas = document.getElementById('radar'), live = document.getElementById('live'), label = document.getElementById('radar-time'), ctx = canvas.getContext('2d');
const wide = matchMedia('(min-width: 520px)'), calm = matchMedia('(prefers-reduced-motion: reduce)');
const clock = (t) => new Date(t * 1000).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' });
/** Uhrzeit oder Hinweis oben rechts; grauer statt rotem Punkt: keine Messung */
const say = (text, off = false) => { if (label.textContent !== text) label.textContent = text; live.classList.toggle('off', off); live.hidden = false; };

let frames = [];  // [{ t, ahead, bitmap }], ältestes zuerst
let run = 0;      // zählt hoch, wenn der Ausschnitt wechselt: laufende Abrufe verfallen

/** Für jeden Bildpunkt die Zelle im Raster des DWD (-1: außerhalb) und das Gewicht am Rand */
function project(map) {
  const W = Math.round(map.w * map.scale), H = Math.round(map.h * map.scale), cell = new Int32Array(W * H).fill(-1), weight = new Float32Array(W * H);
  const dist = coverageDist(DWD_COVERAGE), n = 2 ** map.z;
  for (let y = 0; y < H; y++) {
    const lat = Math.atan(Math.sinh(Math.PI * (1 - 2 * (map.y + ((y + 0.5) / map.scale - map.top) / map.size) / n))) * 180 / Math.PI;
    for (let x = 0; x < W; x++) {
      const at = toGrid(lat, (map.x + ((x + 0.5) / map.scale - map.left) / map.size) / n * 360 - 180), c = Math.round(at[0]), r = Math.round(at[1]);
      if (c < 1 || r < 1 || c >= DWD_GRID.w - 1 || r >= DWD_GRID.h - 1) continue;
      cell[y * W + x] = r * DWD_GRID.w + c;
      weight[y * W + x] = Math.min(1, distAt(dist, c, r) / EDGE_KM);
    }
  }
  return { W, H, cell, weight };
}

/** Radarbild zur Uhrzeit t (ahead: Vorhersage statt Messung), null, wenn es (noch) keines gibt */
async function load(t, { W, H, cell, weight }, ahead = false) {
  const res = await fetch(`/zugang/radar?t=${t}`);
  if (!res.ok || (res.headers.get('X-Gemessen') === '0') !== ahead) return null;
  const frame = await unpack(await res.text(), BOX);
  if (!frame) return null;
  const v = frame.vals, w = DWD_GRID.w, out = new Uint8Array(W * H);
  for (let i = 0; i < out.length; i++) {
    const k = cell[i];
    if (k < 0) continue;
    // Mittel über 3 × 3 km
    const sum = v[k - w - 1] + v[k - w] + v[k - w + 1] + v[k - 1] + v[k] + v[k + 1] + v[k + w - 1] + v[k + w] + v[k + w + 1];
    if (sum) out[i] = enc(rateToDbz(sum / 9 * MM_H * weight[i]));
  }
  return { t, ahead, bitmap: await createImageBitmap(new ImageData(paintSmooth(out, W, H), W, H)) };
}

/** Bild i, zum Anteil mix schon in das nächste übergeblendet */
function draw(i, mix = 0) {
  const a = frames[i], b = frames[i + 1];
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.globalCompositeOperation = 'lighter'; // beide Anteile ergeben zusammen wieder ein volles Bild
  ctx.globalAlpha = b ? 1 - mix : 1;
  ctx.drawImage(a.bitmap, 0, 0);
  if (b && mix) { ctx.globalAlpha = mix; ctx.drawImage(b.bitmap, 0, 0); }
  const now = b && mix > 0.5 ? b : a;
  say(`${clock(now.t)} Uhr`, now.ahead);
}

function play(mine) {
  const t0 = performance.now();
  let last = 0;
  const tick = (now) => {
    if (mine !== run) return;
    requestAnimationFrame(tick);
    if (now - last < DRAW_MS) return;
    last = now;
    const at = Math.max(0, now - t0) % ((frames.length - 1) * FRAME_MS + HOLD_MS) / FRAME_MS, i = Math.min(frames.length - 1, Math.floor(at));
    draw(i, i < frames.length - 1 ? at - i : 0);
  };
  requestAnimationFrame(tick);
}

async function start() {
  const mine = ++run, view = project(wide.matches ? MAPS.breit : MAPS.hoch);
  let newest = null;
  for (let k = 0, t = Math.floor(Date.now() / 1000 / GRID_S) * GRID_S; k < TRIES && !newest; k++, t -= GRID_S) newest = await load(t, view);
  if (mine !== run) return;
  if (!newest) throw new Error('kein Radarbild');
  canvas.width = view.W;
  canvas.height = view.H;
  frames = [newest];
  draw(0);
  if (calm.matches || navigator.connection?.saveData) return;
  const times = [], more = [];
  for (let d = STEP_S; d <= SPAN_S; d += STEP_S) times.push(newest.t - d, newest.t + d);
  const loader = async () => {
    while (times.length && mine === run) {
      const t = times.shift(), f = await load(t, view, t > newest.t).catch(() => null);
      if (f) more.push(f);
    }
  };
  await Promise.all(Array.from({ length: LOADS }, loader));
  if (mine !== run || !more.length) return;
  frames = [newest, ...more].sort((a, b) => a.t - b.t);
  play(mine);
}

const begin = () => start().catch(() => { if (!frames.length) say('Kein Radar', true); });
wide.addEventListener('change', begin);
begin();
