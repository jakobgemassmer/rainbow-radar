// Dezente Wetter-Animationen (reines CSS, keine Schleife in JS).
// Positionen sind fest (Pseudo-Zufall mit Startwert), die Animationsphase hängt an der Uhrzeit:
// Wird die Ansicht neu gezeichnet (z. B. jede Minute), läuft die Bewegung nahtlos weiter.
// Bei "Bewegung reduzieren" blendet das CSS alle Effekte aus.
import { WIND_FX_KMH } from './config/thresholds.js';
import { frozen } from './config/freeze.js';
import { lcg } from './math.js';
import { FEW, WMO, MOSTLY_CLOUDY, SLEET, SNOW_CODES, DRIZZLE_CODES, isFog, isThunder, isCloudCode } from './weathercodes.js';

// Mengen und Tempi. Bereiche [von, bis]; Dauer in s, Größe als Faktor, Lage in % der Fläche.

export const FX = frozen({
  /** Fallende Teilchen: Standard-Dauer und -Größe, Streuung der Lage (Anteil des Abstands), Deckkraft */
  particle: { dur: [0.7, 1.1], size: [0.8, 1.2], jitter: 0.9, opacity: [0.45, 0.95] },
  /** Ziehende Wolken: Dauer, Höhe, Breite (px), Versatz der Startphase */
  cloud: { dur: [70, 120], top: [4, 44], widthPx: [110, 200], jitter: 0.2 },
  /** Sterne (klare Nacht): Funkel-Dauer, Höhe bis, Größe */
  star: { dur: [2.5, 5.5], top: 55, size: [0.6, 1.5] },
  /** Startwerte des Pseudo-Zufalls (feste Positionen) */
  seed: { drop: 7, flake: 11, cloud: 5, star: 3 },
  /** Wetterkopf je Wetterlage: Anzahl Teilchen (n), Wolken, Dauer, Größe */
  hero: {
    few: { clouds: 3, drops: 5, dur: [0.8, 1.2] },                 // „Vereinzelt Niesel/Regen“
    fewSnow: { flakes: 6, dur: [5, 8], size: [0.6, 1] },          // „Vereinzelt Schnee“
    stars: 16,                                                     // klare Nacht
    /** Ziehende Wolken je Stufe: Wolkig, Stark bewölkt, Bedeckt */
    clouds: { [WMO.partly]: 3, [MOSTLY_CLOUDY]: 4, [WMO.overcast]: 4 },
    storm: { clouds: 3, drops: 34, dur: [0.5, 0.75] },
    /** Flocken je WMO-Code (Schneefall, Schneegriesel, Schneeschauer) */
    snow: { 71: 14, 73: 22, 75: 34, 77: 14, 85: 22, 86: 34 },
    snowDefault: 22, snowDur: [4.5, 7.5], snowSize: [0.6, 1.3],
    sleet: { drops: 9, flakes: 11 },                               // Schneeregen
    /** Tropfen je WMO-Code (Niesel, Regen, Schauer, gefrierend); sonst rainDefault */
    rain: { 51: 10, 53: 14, 55: 18, 56: 12, 57: 18, 61: 16, 63: 24, 65: 36, 66: 18, 67: 30, 80: 18, 81: 26, 82: 38 },
    rainDefault: 20,
    rainDur: [0.55, 0.85], drizzleDur: [0.9, 1.3],
  },
  /** Niederschlagskachel: Anzahl = base + √(mm) · perSqrtMm, begrenzt auf [min, max] */
  tile: { min: 5, max: 14, base: 4, perSqrtMm: 5, snow: { dur: [4, 6.5], size: [0.5, 1] }, rain: { dur: [0.7, 1.05], size: [0.7, 1] } },
  /** Windlinien im Kompass: Dauer = k / √(km/h), begrenzt auf [von, bis] s */
  streaks: { k: 9, dur: [0.7, 3] },
  /** Pendeln des Windpfeils: Grad = base + Böenüberschuss / perDeg (≤ maxDeg); Dauer = k / √(km/h + offset) */
  sway: { base: 1.5, perDeg: 6, maxDeg: 9, k: 30, offset: 4, dur: [1.6, 6] },
});

/** Negative Verzögerung passend zur Uhrzeit, damit ein Neuzeichnen die Phase nicht zurücksetzt */
const phase = (dur, off = 0) => `-${(((Date.now() / 1000) + off * dur) % dur).toFixed(2)}s`;
const f1 = (x) => x.toFixed(1);
/** Wert im Bereich [von, bis] an der Stelle u (0…1) */
const span = ([a, b], u) => a + u * (b - a);
const clamp = ([lo, hi], v) => Math.max(lo, Math.min(hi, v));

/** n fallende Teilchen (Tropfen oder Flocken) in einer Ebene */
function particles(kind, n, { seed = 1, dur = FX.particle.dur, size = FX.particle.size } = {}) {
  const r = lcg(seed);
  let out = '';
  for (let i = 0; i < n; i++) {
    const t = span(dur, r());
    const s = span(size, r());
    out += `<i class="fx-${kind}" style="--x:${f1((i + r() * FX.particle.jitter) * (100 / n))}%;--t:${t.toFixed(2)}s;--d:${phase(t, r())};--s:${s.toFixed(2)};--o:${span(FX.particle.opacity, r()).toFixed(2)}"></i>`;
  }
  return out;
}

