// Radar-Hochrechnung (Nowcasting) direkt im Browser – ohne Schlüssel, ohne Server.
//
// Reine Verschiebung (Advektion), wie sie Wetterdienste als Grundlage nutzen:
//  1. Bewegung: Das neueste Radarbild wird mit den Bildern von vor 10, 20 und 30 min verglichen
//     (Blockvergleich, wohin zieht welcher Teil eines Regengebiets?). Für die ersten Minuten zählt
//     das Mittel aller drei Schätzungen, ab +30 min allein das 30-min-Paar, dazwischen ein fließender
//     Übergang. Laut Nachprüfung mit echten Radarbildern (sieben Ausschnitte auf drei Kontinenten)
//     trifft das Mittel kurzfristig besser, das 30-min-Paar bei Schauern ab +30 min deutlich besser.
//  2. Verschiebung: Das neueste Bild wird entlang dieses Feldes in die Zukunft geschoben (Rückwärts-
//     Trajektorien) – scharf, im Radar-Look, Stärke und Fläche bleiben, wie sie sind.
//  Bewusst weggelassen: Fortschreiben von Wachstum/Abschwächung und ein Ausgleich für schrumpfende
//  Flächen. Beides hat in der Nachprüfung kräftigen Regen stark übertrieben (≥ 35 dBZ bis zum
//  Zehnfachen der beobachteten Fläche) und die Trefferquote kaum verbessert. Ebenso kein Einblenden
//  des Wettermodells: Bis +90 min bringt es kaum Treffer, macht das Bild aber fleckig und blass.
//
// Der Rechenkern arbeitet auf reinen Arrays und ist ohne Browser testbar (tests/nowcast.test.mjs);
// im Browser rechnet er in einem Web Worker (js/nowcast-worker.js), Bild für Bild auf Abruf.
import { TILE, dec, enc, SNOW, DBZ_BITS, dbzToRate, rateToDbz, rateOf, paintSmooth } from './radar-tiles.js';
import { rgbaToBlobUrl, revokeLater, smallDevice } from './util.js';
import { lon2px, lat2px, px2lon, px2lat, kmPerPx, lcg, smoothstep, parabolaMin, substeps, lastCell } from './math.js';
import { WET_DBZ } from './config/thresholds.js';
import { snowMostly, snowMajority } from './wx.js';
import { NOWCAST, NOISE, WORKER } from './config/tuning.js';
import { RV_STEP_S, RV_TILE } from './config/sources.js';
import { NOWCAST_STEP_MIN, TIMEOUT_MS } from './config/timing.js';
import { workerClient, workerFailure } from './worker-client.js';

export const CELL = NOWCAST.cell; // Pixel je Rasterzelle für die Bewegungsschätzung
/** Minuten je Einheit des Bewegungsfelds: der Abstand zweier Radarbilder */
const FIELD_MIN = RV_STEP_S / 60;
/** Teilschritt der Zugbahn (Einheit des Bewegungsfelds): der Rechenschritt der Hochrechnung */
const SUB = NOWCAST_STEP_MIN / FIELD_MIN;
const SNOW_CELL = NOWCAST.snowCell;

// ---------------- Rechenkern ----------------

/** Zellraster der Intensität (≈ 1 je 10 dBZ) aus kodierten dBZ-Werten (radar-tiles.js) für die Bewegungsschätzung */
export function intensityGrid(vals, W, H, C = CELL) {
  const gw = Math.floor(W / C), gh = Math.floor(H / C);
  const g = new Float32Array(gw * gh);
  for (let y = 0; y < gh * C; y++) {
    const row = ((y / C) | 0) * gw;
    for (let x = 0; x < gw * C; x++) {
      const v = vals[y * W + x];
      if (v) g[row + ((x / C) | 0)] += Math.max(NOWCAST.minIntensity, dec(v) / NOWCAST.dbzDiv);
    }
  }
  const n = C * C;
  for (let i = 0; i < g.length; i++) g[i] /= n;
  return { g, gw, gh };
}

function downsample2(g, gw, gh) {
  const w = gw >> 1, h = gh >> 1, o = new Float32Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = 2 * y * gw + 2 * x;
    o[y * w + x] = (g[i] + g[i + 1] + g[i + gw] + g[i + gw + 1]) / 4;
  }
  return { g: o, gw: w, gh: h };
}

/** Mittlere absolute Abweichung zwischen B (neu) und um (dx,dy) verschobenem A (alt) im Fenster */
function cost(A, B, gw, gh, x0, y0, x1, y1, dx, dy) {
  let s = 0, n = 0;
  for (let y = y0; y < y1; y++) {
    const ya = y - dy;
    if (ya < 0 || ya >= gh) continue;
    for (let x = x0; x < x1; x++) {
      const xa = x - dx;
      if (xa < 0 || xa >= gw) continue;
      const b = B[y * gw + x], a = A[ya * gw + xa];
      if (a === 0 && b === 0) continue; // trockene Flächen zählen nicht
      s += Math.abs(b - a); n++;
    }
  }
  return n < NOWCAST.minSamples ? Infinity : s / n + NOWCAST.pathPenalty * (dx * dx + dy * dy) ** 0.5; // leichte Bevorzugung kleiner Wege
}

function bestShift(A, B, gw, gh, box, cx, cy, R) {
  let best = { dx: cx, dy: cy, c: Infinity };
  for (let dy = cy - R; dy <= cy + R; dy++) for (let dx = cx - R; dx <= cx + R; dx++) {
    const c = cost(A, B, gw, gh, box[0], box[1], box[2], box[3], dx, dy);
    if (c < best.c) best = { dx, dy, c };
  }
  return best;
}

/** Sub-Zellen-Genauigkeit per Parabel durch die Nachbarkosten */
function refine(A, B, gw, gh, box, s) {
  const c = (dx, dy) => cost(A, B, gw, gh, box[0], box[1], box[2], box[3], dx, dy);
  return { dx: s.dx + parabolaMin(c(s.dx - 1, s.dy), s.c, c(s.dx + 1, s.dy)), dy: s.dy + parabolaMin(c(s.dx, s.dy - 1), s.c, c(s.dx, s.dy + 1)) };
}

/**
 * Bewegungsfeld zwischen zwei Intensitätsrastern (A alt, B neu), Einheit: Zellen je Bildabstand.
 * Erst eine globale Verschiebung (grob, halbe Auflösung), dann lokale Fenster um diese herum.
 * @returns {{ ax0, ay0, step, nax, nay, u:Float32Array, v:Float32Array, global:{dx,dy}, valid:number }}
 */
export function estimateMotion(A, B, gw, gh, { maxShift = NOWCAST.maxShift, win = NOWCAST.window, step = NOWCAST.step } = {}) {
  // global (halbe Auflösung)
  const a2 = downsample2(A, gw, gh), b2 = downsample2(B, gw, gh);
  const R2 = Math.max(2, Math.ceil(maxShift / 2));
  const g2 = bestShift(a2.g, b2.g, a2.gw, a2.gh, [0, 0, a2.gw, a2.gh], 0, 0, R2);
  let global = { dx: 0, dy: 0 };
  if (Number.isFinite(g2.c)) {
    const full = [0, 0, gw, gh];
    const g = bestShift(A, B, gw, gh, full, g2.dx * 2, g2.dy * 2, 2);
    global = refine(A, B, gw, gh, full, g);
  }
  // lokal – auf halber Auflösung (schnell genug fürs Handy), Ergebnis in volle Zellen umrechnen
  const s2 = Math.max(2, step >> 1), w2 = Math.max(4, win >> 1);
  const nax = Math.max(1, Math.ceil(a2.gw / s2)), nay = Math.max(1, Math.ceil(a2.gh / s2));
  const u = new Float32Array(nax * nay), v = new Float32Array(nax * nay), ok = new Uint8Array(nax * nay);
  const Rl = Math.max(2, Math.ceil(maxShift / NOWCAST.localDiv));
  const gx = Math.round(global.dx / 2), gy = Math.round(global.dy / 2);
  let valid = 0;
  for (let j = 0; j < nay; j++) for (let i = 0; i < nax; i++) {
    const cx = i * s2 + s2 / 2, cy = j * s2 + s2 / 2;
    const box = [Math.max(0, Math.round(cx - w2 / 2)), Math.max(0, Math.round(cy - w2 / 2)),
      Math.min(a2.gw, Math.round(cx + w2 / 2)), Math.min(a2.gh, Math.round(cy + w2 / 2))];
    let wet = 0;
    for (let y = box[1]; y < box[3]; y++) for (let x = box[0]; x < box[2]; x++) if (b2.g[y * a2.gw + x] > NOWCAST.wetCell) wet++;
    if (wet < (box[2] - box[0]) * (box[3] - box[1]) * NOWCAST.wetShare) continue;
    const sh = bestShift(a2.g, b2.g, a2.gw, a2.gh, box, gx, gy, Rl);
    if (!Number.isFinite(sh.c)) continue;
    const r = refine(a2.g, b2.g, a2.gw, a2.gh, box, sh);
    const k = j * nax + i;
    u[k] = r.dx * 2; v[k] = r.dy * 2; ok[k] = 1; valid++;
  }
  // Lücken füllen: gewichtetes Mittel gültiger Nachbarn, sonst global
  const fu = new Float32Array(u), fv = new Float32Array(v);
  const sig2 = 2 * NOWCAST.fillSigma * NOWCAST.fillSigma;
  for (let j = 0; j < nay; j++) for (let i = 0; i < nax; i++) {
    const k = j * nax + i;
    if (ok[k]) continue;
    let su = 0, sv = 0, sw = 0;
    for (let jj = 0; jj < nay; jj++) for (let ii = 0; ii < nax; ii++) {
      const kk = jj * nax + ii;
      if (!ok[kk]) continue;
      const w = Math.exp(-((ii - i) ** 2 + (jj - j) ** 2) / sig2);
      su += w * u[kk]; sv += w * v[kk]; sw += w;
    }
    const wg = NOWCAST.globalPull; // schwacher Zug zur globalen Bewegung
    fu[k] = (su + wg * global.dx) / (sw + wg);
    fv[k] = (sv + wg * global.dy) / (sw + wg);
  }
  // glätten (3×3), Ausreißer dämpfen
  const su = new Float32Array(fu.length), sv = new Float32Array(fv.length);
  for (let j = 0; j < nay; j++) for (let i = 0; i < nax; i++) {
    let a = 0, b = 0, n = 0;
    for (let jj = Math.max(0, j - 1); jj <= Math.min(nay - 1, j + 1); jj++) for (let ii = Math.max(0, i - 1); ii <= Math.min(nax - 1, i + 1); ii++) {
      const w = ii === i && jj === j ? 2 : 1;
      a += w * fu[jj * nax + ii]; b += w * fv[jj * nax + ii]; n += w;
    }
    su[j * nax + i] = a / n; sv[j * nax + i] = b / n;
  }
  return { ax0: s2, ay0: s2, step: s2 * 2, nax, nay, u: su, v: sv, global, valid };
}

/** Geschwindigkeit (Zellen je Bildabstand) an beliebiger Stelle, bilinear zwischen den Ankerpunkten */
function velocity(f, x, y) {
  const fx = Math.max(0, Math.min(f.nax - 1, (x - f.ax0) / f.step));
  const fy = Math.max(0, Math.min(f.nay - 1, (y - f.ay0) / f.step));
  const i0 = Math.min(f.nax - 2, Math.floor(fx)), j0 = Math.min(f.nay - 2, Math.floor(fy));
  if (f.nax < 2 || f.nay < 2) {
    const k = Math.max(0, Math.min(f.nax - 1, Math.round(fx))) + Math.max(0, Math.min(f.nay - 1, Math.round(fy))) * f.nax;
    return [f.u[k], f.v[k]];
  }
  const tx = fx - i0, ty = fy - j0;
  const k = j0 * f.nax + i0;
  const lerp = (arr) => (arr[k] * (1 - tx) + arr[k + 1] * tx) * (1 - ty) + (arr[k + f.nax] * (1 - tx) + arr[k + f.nax + 1] * tx) * ty;
  return [lerp(f.u), lerp(f.v)];
}

/** Ruhendes Bewegungsfeld (kein Vergleichsbild) */
const stillField = () => ({ ax0: 0, ay0: 0, step: 1, nax: 1, nay: 1, u: new Float32Array(1), v: new Float32Array(1), global: { dx: 0, dy: 0 }, valid: 0 });

/** Gewichtete Summe von Bewegungsfeldern gleicher Anordnung: [{ f, s }] */
function sumFields(fs) {
  const f0 = fs[0].f, u = new Float32Array(f0.u.length), v = new Float32Array(f0.v.length);
  const global = { dx: 0, dy: 0 };
  let valid = 0;
  for (const { f, s } of fs) {
    for (let k = 0; k < u.length; k++) { u[k] += f.u[k] * s; v[k] += f.v[k] * s; }
    global.dx += f.global.dx * s; global.dy += f.global.dy * s; valid += f.valid;
  }
  return { ...f0, u, v, global, valid };
}