function clouds(n, seed = FX.seed.cloud) {
  const r = lcg(seed);
  const c = FX.cloud;
  let out = '';
  for (let i = 0; i < n; i++) {
    const t = span(c.dur, r());
    out += `<i class="fx-cloud" style="--y:${f1(span(c.top, r()))}%;--w:${Math.round(span(c.widthPx, r()))}px;--t:${t.toFixed(0)}s;--d:${phase(t, i / n + r() * c.jitter)}"></i>`;
  }
  return out;
}

function stars(n, seed = FX.seed.star) {
  const r = lcg(seed);
  const c = FX.star;
  let out = '';
  for (let i = 0; i < n; i++) {
    const t = span(c.dur, r());
    out += `<i class="fx-star" style="--x:${f1(r() * 100)}%;--y:${f1(r() * c.top)}%;--s:${span(c.size, r()).toFixed(2)};--t:${t.toFixed(2)}s;--d:${phase(t, r())}"></i>`;
  }
  return out;
}

/** Hintergrund-Ebene für den Wetterkopf nach WMO-Code */
export function heroFx(code, isDay) {
  if (code == null) return '';
  const H = FX.hero;
  let inner, cls = '';
  const rain = (n, dur) => particles('drop', n, { seed: FX.seed.drop, dur });
  if (code === FEW.drizzle || code === FEW.rain) {
    inner = clouds(H.few.clouds) + rain(H.few.drops, H.few.dur); // vereinzelt: wenige Tropfen
    cls = code === FEW.drizzle ? 'fx-drizzle' : '';
  } else if (code === FEW.snow) {
    inner = particles('flake', H.fewSnow.flakes, { seed: FX.seed.flake, dur: H.fewSnow.dur, size: H.fewSnow.size });
  } else if (code === WMO.clear || code === WMO.mostlyClear) {
    inner = isDay ? '<i class="fx-glow"></i>' : stars(H.stars);
    cls = isDay ? 'fx-sun' : 'fx-night';
  } else if (isCloudCode(code)) {
    inner = clouds(H.clouds[code]);
  } else if (isFog(code)) {
    inner = '<i class="fx-fog"></i><i class="fx-fog fx-fog2"></i>';
  } else if (isThunder(code)) {
    inner = clouds(H.storm.clouds) + rain(H.storm.drops, H.storm.dur) + '<i class="fx-flash"></i>';
    cls = 'fx-storm';
  } else if (code === SLEET) {
    inner = rain(H.sleet.drops, H.rainDur) + particles('flake', H.sleet.flakes, { seed: FX.seed.flake, dur: H.snowDur, size: H.snowSize });
  } else if (SNOW_CODES.has(code)) {
    inner = particles('flake', H.snow[code] ?? H.snowDefault, { seed: FX.seed.flake, dur: H.snowDur, size: H.snowSize });
  } else {
    // Niesel, Regen, Schauer (inkl. gefrierend)
    const drizzle = DRIZZLE_CODES.has(code);
    inner = rain(H.rain[code] ?? H.rainDefault, drizzle ? H.drizzleDur : H.rainDur);
    cls = drizzle ? 'fx-drizzle' : '';
  }
  return `<div class="fx ${cls}" aria-hidden="true">${inner}</div>`;
}

/** Tropfen, Flocken oder beides (kind: js/wx.js: precipKind) für die Niederschlagskachel – nur wenn aktuell Niederschlag fällt (> 0) */
export function precipFx(now, kind) {
  if (!(now > 0)) return '';
  const T = FX.tile;
  const n = Math.round(clamp([T.min, T.max], T.base + Math.sqrt(now) * T.perSqrtMm));
  const some = (type, count) => particles(type, count, { seed: FX.seed[type], ...(type === 'flake' ? T.snow : T.rain) }), half = Math.ceil(n / 2);
  return `<div class="fx fx-tile" aria-hidden="true">${kind === 'mix' ? some('drop', half) + some('flake', half) : some(kind === 'snow' ? 'flake' : 'drop', n)}</div>`;
}

/** s je Durchlauf der Windlinien im Kompass (js/dials.js); null = keine Linien */
export function streakTime(kmh) {
  if (!(kmh >= WIND_FX_KMH.streaks)) return null;
  return clamp(FX.streaks.dur, FX.streaks.k / Math.sqrt(kmh));
}

/** Pendeln des Windpfeils: Ausschlag nach Böigkeit, Tempo nach Windstärke */
export function swayStyle(wind, gust) {
  if (!(wind >= WIND_FX_KMH.sway)) return '';
  const S = FX.sway;
  const gusty = Math.max(0, (gust ?? wind) - wind);
  const amp = Math.min(S.maxDeg, S.base + gusty / S.perDeg);
  const t = clamp(S.dur, S.k / Math.sqrt(wind + S.offset));
  return `--amp:${amp.toFixed(1)}deg;--t:${t.toFixed(2)}s;--d:${phase(t)}`;
}

export { phase as fxPhase };

/** s – Funkeln der Sterne in Sonnen- und Mondkachel (css/app.css: fx-twinkle) */
const STAR_TWINKLE_S = 3.6;
/** Verzögerung eines Sterns; off (0…1): eigene Phase */
export const starDelay = (off) => phase(STAR_TWINKLE_S, off);