/**
 * Bewegungsfelder aus mehreren Bildpaaren (jeweils älteres Bild -> neuestes). Einheit: Zellen je FIELD_MIN.
 * Gesucht wird je Paar bis NOWCAST.maxSpeedKmh.
 * @param B     Intensitätsraster des neuesten Bildes
 * @param olds  [{ g, ago }] ältere Intensitätsraster, ago = Abstand zum neuesten in Minuten
 * @param kmPx  Kilometer je Pixel
 * @returns {{ short, long }} short: Mittel aller Paare (für die ersten Minuten),
 *          long: Paar mit dem größten Abstand, sofern ≥ NOWCAST.longFromMin (sonst wie short)
 */
function motionFromPairs(B, olds, gw, gh, kmPx) {
  if (!olds.length) { const f = stillField(); return { short: f, long: f }; }
  const fs = olds.map(({ g, ago }) => ({ ago, f: estimateMotion(g, B, gw, gh, { maxShift: Math.ceil((NOWCAST.maxSpeedKmh * (ago / 60)) / kmPx / CELL) }) }));
  const short = sumFields(fs.map(({ f, ago }) => ({ f, s: FIELD_MIN / ago / fs.length })));
  const far = fs.reduce((a, b) => (b.ago > a.ago ? b : a));
  return { short, long: far.ago >= NOWCAST.longFromMin ? sumFields([{ f: far.f, s: FIELD_MIN / far.ago }]) : short };
}

/** Anteil der kurzfristigen Bewegungsschätzung: bis shortUntilMin ganz, ab longFromLeadMin nicht mehr, dazwischen fließend */
const { shortUntilMin: SHORT_UNTIL, longFromLeadMin: LONG_FROM } = NOWCAST;
export const shortWeight = (lead) => Math.max(0, Math.min(1, (LONG_FROM - lead) / (LONG_FROM - SHORT_UNTIL)));

/**
 * Rückwärts-Trajektorien (semi-Lagrange), schrittweise: Für jede Zelle, von wo das Regenelement kam.
 * Vorlaufzeiten werden in Teilschritten von höchstens maxSub erreicht (Einheit des Bewegungsfelds);
 * ein Sprung zurück beginnt von vorn. Bei Vielfachen von maxSub ist das Ergebnis unabhängig davon,
 * in welcher Reihenfolge die Vorlaufzeiten abgefragt werden.
 */
export function trajectory(field, gw, gh, maxSub) {
  const n = gw * gh;
  let px, py, t;
  const reset = () => {
    px = new Float32Array(n); py = new Float32Array(n); t = 0;
    for (let y = 0; y < gh; y++) for (let x = 0; x < gw; x++) { px[y * gw + x] = x + 0.5; py[y * gw + x] = y + 0.5; }
  };
  reset();
  return {
    /** Verschiebung (Zellen) bis Vorlaufzeit L: { dx, dy } */
    to(L) {
      if (L < t) reset();
      const steps = substeps(L - t, maxSub);
      const h = steps > 0 ? (L - t) / steps : 0;
      for (let s = 0; s < steps; s++) {
        for (let k = 0; k < n; k++) {
          const [u, v] = velocity(field, px[k], py[k]);
          px[k] -= u * h; py[k] -= v * h;
        }
      }
      t = L;
      const dx = new Float32Array(n), dy = new Float32Array(n);
      for (let y = 0; y < gh; y++) for (let x = 0; x < gw; x++) {
        const k = y * gw + x;
        dx[k] = x + 0.5 - px[k]; dy[k] = y + 0.5 - py[k];
      }
      return { dx, dy };
    },
  };
}

let DX = 0, DY = 0; // Ergebnis von dispAt
/** Verschiebung (Zellen) an Pixelposition, bilinear zwischen den Zellmitten -> DX, DY (gemeinsame Ablage: nicht verschachtelt aufrufen) */
function dispAt(disp, gw, gh, C, x, y) {
  const fy = Math.max(0, Math.min(lastCell(gh), (y + 0.5) / C - 0.5)), fx = Math.max(0, Math.min(lastCell(gw), (x + 0.5) / C - 0.5));
  const j0 = Math.floor(fy), ty = fy - j0, j1 = Math.min(gh - 1, j0 + 1);
  const i0 = Math.floor(fx), tx = fx - i0, i1 = Math.min(gw - 1, i0 + 1);
  const k00 = j0 * gw + i0, k01 = j0 * gw + i1, k10 = j1 * gw + i0, k11 = j1 * gw + i1;
  const { dx, dy } = disp;
  DX = (dx[k00] * (1 - tx) + dx[k01] * tx) * (1 - ty) + (dx[k10] * (1 - tx) + dx[k11] * tx) * ty;
  DY = (dy[k00] * (1 - tx) + dy[k01] * tx) * (1 - ty) + (dy[k10] * (1 - tx) + dy[k11] * tx) * ty;
}
/** Wolkige Struktur (fraktales Rauschen 0…1), damit Modellregen wie Radarzellen aussieht */
export function cellNoise(gw, gh, seed = 1) {
  const rnd = lcg(seed);
  const out = new Float32Array(gw * gh);
  let amp = 1, total = 0;
  for (const wl of NOISE.octaves) {
    const nx = Math.ceil(gw / wl) + 2, ny = Math.ceil(gh / wl) + 2;
    const lat = new Float32Array(nx * ny).map(rnd);
    for (let y = 0; y < gh; y++) {
      const fy = y / wl, j = Math.floor(fy), ty = fy - j, sy = smoothstep(ty);
      for (let x = 0; x < gw; x++) {
        const fx = x / wl, i = Math.floor(fx), tx = fx - i, sx = smoothstep(tx);
        const k = j * nx + i;
        out[y * gw + x] += amp * ((lat[k] * (1 - sx) + lat[k + 1] * sx) * (1 - sy) + (lat[k + nx] * (1 - sx) + lat[k + nx + 1] * sx) * sy);
      }
    }
    total += amp; amp *= NOISE.decay;
  }
  for (let i = 0; i < out.length; i++) out[i] /= total;
  return out;
}

// Schnee oder Regen hängt an der Temperatur, also am Ort, nicht am wandernden Niederschlagsgebiet
// (RainViewer ordnet ortsfest zu; ein Abgleich 15:50 -> 16:50 ergab mit mitwanderndem Merkmal nur
// 85 %, ortsfest 100 % Übereinstimmung). Deshalb ein ortsfestes Schnee-Raster aus dem neuesten Bild.
/**
 * Schneeanteil je Zelle (SNOW_CELL Pixel) unter den Niederschlagspixeln des neuesten Bildes;
 * Zellen ohne Niederschlag übernehmen den Anteil ihrer Nachbarn, sonst −1 (unbekannt).
 */
export function snowGrid(vals, W, H) {
  const sw = Math.ceil(W / SNOW_CELL), sh = Math.ceil(H / SNOW_CELL), n = sw * sh;
  const s = new Float32Array(n), c = new Float32Array(n);
  for (let y = 0; y < H; y++) {
    const r = ((y / SNOW_CELL) | 0) * sw;
    for (let x = 0; x < W; x++) {
      const v = vals[y * W + x];
      if (!v) continue;
      const k = r + ((x / SNOW_CELL) | 0);
      c[k]++; if (v >= SNOW) s[k]++;
    }
  }
  const f = new Float32Array(n).fill(-1);
  for (let k = 0; k < n; k++) if (c[k] >= NOWCAST.snowMinPx) f[k] = s[k] / c[k];
  for (let pass = 0; pass < NOWCAST.snowFillPasses; pass++) { // Lücken von den Nachbarn füllen
    const add = [];
    for (let j = 0; j < sh; j++) for (let i = 0; i < sw; i++) {
      const k = j * sw + i;
      if (f[k] >= 0) continue;
      let t = 0, m = 0;
      for (const [di, dj] of [[-1, 0], [1, 0], [0, -1], [0, 1]]) {
        const ii = i + di, jj = j + dj;
        if (ii >= 0 && jj >= 0 && ii < sw && jj < sh && f[jj * sw + ii] >= 0) { t += f[jj * sw + ii]; m++; }
      }
      if (m) add.push(k, t / m);
    }
    if (!add.length) break;
    for (let a = 0; a < add.length; a += 2) f[add[a]] = add[a + 1];
  }
  return { f, sw, sh };
}

/** Steht im Quadrat ab (x0, y0) mit Seite size fest, ob es schneit oder regnet – ohne das mitwandernde Merkmal? */
function snowKnown(vals, W, H, x0, y0, size) {
  if (!vals.some((v) => v >= SNOW)) return true; // nirgends Schnee: Es kann auch keiner heranziehen
  const g = snowGrid(vals, W, H), cell = (v, max) => Math.max(0, Math.min(max, Math.floor(v / SNOW_CELL)));
  for (let j = cell(y0, g.sh - 1); j <= cell(y0 + size, g.sh - 1); j++) {
    for (let i = cell(x0, g.sw - 1); i <= cell(x0 + size, g.sw - 1); i++) if (g.f[j * g.sw + i] < 0) return false;
  }
  return true;
}

/**
 * Ein Bild der Hochrechnung (kodierte dBZ-Werte): das neueste Radarbild, entlang der Zugbahn verschoben.
 * @param o.vals  neuestes Radarbild (kodiert), W×H
 * @param o.disp  Verschiebung für diese Vorlaufzeit (Zellen)
 * @param o.snow  ortsfestes Schnee-Raster (snowGrid) oder null: dann wandert das Merkmal mit
 */
export function forecastFrame({ vals, W, H, gw, gh, C = CELL, disp, snow = null }) {
  const out = new Uint8Array(W * H);
  for (let y = 0; y < H; y++) {
    const srow = snow ? ((y / SNOW_CELL) | 0) * snow.sw : 0;
    for (let x = 0; x < W; x++) {
      dispAt(disp, gw, gh, C, x, y);
      const sx = Math.round(x - DX * C), sy = Math.round(y - DY * C);
      const v = sx >= 0 && sy >= 0 && sx < W && sy < H ? vals[sy * W + sx] : 0;
      if (!v) continue;
      let sn = v >= SNOW;
      if (snow) { const q = snow.f[srow + ((x / SNOW_CELL) | 0)]; if (q >= 0) sn = snowMostly(q); }
      out[y * W + x] = (v & DBZ_BITS) | (sn ? SNOW : 0);
    }
  }
  return out;
}

/** Pixel je Feld der groben Schnee-Maske (für die Schneeflocken auf der Karte) */
export const SNOW_MASK = NOWCAST.snowMask;
/** Grobe Schnee-Maske: 1, wo die Mitte eines SNOW_MASK×SNOW_MASK-Feldes Schnee zeigt */
export function snowMask(vals, W, H, S = SNOW_MASK) {
  const w = Math.ceil(W / S), h = Math.ceil(H / S), data = new Uint8Array(w * h);
  for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
    const y = Math.min(H - 1, j * S + (S >> 1)), x = Math.min(W - 1, i * S + (S >> 1));
    data[j * w + i] = vals[y * W + x] >= SNOW ? 1 : 0;
  }
  return { w, h, data };
}

/**
 * Vorbereitung einer Hochrechnung: Bewegungsfeld und ortsfestes Schnee-Raster.
 * @param o.cur   neuestes Radarbild (kodiert), W×H
 * @param o.olds  [{ vals, ago }] ältere Bilder desselben Ausschnitts, ago in Minuten
 * @param o.kmPx  Kilometer je Pixel
 */
export function prepareNowcast({ cur, olds, W, H, kmPx }) {
  const B = intensityGrid(cur, W, H);
  const { gw, gh } = B;
  const { short, long } = motionFromPairs(B.g, olds.map((o) => ({ g: intensityGrid(o.vals, W, H).g, ago: o.ago })), gw, gh, kmPx);
  // Teilschritte von NOWCAST_STEP_MIN (Bewegungsfelder je FIELD_MIN)
  return {
    cur, W, H, gw, gh, field: short, fieldLong: long, snow: snowGrid(cur, W, H),
    traj: trajectory(short, gw, gh, SUB), trajLong: long === short ? null : trajectory(long, gw, gh, SUB),
  };
}

/** Verschiebung für eine Vorlaufzeit (Minuten): Übergang von der kurz- zur langfristigen Bewegungsschätzung */
function displacementAt(p, lead) {
  const w = p.trajLong ? shortWeight(lead) : 1, L = lead / FIELD_MIN;
  if (w === 1) return p.traj.to(L);
  if (w === 0) return p.trajLong.to(L);
  const a = p.traj.to(L), b = p.trajLong.to(L);
  for (let k = 0; k < a.dx.length; k++) { a.dx[k] = w * a.dx[k] + (1 - w) * b.dx[k]; a.dy[k] = w * a.dy[k] + (1 - w) * b.dy[k]; }
  return a;
}

/**
 * Fremde Vorhersage einmischen (DWD, js/dwd-radar.js): Gewicht w8 (0–255), gemischt wird die Regenstärke.
 * Regen oder Schnee: ortsfestes Schnee-Raster an der Stelle, sonst wie der eigene Wert.
 */
export function mixCoded(ours, theirs, w8, snowQ) {
  if (!w8) return ours;
  const w = w8 / 255, r = w * rateOf(theirs) + (1 - w) * rateOf(ours);
  const v = r > 0 ? enc(rateToDbz(r)) : 0;
  return v && (v | ((snowQ >= 0 ? snowMostly(snowQ) : ours >= SNOW) ? SNOW : 0));
}
const snowQAt = (snow, x, y) => (snow ? snow.f[((y / SNOW_CELL) | 0) * snow.sw + ((x / SNOW_CELL) | 0)] : -1);

/**
 * Ein Bild der Hochrechnung für eine Vorlaufzeit (Minuten), kodierte dBZ-Werte.
 * ext: { vals, w } fremde Vorhersage für denselben Ausschnitt (W×H) oder null
 */
export function nowcastFrame(p, lead, ext = null) {
  const out = forecastFrame({ vals: p.cur, W: p.W, H: p.H, gw: p.gw, gh: p.gh, disp: displacementAt(p, lead), snow: p.snow });
  if (ext) for (let i = 0; i < out.length; i++) if (ext.w[i]) out[i] = mixCoded(out[i], ext.vals[i], ext.w[i], snowQAt(p.snow, i % p.W, (i / p.W) | 0));
  return out;
}

// ---------------- Zwischenbilder (5 min) zwischen zwei Messungen ----------------

/** Bewegungsfeld in Gegenrichtung (für das Zurückschieben des späteren Bildes) */
const reverseField = (f) => ({ ...f, u: f.u.map((x) => -x), v: f.v.map((x) => -x) });

/**
 * Zwischenbild in der Mitte zwischen zwei Radarbildern a und b (10 min später), kodierte dBZ-Werte:
 * a 5 min vorwärts und b 5 min rückwärts entlang der Zugbahn verschoben, dann gemittelt (wo nur eines
 * Niederschlag zeigt, gilt dieses). So wandern Regengebiete flüssig, statt zu springen. Regen oder Schnee
 * ortsfest wie im späteren Bild.
 */
export function interpolateFrame(p, a, b) {
  const { W, H, gw, gh } = p;
  const half = 0.5; // Mitte zwischen den beiden Bildern (Einheit des Bewegungsfelds = ihr Abstand)
  p.half ??= {
    fwd: trajectory(p.field, gw, gh, half).to(half),
    back: trajectory(reverseField(p.field), gw, gh, half).to(half),
  };
  const snow = snowGrid(b, W, H);
  const fa = forecastFrame({ vals: a, W, H, gw, gh, disp: p.half.fwd, snow });
  const fb = forecastFrame({ vals: b, W, H, gw, gh, disp: p.half.back, snow });
  const out = new Uint8Array(W * H);
  for (let i = 0; i < out.length; i++) {
    const va = fa[i], vb = fb[i];
    if (va && vb) out[i] = Math.round(((va & DBZ_BITS) + (vb & DBZ_BITS)) / 2) | (vb & SNOW);
    else out[i] = va || vb;
  }
  return out;
}

/** Wie interpolateFrame, aber fertig eingefärbt (RGBA) und mit grober Schnee-Maske */
export function renderInterFrame(p, a, b) {
  const vals = interpolateFrame(p, a, b);
  return { rgba: paintSmooth(vals, p.W, p.H), mask: snowMask(vals, p.W, p.H) };
}

// Ab WET_DBZ (js/config/thresholds.js) zählt ein Pixel als Niederschlag am Boden (schwächere Echos verdunsten oft vorher)

/**
 * Hochrechnung an einem Ort (für „Regen in X Minuten“): je Vorlaufzeit, wie viel des Kreises um
 * (x, y) mit Radius r Pixel nass ist, die mittlere Rate der nassen Pixel (mm/h), der Spitzenwert und
 * ob es überwiegend Schnee ist. Gleiche Verschiebung und Schnee-Zuordnung wie nowcastFrame.
 * @returns [{ lead, cover:0…1, rate, peak, snow }]
 */
export function pointSeries(p, x, y, leads, r, ext = null) {
  const { W, H, cur, gw, gh, snow } = p;
  const x0 = Math.max(0, Math.floor(x - r)), x1 = Math.min(W - 1, Math.ceil(x + r));
  const y0 = Math.max(0, Math.floor(y - r)), y1 = Math.min(H - 1, Math.ceil(y + r));
  return leads.map((lead, li) => {
    const disp = lead > 0 ? displacementAt(p, lead) : null, e = ext?.frames[li];
    let n = 0, wet = 0, sum = 0, peak = 0, sn = 0;
    for (let yy = y0; yy <= y1; yy++) for (let xx = x0; xx <= x1; xx++) {
      if ((xx - x) ** 2 + (yy - y) ** 2 > r * r) continue;
      n++;
      let sx = xx, sy = yy;
      if (disp) { dispAt(disp, gw, gh, CELL, xx, yy); sx = Math.round(xx - DX * CELL); sy = Math.round(yy - DY * CELL); }
      let v = sx >= 0 && sy >= 0 && sx < W && sy < H ? cur[sy * W + sx] : 0;
      if (e) { const k = (yy - ext.y) * ext.W + (xx - ext.x); v = mixCoded(v, e.vals[k], e.w[k], snowQAt(snow, xx, yy)); }
      const dbz = dec(v);
      if (!v || dbz < WET_DBZ) continue;
      const rate = dbzToRate(dbz);
      wet++; sum += rate; if (rate > peak) peak = rate;
      const q = snow ? snow.f[((yy / SNOW_CELL) | 0) * snow.sw + ((xx / SNOW_CELL) | 0)] : -1;
      if (q >= 0 ? snowMostly(q) : v >= SNOW) sn++;
    }
    return { lead, cover: n ? wet / n : 0, rate: wet ? sum / wet : 0, peak, snow: wet > 0 && snowMajority(sn, wet) };
  });
}

/** Wie nowcastFrame, aber fertig eingefärbt (RGBA) und mit grober Schnee-Maske */
export function renderNowcastFrame(p, lead, ext = null) {
  const vals = nowcastFrame(p, lead, ext);
  return { rgba: paintSmooth(vals, p.W, p.H), mask: snowMask(vals, p.W, p.H) };
}

// ---------------- Browser: Rechnen im Hintergrund (Web Worker) ----------------

// Zeitlimit je Anfrage: hängt der Worker, startet er neu, zuletzt rechnet der Hauptthread
const PREPARE_TIMEOUT = TIMEOUT_MS.ncPrepare, ASK_TIMEOUT = TIMEOUT_MS.ncAsk;
const client = workerClient(() => (typeof Worker === 'undefined' ? null : new Worker(new URL('./nowcast-worker.js', import.meta.url), { type: 'module' })), WORKER.strikes);
if (globalThis.document) {
  if (document.hidden) client.pause();
  document.addEventListener('visibilitychange', () => (document.hidden ? client.pause() : client.resume()));
}
const ask = client.ask;
let seq = 0;

/**
 * Fremde Vorhersage (DWD) für die Anfragen ans Rechenwerk: je Bild der ganze Ausschnitt, je Ortsverlauf nur das
 * Quadrat um den Kreis. ext(lead, { z, px0, py0, W, H }) -> Promise<{ vals, w }|null>; geo: { z, px0, py0 } des Ausschnitts.
 */
function extFor(ext, geo, W, H) {
  if (!ext) return { frame: async () => null, series: async () => null };
  return {
    frame: (lead) => ext(lead, { ...geo, W, H }).catch(() => null),
    async series(x, y, leads, r) {
      const x0 = Math.max(0, Math.floor(x - r)), x1 = Math.min(W - 1, Math.ceil(x + r));
      const y0 = Math.max(0, Math.floor(y - r)), y1 = Math.min(H - 1, Math.ceil(y + r));
      const rect = { z: geo.z, px0: geo.px0 + x0, py0: geo.py0 + y0, W: x1 - x0 + 1, H: y1 - y0 + 1 };
      const frames = await Promise.all(leads.map((l) => (l > 0 ? ext(l, rect).catch(() => null) : null)));
      return frames.some(Boolean) ? { x: x0, y: y0, W: rect.W, frames } : null;
    },
  };
}
const extBuffers = (e) => (e?.frames ? e.frames.filter(Boolean).flatMap((f) => [f.vals.buffer, f.w.buffer]) : e ? [e.vals.buffer, e.w.buffer] : []);

/** Rechenwerk: Worker, sonst Hauptthread. frame(lead) -> { url, mask } */
async function createEngine(job, signal, extSrc = extFor(null)) {
  const transfer = [job.cur.buffer, ...job.olds.map((o) => o.vals.buffer)];
  const id = ++seq;
  try {
    const r = ask({ type: 'prepare', id, ...job }, transfer, PREPARE_TIMEOUT);
    if (r) {
      const { field } = await r;
      let gone = false;
      return {
        field,
        async frame(lead) {
          if (gone) return null;
          const ext = await extSrc.frame(lead);
          const f = await ask({ type: 'frame', id, lead, ext }, extBuffers(ext), ASK_TIMEOUT);
          if (!f) throw workerFailure();
          return { url: f.blob ? URL.createObjectURL(f.blob) : await rgbaToBlobUrl(f.rgba, job.W, job.H), mask: f.mask };
        },
        async inter(a, b) {
          if (gone) return null;
          const f = await ask({ type: 'inter', id, a, b }, [a.buffer, b.buffer], ASK_TIMEOUT);
          if (!f) throw workerFailure();
          return { url: f.blob ? URL.createObjectURL(f.blob) : await rgbaToBlobUrl(f.rgba, job.W, job.H), mask: f.mask };
        },
        async series(x, y, leads, r) {
          if (gone) return null;
          const ext = await extSrc.series(x, y, leads, r);
          const s = await ask({ type: 'series', id, x, y, leads, r, ext }, extBuffers(ext), ASK_TIMEOUT);
          if (!s) throw workerFailure();
          return s.series;
        },
        drop() { gone = true; client.post({ type: 'drop', id }); },
      };
    }
  } catch (e) {
    if (!e.worker) throw e;
    // Daten sind an den ausgefallenen Worker übergeben worden: neu laden (Kacheln liegen im Zwischenspeicher)
    throw Object.assign(new Error('neu versuchen'), { retry: true });
  }
  if (signal?.aborted) throw new DOMException('abgebrochen', 'AbortError');
  const p = prepareNowcast(job);
  return {
    field: p.field,
    async frame(lead) {
      const r = renderNowcastFrame(p, lead, await extSrc.frame(lead));
      return { url: await rgbaToBlobUrl(r.rgba, job.W, job.H), mask: r.mask };
    },
    async inter(a, b) {
      const r = renderInterFrame(p, a, b);
      return { url: await rgbaToBlobUrl(r.rgba, job.W, job.H), mask: r.mask };
    },
    async series(x, y, leads, r) { return pointSeries(p, x, y, leads, r, await extSrc.series(x, y, leads, r)); },
    drop() {},
  };
}

// ---------------- Browser: Kacheln laden und Hochrechnung bauen ----------------

/** Weniger Kacheln auf schwächeren Geräten (Speicher, Rechenzeit) */
const maxNowcastTiles = () => (smallDevice(NOWCAST.tiles.smallDevice) ? NOWCAST.tiles.small : NOWCAST.tiles.large);

/** Zoom, in dem die Hochrechnung rechnet: Kartenzoom, begrenzt auf die Radarkacheln */
export const nowcastZoom = (zoom) => Math.max(NOWCAST.minZoom, Math.min(RV_TILE.maxZoom, Math.round(zoom)));

/** Kachelbereich [t0, t1) für den Pixelbereich [p0, p1], höchstens max Kacheln, mittig gekürzt */
export function tileSpan(p0, p1, max, limit = Infinity) {
  let t0 = Math.floor(p0 / TILE), t1 = Math.ceil(p1 / TILE);
  if (t1 - t0 > max) {
    t0 = Math.round((p0 + p1) / 2 / TILE - max / 2);
    t1 = t0 + max;
  }
  if (t0 < 0) { t1 = Math.min(limit, t1 - t0); t0 = 0; }
  if (t1 > limit) { t0 = Math.max(0, t0 - (t1 - limit)); t1 = limit; }
  return [t0, t1];
}

/** Ältere Bilder für die Bewegungsschätzung: die (bis zu) NOWCAST.pairs.count vorigen im Abstand von minMin–maxMin */
export function pickPairs(past) {
  const last = past.at(-1), { minMin, maxMin, count } = NOWCAST.pairs;
  // nur Abstände im Takt des Bewegungsfelds (10, 20, 30 min – so ist sie nachgeprüft), auch bei 5-min-Bildern (DWD)
  return past.slice(0, -1).filter((p) => { const a = last.time - p.time; return a >= minMin * 60 && a <= maxMin * 60 && !(a % (FIELD_MIN * 60)); }).slice(-count)
    .map((p) => ({ ...p, ago: (last.time - p.time) / 60 }));
}

/** Kacheln eines Bildes für den Bereich laden; part { i0, i1, j0, j1 } (Kachelindizes im Bereich, einschließlich): nur
 *  diese, der Rest bleibt trocken */
async function loadRegion(loadTile, path, z, tx0, ty0, nx, ny, signal, part = null) {
  const W = nx * TILE, H = ny * TILE;
  const vals = new Uint8Array(W * H);
  const n = 2 ** z;
  let loaded = 0;
  const jobs = [];
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    const ty = ty0 + j;
    if (ty < 0 || ty >= n || (part && (i < part.i0 || i > part.i1 || j < part.j0 || j > part.j1))) continue;
    const tx = (((tx0 + i) % n) + n) % n;
    jobs.push(loadTile(path, z, tx, ty).then((t) => {
      if (!t) return;
      loaded++;
      for (let r = 0; r < TILE; r++) vals.set(t.subarray(r * TILE, (r + 1) * TILE), (j * TILE + r) * W + i * TILE);
    }));
  }
  await Promise.all(jobs);
  if (signal?.aborted) throw new DOMException('abgebrochen', 'AbortError');
  return { vals, W, H, loaded, total: jobs.length };
}

/**
 * Kacheln, die die Hochrechnung für den Ausschnitt view braucht: Zoomstufe z, Bereich (Ausschnitt mit Rand)
 * tx0 … tx0 + nx − 1, ty0 … ty0 + ny − 1, Bilder [neuestes, …pickPairs]
 */
export function nowcastRegion(past, view, zoom, maxTiles = maxNowcastTiles()) {
  const z = nowcastZoom(zoom);
  const latC = (view.s + view.n) / 2, kmPx = kmPerPx(latC, z);
  const { km, minPx, maxPx } = NOWCAST.margin;
  const margin = Math.min(maxPx, Math.max(minPx, Math.round(km / kmPx)));
  const [tx0, tx1] = tileSpan(lon2px(view.w, z) - margin, lon2px(view.e, z) + margin, maxTiles);
  const [ty0, ty1] = tileSpan(lat2px(view.n, z) - margin, lat2px(view.s, z) + margin, maxTiles, 2 ** z);
  return { z, kmPx, tx0, ty0, nx: tx1 - tx0, ny: ty1 - ty0, pairs: pickPairs(past) };
}

/** Kacheln des Ausschnitts (mit Rand für hereinziehende Niederschläge, NOWCAST.margin) laden und das Rechenwerk vorbereiten.
 *  still(vals, W, H, px0, py0): Genügt das neueste Bild (ohne Zugrichtung)? Dann werden die älteren gar nicht geladen */
async function prepareRegion({ loadTile, past, view, zoom, signal, maxTiles, ext = null, still = null }) {
  const last = past.at(-1);
  if (!last) throw new Error('keine Radarbilder');
  const { z, kmPx, tx0, ty0, nx, ny, pairs: older } = nowcastRegion(past, view, zoom, maxTiles);
  const load = (p, part = null) => loadRegion(loadTile, p.path, z, tx0, ty0, nx, ny, signal, part);
  const newest = load(last);
  let pairs = older;
  if (still) { const c = await newest; if (c.loaded && still(c.vals, c.W, c.H, tx0 * TILE, ty0 * TILE)) pairs = []; }
  const [cur, ...olds] = await Promise.all([newest, ...pairs.map(load)]);
  if (!cur.loaded) throw new Error('Radarkacheln nicht lesbar');
  const { W, H } = cur;
  const job = { cur: cur.vals, olds: olds.flatMap((o, i) => (o.loaded ? [{ vals: o.vals, ago: pairs[i].ago }] : [])), W, H, kmPx };
  let engine;
  try {
    engine = await createEngine(job, signal, extFor(ext, { z, px0: tx0 * TILE, py0: ty0 * TILE }, W, H));
  } catch (e) {
    if (!e.retry) throw e;
    return prepareRegion({ loadTile, past, view, zoom, signal, maxTiles, ext, still });
  }
  if (signal?.aborted) { engine.drop(); throw new DOMException('abgebrochen', 'AbortError'); }
  return { engine, z, last, W, H, kmPx, px0: tx0 * TILE, py0: ty0 * TILE, nx, ny, load, complete: cur.loaded === cur.total };
}

/** Winziger Ausschnitt um einen Ort (den Rand legt nowcastRegion darum) */
const pointView = (lat, lon) => { const d = NOWCAST.point.viewDeg; return { s: lat - d, n: lat + d, w: lon - d, e: lon + d }; };
/** Kacheln für pointNowcast an diesem Ort: { z, tx0, ty0, nx, ny } */
export const pointRegion = (lat, lon) => nowcastRegion([{ time: 0 }], pointView(lat, lon), NOWCAST.point.zoom, NOWCAST.point.maxTiles);
/** Rechenwerk schon starten, während die Radarbilder noch laden */
export const warmNowcast = () => client.warm();

/**
 * Hochrechnung an einem Ort (für „Regen in X Minuten“).
 * @param o.leads    Vorlaufzeiten in Minuten ab dem neuesten Radarbild (0 = das Bild selbst)
 * @param o.radiusKm Kreis um den Ort, über den gemittelt wird
 * @param o.nearKm   Umkreis für „Regen in der Nähe“ (nur im neuesten Bild)
 * @param o.ext      fremde Vorhersage (DWD, js/dwd-radar.js: ext) oder null
 * @returns { t0, steps: pointSeries(…), near: 0…1 nasser Anteil im Umkreis }
 */
export async function pointNowcast(o, retry = true) {
  const P = NOWCAST.point;
  const { loadTile, past, lat, lon, leads, signal, radiusKm = P.radiusKm, nearKm = P.nearKm, zoom = P.zoom, ext = null } = o;
  const view = pointView(lat, lon);
  // Zählt am Ort allein die fremde Vorhersage (ganz im DWD-Gebiet), ginge die Zugrichtung nur noch in „Regen oder
  // Schnee“ ein, und das auch nur, wo das ortsfeste Schnee-Raster nichts weiß (mixCoded). Ändert sie sicher nichts,
  // die älteren Bilder gar nicht erst laden und rechnen
  const { z, kmPx } = nowcastRegion(past, view, zoom, P.maxTiles), rad = Math.max(P.minRadiusPx, radiusKm / kmPx), size = Math.ceil(2 * rad) + 2;
  const rect = { z, px0: Math.floor(lon2px(lon, z) - rad), py0: Math.floor(lat2px(lat, z) - rad), W: size, H: size };
  const still = ext?.alone && await ext.alone(rect, leads).catch(() => false) ? (vals, W, H, px0, py0) => snowKnown(vals, W, H, rect.px0 - px0, rect.py0 - py0, size) : null;
  const r = await prepareRegion({ loadTile, past, view, zoom, signal, maxTiles: P.maxTiles, ext, still });
  // fehlt eine Kachel des neuesten Bildes, wäre der Ort dort scheinbar trocken: lieber keine Aussage
  if (!r.complete) { r.engine.drop(); throw new Error('Radarkacheln unvollständig'); }
  try {
    const x = lon2px(lon, r.z) - r.px0, y = lat2px(lat, r.z) - r.py0;
    const steps = await r.engine.series(x, y, leads, rad);
    const [near] = await r.engine.series(x, y, [0], nearKm / r.kmPx);
    return { t0: r.last.time, steps, near: near.cover };
  } catch (e) {
    // Worker ausgefallen oder Zeitlimit: einmal neu, dann im Hauptthread
    if (e?.worker && retry) return pointNowcast(o, false);
    throw e;
  } finally {
    r.engine.drop();
  }
}

/**
 * Baut eine Hochrechnung für den Kartenausschnitt.
 * @param o.loadTile (path, z, x, y) => Promise<Uint8Array|null> – kodierte dBZ-Kachel (radar-tiles.js)
 * @param o.past     Radarbilder [{ time, path }] aufsteigend
 * @param o.view     { s, w, n, e } sichtbarer Ausschnitt
 * @param o.zoom     Kartenzoom
 * @param o.leads    Vorlaufzeiten in Minuten (aufsteigend)
 * @param o.maxTiles Kacheln je Richtung höchstens
 * @param o.ext      fremde Vorhersage (DWD, js/dwd-radar.js: ext) oder null: im DWD-Gebiet gilt sie
 */
export async function buildNowcast({ loadTile, past, view, zoom, leads, signal, maxTiles = maxNowcastTiles(), ext = null }) {
  const { engine, z, last, W, H, px0, py0, nx, ny, load } = await prepareRegion({ loadTile, past, view, zoom, signal, maxTiles, ext });
  /** Kacheln des Bereichs, die der Ausschnitt v berührt (wie die Kachelebenen der Karte) */
  const partOf = (v) => {
    const cl = (k, m) => Math.max(0, Math.min(m - 1, k));
    const i0 = cl(Math.floor(lon2px(v.w, z) / TILE) - px0 / TILE, nx), i1 = cl(Math.floor(lon2px(v.e, z) / TILE) - px0 / TILE, nx);
    const j0 = cl(Math.floor(lat2px(v.n, z) / TILE) - py0 / TILE, ny), j1 = cl(Math.floor(lat2px(v.s, z) / TILE) - py0 / TILE, ny);
    return { i0, i1, j0, j1 };
  };
  const bounds = [[px2lat(py0 + H, z), px2lon(px0, z)], [px2lat(py0, z), px2lon(px0 + W, z)]];
  const urls = new Map(), masks = new Map(); // Schlüssel: Vorlaufzeit (Minuten) oder 'i:<Pfad a>' (Zwischenbild)
  return {
    z, t0: last.time, bounds, leads, field: engine.field, view,
    region: { s: bounds[0][0], w: bounds[0][1], n: bounds[1][0], e: bounds[1][1] },
    /** Blob-URL des Bildes für eine Vorlaufzeit (Minuten); wird erst bei Bedarf berechnet */
    frame(lead) {
      let u = urls.get(lead);
      if (!u) {
        if (!leads.includes(lead)) return Promise.resolve(null);
        u = engine.frame(lead).then((r) => { if (!r) return null; masks.set(lead, r.mask); return r.url; });
        u.catch(() => urls.delete(lead));
        urls.set(lead, u);
      }
      return u;
    },
    /**
     * Blob-URL des Zwischenbildes 5 min nach dem Radarbild a ({ time, path }), vor b (10 min später), für den Ausschnitt
     * v (Vorgabe: der, für den die Hochrechnung gebaut ist); lädt dafür nur die Kacheln, die v berührt – nicht den Rand
     * der Hochrechnung (schont die Abrufgrenze von RainViewer; meist liegen sie schon im Zwischenspeicher)
     */
    between(a, b, v = view) {
      const part = partOf(v), key = `i:${a.path}|${part.i0},${part.i1},${part.j0},${part.j1}`;
      let u = urls.get(key);
      if (!u) {
        u = Promise.all([load(a, part), load(b, part)]).then(([ra, rb]) => {
          if (!ra.loaded || !rb.loaded) return null;
          return engine.inter(ra.vals, rb.vals);
        }).then((r) => { if (!r) return null; masks.set(key, r.mask); masks.set('i:' + a.path, r.mask); return r.url; });
        u.catch(() => urls.delete(key));
        urls.set(key, u);
      }
      return u;
    },
    /** Schnee im berechneten Bild am Ort? key: Vorlaufzeit oder 'i:<Pfad>' (false, wenn außerhalb oder noch nicht berechnet) */
    snowAt(lead, lat, lon) {
      const m = masks.get(lead);
      if (!m) return false;
      const x = Math.floor((lon2px(lon, z) - px0) / SNOW_MASK), y = Math.floor((lat2px(lat, z) - py0) / SNOW_MASK);
      return x >= 0 && y >= 0 && x < m.w && y < m.h && m.data[y * m.w + x] === 1;
    },
    // Blob-URLs verzögert freigeben: das gerade angezeigte Bild kann noch daran hängen
    dispose() {
      engine.drop();
      masks.clear();
      const old = [...urls.values()];
      urls.clear();
      old.forEach((p) => p.then((x) => revokeLater(x), () => {}));
    },
  };
}
